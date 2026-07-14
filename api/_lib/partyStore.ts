import type { SoundId } from "../../src/types.js";
import { ALL_SOUND_IDS } from "../../src/game/soundIds.js";
import { decodeVersusPattern } from "../../src/game/versusCodec.js";
import { qualityScore } from "../../src/game/quality.js";
import { pickVersusKit } from "../../src/game/versusKit.js";
import {
  BUILD_GRACE_MS,
  CONNECTED_WINDOW_MS,
  type BuildSeconds,
} from "../../src/game/versusTypes.js";
import {
  PARTY_MIN_PLAYERS,
  type PartyKitMode,
  type PartyPlayer,
  type PartyRoom,
  type PartyTournament,
  type RedactedPartyDuel,
  type RedactedPartyPlayer,
  type RedactedPartyRoom,
  type RedactedPartyTournament,
} from "../../src/game/partyTypes.js";
import {
  PARTY_VOTE_SECONDS,
  advancePartyTournament,
  computeStandings,
  scheduleGroupStage,
} from "../../src/game/partyTournament.js";
import {
  buildPartyDraftState,
  partyAutoPickSound,
  partyPickSeconds,
  randomEachKits,
} from "../../src/game/partyKit.js";
import { newRoomId, newSeed } from "./roomStore.js";
import { redis } from "./redis.js";

// Beat Party room persistence — a parallel of roomStore for the 3-to-9-player
// tournament mode. Same optimistic-CAS Lua so every race resolves to one winner,
// same lazy-timer philosophy (advanceParty applies expired deadlines on every
// read/mutation — no cron). Kept separate from the versus store so the tested
// 1v1 path is untouched.

const PARTY_TTL_S = 3 * 60 * 60;

export const partyKey = (id: string): string => `pty:room:${id}`;
export { newRoomId, newSeed };

/** GET -> version check -> SET, atomically. 1 = written, 0 = version raced, -1 = gone. */
const CAS_SCRIPT = `
local cur = redis.call('GET', KEYS[1])
if not cur then return -1 end
if cjson.decode(cur).v ~= tonumber(ARGV[1]) then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', tonumber(ARGV[3]))
return 1
`;

// ---------- lookups ----------

export function partySeatOf(room: PartyRoom, token: string): number | null {
  const idx = room.players.findIndex((p) => p.token === token);
  return idx >= 0 ? idx : null;
}

/** The kit a given seat builds with (shared kit or that player's own kit). */
export function partyKitForSeat(room: PartyRoom, seat: number): SoundId[] {
  if (room.kitMode === "shared") return room.kit ?? [];
  return room.players[seat]?.kit ?? [];
}

const canonicalKit = (picks: SoundId[]): SoundId[] => {
  const wanted = new Set(picks);
  return ALL_SOUND_IDS.filter((id) => wanted.has(id));
};

// ---------- phase transitions ----------

/** Host started the match: resolve kits (or open the draft) and leave the lobby. */
export function startParty(room: PartyRoom, now: number): void {
  const n = room.players.length;
  if (room.kitMode === "draft") {
    const draft = buildPartyDraftState(n, room.picksPerPlayer, room.seed);
    draft.deadline = now + partyPickSeconds(n) * 1000;
    room.draft = draft;
    room.phase = "draft";
    return;
  }
  if (room.kitMode === "randomEach") {
    const kits = randomEachKits(n, room.kitSize, room.seed);
    room.players.forEach((p, i) => (p.kit = kits[i]));
  } else {
    room.kit = room.kit ?? pickVersusKit(room.kitSize, room.seed);
  }
  room.phase = "build";
  room.buildDeadline = now + room.buildSeconds * 1000;
}

/** Move one drafted sound to the picker's kit and advance the turn (or start build). */
export function applyPartyPick(room: PartyRoom, sound: SoundId, now: number): void {
  const d = room.draft!;
  const seat = d.order[d.pickIndex];
  const i = d.pool.indexOf(sound);
  if (i >= 0) d.pool.splice(i, 1); // remove one copy
  d.picks[seat].push(sound);
  d.pickIndex += 1;
  if (d.pickIndex >= d.order.length) {
    room.players.forEach((p, s) => (p.kit = canonicalKit(d.picks[s])));
    room.draft = undefined;
    room.phase = "build";
    room.buildDeadline = now + room.buildSeconds * 1000;
  } else {
    d.deadline = now + partyPickSeconds(room.players.length) * 1000;
  }
}

function qualityFor(room: PartyRoom, seat: number) {
  const kit = partyKitForSeat(room, seat);
  const p = room.players[seat];
  const pattern = (p.pattern && decodeVersusPattern(p.pattern, kit, room.steps)) || {};
  return qualityScore(pattern, kit, room.steps, p.bpm ?? room.bpm);
}

/** Build phase over: grade everyone and open the voting tournament (or decide it
 * outright if too few players remain to run duels). */
export function settleToVoting(room: PartyRoom, now: number): void {
  room.players.forEach((p, seat) => (p.quality = qualityFor(room, seat)));
  room.buildDeadline = undefined;
  const n = room.players.length;
  if (n === 0) {
    room.phase = "abandoned";
    return;
  }
  const quality = room.players.map((p) => p.quality);
  const submittedAt = room.players.map((p) => p.submittedAt);
  if (n < PARTY_MIN_PLAYERS) {
    // No voter pool possible — rank by the robo judge and crown immediately.
    const standings = computeStandings([], n, quality, submittedAt);
    room.tournament = {
      stage: "group",
      duels: [],
      rounds: [],
      roundIndex: 0,
      deadline: now,
      standings,
      championSeat: standings[0],
    };
    room.phase = "done";
    return;
  }
  const { duels, rounds } = scheduleGroupStage(n, room.seed);
  room.tournament = {
    stage: "group",
    duels,
    rounds,
    roundIndex: 0,
    deadline: now + PARTY_VOTE_SECONDS * 1000,
  };
  room.phase = "voting";
}

/**
 * Apply every expired deadline in place. Returns true if anything changed. Pure
 * over (room, now): concurrent callers converge and the CAS lets one write win.
 */
export function advanceParty(room: PartyRoom, now: number): boolean {
  let changed = false;

  if (room.phase === "draft" && room.draft) {
    let guard = room.draft.order.length + 1;
    while (room.phase === "draft" && room.draft && now > room.draft.deadline && guard-- > 0) {
      applyPartyPick(room, partyAutoPickSound(room.draft, room.seed), room.draft.deadline);
      changed = true;
    }
  }

  if (
    room.phase === "build" &&
    room.buildDeadline !== undefined &&
    now > room.buildDeadline + BUILD_GRACE_MS
  ) {
    settleToVoting(room, now);
    changed = true;
  }

  if (room.phase === "voting") {
    if (advancePartyTournament(room, now)) changed = true;
  }

  return changed;
}

// ---------- CRUD ----------

export interface BuildPartyRoomOpts {
  id: string;
  seed: number;
  kitMode: PartyKitMode;
  kitSize: number;
  picksPerPlayer: number;
  bpm: number;
  steps: number;
  buildSeconds: BuildSeconds;
  host: { token: string; name: string };
  now: number;
}

export function buildPartyRoom(opts: BuildPartyRoomOpts): PartyRoom {
  const host: PartyPlayer = {
    token: opts.host.token,
    name: opts.host.name,
    lastSeen: opts.now,
  };
  return {
    id: opts.id,
    v: 1,
    createdAt: opts.now,
    phase: "lobby",
    kitMode: opts.kitMode,
    kitSize: opts.kitSize,
    picksPerPlayer: opts.picksPerPlayer,
    bpm: opts.bpm,
    steps: opts.steps,
    buildSeconds: opts.buildSeconds,
    seed: opts.seed,
    kit: opts.kitMode === "shared" ? pickVersusKit(opts.kitSize, opts.seed) : undefined,
    players: [host],
  };
}

export async function saveNewPartyRoom(room: PartyRoom): Promise<boolean> {
  const res = await redis().set(partyKey(room.id), JSON.stringify(room), {
    nx: true,
    ex: PARTY_TTL_S,
  });
  return res === "OK";
}

export interface MutateError {
  error: string;
  status: number;
  extra?: Record<string, unknown>;
}

export type PartyMutator = (
  room: PartyRoom,
  now: number
) => MutateError | "unchanged" | void;

export type PartyOutcome = { room: PartyRoom } | MutateError;

export function isPartyError(o: PartyOutcome): o is MutateError {
  return (o as MutateError).error !== undefined;
}

/** Read-advance-mutate-CAS with retries; pass no mutator to read with lazy timers. */
export async function mutatePartyRoom(
  id: string,
  fn?: PartyMutator
): Promise<PartyOutcome> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const room = await redis().get<PartyRoom>(partyKey(id));
    if (!room) return { error: "Party not found", status: 404 };
    const now = Date.now();
    const prevV = room.v;

    const advanced = advanceParty(room, now);
    const fnResult = fn ? fn(room, now) : "unchanged";
    if (fnResult && fnResult !== "unchanged") return fnResult;
    if (!advanced && fnResult === "unchanged") return { room };

    room.v = prevV + 1;
    const wrote = await redis().eval(
      CAS_SCRIPT,
      [partyKey(id)],
      [prevV, JSON.stringify(room), PARTY_TTL_S]
    );
    if (wrote === 1) return { room };
    if (wrote === -1) return { error: "Party not found", status: 404 };
    await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 35)));
  }
  return { error: "Party is busy, try again", status: 409 };
}

// ---------- redaction (trust boundary) ----------

const PATTERNS_VISIBLE: ReadonlyArray<PartyRoom["phase"]> = ["voting", "done"];
const KITS_VISIBLE: ReadonlyArray<PartyRoom["phase"]> = ["build", "voting", "done"];

function redactTournament(
  t: PartyTournament,
  you: number | null
): RedactedPartyTournament {
  const duels: RedactedPartyDuel[] = t.duels.map((d) => {
    let a = 0;
    let b = 0;
    for (const seat of Object.keys(d.votes)) {
      if (d.votes[Number(seat)] === "a") a++;
      else b++;
    }
    return {
      a: d.a,
      b: d.b,
      stage: d.stage,
      tallies: { a, b },
      myVote: you !== null ? d.votes[you] : undefined,
      winner: d.winner,
      resolvedBy: d.resolvedBy,
    };
  });
  return {
    stage: t.stage,
    duels,
    rounds: t.rounds,
    roundIndex: t.roundIndex,
    deadline: t.deadline,
    standings: t.standings,
    championSeat: t.championSeat,
  };
}

export function redactPartyRoom(
  room: PartyRoom,
  token: string | null,
  now: number
): RedactedPartyRoom {
  const you = token ? partySeatOf(room, token) : null;
  const showPatterns = PATTERNS_VISIBLE.includes(room.phase);
  const showKits = KITS_VISIBLE.includes(room.phase);

  const players: RedactedPartyPlayer[] = room.players.map((p, i) => ({
    name: p.name,
    you: you === i,
    isHost: i === 0,
    connected: now - p.lastSeen < CONNECTED_WINDOW_MS,
    submitted: Boolean(p.pattern),
    bpm: p.bpm ?? room.bpm,
    kit: showKits || you === i ? p.kit : undefined,
    quality: showPatterns ? p.quality : undefined,
  }));

  return {
    id: room.id,
    phase: room.phase,
    kitMode: room.kitMode,
    kitSize: room.kitSize,
    picksPerPlayer: room.picksPerPlayer,
    bpm: room.bpm,
    steps: room.steps,
    buildSeconds: room.buildSeconds,
    seed: room.seed,
    kit: room.kit,
    draft: room.draft,
    buildDeadline: room.buildDeadline,
    players,
    you,
    myPattern: you !== null ? room.players[you]?.pattern : undefined,
    patterns: showPatterns ? room.players.map((p) => p.pattern ?? null) : undefined,
    tournament: room.tournament ? redactTournament(room.tournament, you) : undefined,
  };
}
