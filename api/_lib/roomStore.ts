import { randomInt } from "node:crypto";
import type { SoundId } from "../../src/types.js";
import { SOUND_DENSITY, SOUND_ROLE } from "../../src/game/generator.js";
import { mulberry32 } from "../../src/game/rng.js";
import { decodeVersusPattern } from "../../src/game/versusCodec.js";
import { compareQuality, qualityScore } from "../../src/game/quality.js";
import {
  BUILD_GRACE_MS,
  DRAFT_ORDER,
  PICK_SECONDS,
  VOTING_WINDOW_MS,
  type BuildSeconds,
  type JudgeMode,
  type MatchMode,
  type Room,
  type RoomPlayer,
} from "../../src/game/versusTypes.js";
import { redis } from "./redis.js";

// Room persistence: one JSON value per room, mutated under an optimistic-CAS
// Lua script so every race (join vs join, draft-turn, double submit, two
// pollers applying the same expired timer) resolves to exactly one winner.
// Timers are enforced lazily: advanceRoom() applies any expired deadline on
// every read/mutation, so no cron or queue infrastructure exists.

const ROOM_TTL_S = 2 * 60 * 60;
const VOTING_TTL_S = 24 * 60 * 60;

export const roomKey = (id: string): string => `vs:room:${id}`;

// No 0/O/1/I/L — codes get read aloud between friends.
const ID_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
const ID_LENGTH = 6;

export function newRoomId(): string {
  let id = "";
  for (let i = 0; i < ID_LENGTH; i++) {
    id += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
  }
  return id;
}

export function newSeed(): number {
  return randomInt(0, 2 ** 31);
}

/** GET -> version check -> SET, atomically. 1 = written, 0 = version raced, -1 = gone. */
const CAS_SCRIPT = `
local cur = redis.call('GET', KEYS[1])
if not cur then return -1 end
if cjson.decode(cur).v ~= tonumber(ARGV[1]) then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', tonumber(ARGV[3]))
return 1
`;

function ttlFor(room: Room): number {
  if (room.phase === "voting") return VOTING_TTL_S;
  if (room.phase === "done" && room.judge === "vote") return VOTING_TTL_S;
  return ROOM_TTL_S;
}

/** The kit a given player builds with (shared kit or their draft picks). */
export function kitFor(room: Room, playerIndex: number): SoundId[] {
  if (room.matchMode === "standard") return room.kit ?? [];
  return room.draft?.picks[playerIndex] ?? [];
}

export function playerIndexOf(room: Room, token: string): 0 | 1 | null {
  const idx = room.players.findIndex((p) => p.token === token);
  return idx === 0 || idx === 1 ? idx : null;
}

// ---------- lazy timer engine ----------

function shuffleInPlace<T>(items: T[], rng: () => number): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

/**
 * The deterministic pick a timed-out drafter is given: the busiest sound in a
 * role their kit is missing (ties broken by a seed derived from room seed +
 * pick index, so any request that applies this timeout picks the same sound).
 */
function autoPickSound(room: Room): SoundId {
  const d = room.draft!;
  const picker = DRAFT_ORDER[d.pickIndex];
  const myRoles = new Set(d.picks[picker].map((id) => SOUND_ROLE[id]));
  const missingRole = d.pool.filter((id) => !myRoles.has(SOUND_ROLE[id]));
  const candidates = (missingRole.length > 0 ? missingRole : d.pool).slice();
  const rng = mulberry32((room.seed ^ (0x9e3779b9 + d.pickIndex)) >>> 0);
  shuffleInPlace(candidates, rng);
  // Stable sort after the seeded shuffle = deterministic density tie-break.
  candidates.sort((a, b) => SOUND_DENSITY[b] - SOUND_DENSITY[a]);
  return candidates[0];
}

/** Move one sound to the picker's kit and advance the turn (or start build). */
export function applyPick(room: Room, sound: SoundId, now: number): void {
  const d = room.draft!;
  const picker = DRAFT_ORDER[d.pickIndex];
  d.pool = d.pool.filter((id) => id !== sound);
  d.picks[picker].push(sound);
  d.pickIndex += 1;
  if (d.pickIndex >= DRAFT_ORDER.length) {
    room.phase = "build";
    room.buildDeadline = now + room.buildSeconds * 1000;
  } else {
    d.deadline = now + PICK_SECONDS * 1000;
  }
}

/**
 * Both patterns are in: decide the match. Pure — algo scoring runs on the
 * stored (already validated) patterns; the result written here is
 * authoritative for both clients.
 */
export function settleSubmissions(room: Room, now: number): void {
  if (room.judge === "algo") {
    const graded = room.players.map((p, i) => {
      const pattern =
        (p.pattern && decodeVersusPattern(p.pattern, kitFor(room, i), room.steps)) ||
        {};
      // Judge each beat at the tempo its player chose.
      return qualityScore(pattern, kitFor(room, i), room.steps, p.bpm ?? room.bpm);
    });
    const cmp = compareQuality(graded[0], graded[1]);
    let winner: 0 | 1 | -1;
    if (cmp !== 0) {
      winner = cmp < 0 ? 0 : 1;
    } else {
      const [sa, sb] = room.players.map((p) => p.submittedAt ?? Infinity);
      winner = sa < sb ? 0 : sb < sa ? 1 : -1;
    }
    room.result = { winner, breakdown: [graded[0], graded[1]] };
    room.phase = "done";
  } else {
    room.phase = "voting";
    room.votingDeadline = now + VOTING_WINDOW_MS;
  }
}

/**
 * Apply every expired deadline to the room in place. Returns true if anything
 * changed. Pure over (room, now): concurrent callers converge on identical
 * state and the CAS lets exactly one of them write it.
 */
export function advanceRoom(room: Room, now: number): boolean {
  let changed = false;

  if (room.phase === "draft" && room.draft) {
    // Guard against pathological loops; 12 picks is the true maximum.
    let guard = DRAFT_ORDER.length;
    while (
      room.phase === "draft" &&
      now > room.draft.deadline &&
      guard-- > 0
    ) {
      // Apply the pick AT its expired deadline (not wall-clock now): each
      // overdue pick then advances the deadline by one pick window, so a
      // stale room fast-forwards through every missed turn in one pass —
      // and a fully abandoned draft flows into build with an already-expired
      // deadline, which the build check below immediately settles.
      applyPick(room, autoPickSound(room), room.draft.deadline);
      changed = true;
    }
  }

  if (
    room.phase === "build" &&
    room.buildDeadline !== undefined &&
    now > room.buildDeadline + BUILD_GRACE_MS
  ) {
    const submitted = room.players.map((p) => Boolean(p.pattern));
    if (submitted[0] && submitted[1]) {
      settleSubmissions(room, now);
    } else if (submitted[0] || submitted[1]) {
      room.result = { winner: submitted[0] ? 0 : 1, byForfeit: true };
      room.phase = "done";
    } else {
      room.phase = "abandoned";
    }
    changed = true;
  }

  return changed;
}

// ---------- CRUD ----------

export interface BuildRoomOpts {
  id: string;
  seed: number;
  matchMode: MatchMode;
  judge: JudgeMode;
  bpm: number;
  steps: number;
  buildSeconds: BuildSeconds;
  kit?: SoundId[];
  players: Array<{ token: string; name: string }>;
  isQueueMatch: boolean;
  now: number;
}

export function buildRoom(opts: BuildRoomOpts): Room {
  const players: RoomPlayer[] = opts.players.map((p) => ({
    token: p.token,
    name: p.name,
    ready: false,
    lastSeen: opts.now,
  }));
  return {
    id: opts.id,
    v: 1,
    createdAt: opts.now,
    phase: "lobby",
    matchMode: opts.matchMode,
    judge: opts.judge,
    bpm: opts.bpm,
    steps: opts.steps,
    buildSeconds: opts.buildSeconds,
    seed: opts.seed,
    kit: opts.kit,
    players,
    isQueueMatch: opts.isQueueMatch,
  };
}

/** Persist a brand-new room; false if the id collided. */
export async function saveNewRoom(room: Room): Promise<boolean> {
  const res = await redis().set(roomKey(room.id), JSON.stringify(room), {
    nx: true,
    ex: ttlFor(room),
  });
  return res === "OK";
}

export interface MutateError {
  error: string;
  status: number;
  extra?: Record<string, unknown>;
}

/** Mutator contract: mutate `room` in place, or return an error to abort, or
 * return "unchanged" if nothing needed doing (skips the write). */
export type Mutator = (
  room: Room,
  now: number
) => MutateError | "unchanged" | void;

export type MutateOutcome = { room: Room } | MutateError;

export function isMutateError(o: MutateOutcome): o is MutateError {
  return (o as MutateError).error !== undefined;
}

/**
 * Read-advance-mutate-CAS with retries. Also the plain "read with lazy
 * timers" path: pass no mutator and any expired deadlines still get applied
 * and persisted.
 */
export async function mutateRoom(
  id: string,
  fn?: Mutator
): Promise<MutateOutcome> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const room = await redis().get<Room>(roomKey(id));
    if (!room) return { error: "Room not found", status: 404 };
    const now = Date.now();
    const prevV = room.v;

    const advanced = advanceRoom(room, now);
    const fnResult = fn ? fn(room, now) : "unchanged";
    if (fnResult && fnResult !== "unchanged") return fnResult;
    if (!advanced && fnResult === "unchanged") return { room };

    room.v = prevV + 1;
    const wrote = await redis().eval(
      CAS_SCRIPT,
      [roomKey(id)],
      [prevV, JSON.stringify(room), ttlFor(room)]
    );
    if (wrote === 1) return { room };
    if (wrote === -1) return { error: "Room not found", status: 404 };
    await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 35)));
  }
  return { error: "Room is busy, try again", status: 409 };
}
