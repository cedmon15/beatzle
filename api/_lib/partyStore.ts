import type { Pattern, SoundId } from "../../src/types.js";
import { ALL_SOUND_IDS } from "../../src/game/soundIds.js";
import {
  decodeVersusPattern,
  encodeVersusPattern,
} from "../../src/game/versusCodec.js";
import { qualityScore } from "../../src/game/quality.js";
import { pickVersusKit } from "../../src/game/versusKit.js";
import {
  BUILD_GRACE_MS,
  CONNECTED_WINDOW_MS,
} from "../../src/game/versusTypes.js";
import {
  PARTY_MIN_PLAYERS,
  TELEPHONE_REVEAL_ORIGIN,
  TELEPHONE_REVEAL_SECONDS,
  type PartyGameMode,
  type PartyKitMode,
  type PartyPlayer,
  type PartyRoom,
  type PartySeconds,
  type PartyTournament,
  type RedactedPartyHeat,
  type RedactedPartyPlayer,
  type RedactedPartyRoom,
  type RedactedPartyTournament,
  type RedactedTelephone,
  type RedactedTelephoneLink,
  type TelephoneState,
} from "../../src/game/partyTypes.js";
import {
  buildTelephoneSource,
  scoreLink,
  telephoneOrder,
  telephoneTurnKit,
  usedLanes,
} from "../../src/game/telephone.js";
import {
  advancePartyTournament,
  computeStandings,
  scheduleHeats,
  tallyHeat,
  voteSecondsForHeat,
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

/** Rooms predating the telephone feature stored no gameMode — they're tournaments. */
export function partyGameMode(room: PartyRoom): PartyGameMode {
  return room.gameMode ?? "tournament";
}

export function isTelephone(room: PartyRoom): boolean {
  return partyGameMode(room) === "telephone";
}

/** The seat whose telephone turn is live, or null outside a turn. */
export function telephoneActiveSeat(room: PartyRoom): number | null {
  const t = room.telephone;
  if (!t || room.phase !== "build") return null;
  return t.order[t.turnIndex] ?? null;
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

// ---------- telephone ----------

/**
 * The beat the player taking turn `turnIndex` has to reproduce: the previous
 * link's recreation, or the generated original for turn 0.
 *
 * Walks *backwards* past any silent link. A player who disconnects or runs the
 * clock out contributes an empty grid, and handing that to the next player
 * would end the chain — everyone after them would be copying silence. Skipping
 * to the last link that actually played something keeps the game alive.
 */
export function telephoneHeard(
  room: PartyRoom,
  turnIndex: number
): { pattern: Pattern; kit: SoundId[] } {
  const t = room.telephone!;
  for (let i = turnIndex - 1; i >= 0; i--) {
    const link = t.links[i];
    if (!link?.pattern) continue;
    const decoded = decodeVersusPattern(link.pattern, link.kit, room.steps);
    if (!decoded) continue;
    const lanes = usedLanes(decoded, link.kit);
    if (lanes.length > 0) return { pattern: decoded, kit: lanes };
  }
  return {
    pattern: decodeVersusPattern(t.origin, t.originKit, room.steps) ?? {},
    kit: t.originKit,
  };
}

/** Open turn `turnIndex`: build its presented kit and start the clock. */
function openTelephoneTurn(room: PartyRoom, turnIndex: number, now: number): void {
  const t = room.telephone!;
  const heard = telephoneHeard(room, turnIndex);
  t.turnIndex = turnIndex;
  t.links[turnIndex] = {
    seat: t.order[turnIndex],
    // Real lanes + seeded confusable decoys. Derived from what the previous
    // player actually played, so a decoy they fell for is real from here on.
    kit: telephoneTurnKit(heard.kit, t.genre, room.seed, turnIndex),
    listens: 0,
  };
  room.buildDeadline = now + room.buildSeconds * 1000;
}

/** Enter the reveal walkthrough (or finish outright if nobody played). */
function openTelephoneReveal(room: PartyRoom, now: number): void {
  const t = room.telephone!;
  room.buildDeadline = undefined;
  if (t.links.length === 0) {
    room.phase = "done";
    return;
  }
  room.phase = "reveal";
  t.revealIndex = TELEPHONE_REVEAL_ORIGIN;
  t.revealDeadline = now + TELEPHONE_REVEAL_SECONDS * 1000;
}

/**
 * Score the link that just finished and hand off to the next player, or open
 * the reveal once the chain runs out. Called both by an explicit submit (early
 * lock-in) and by the lazy deadline in advanceParty (forfeit).
 */
export function settleTelephoneTurn(room: PartyRoom, now: number): void {
  const t = room.telephone;
  if (!t) return;
  const link = t.links[t.turnIndex];
  if (link) {
    const heard = telephoneHeard(room, t.turnIndex);
    const played =
      (link.pattern && decodeVersusPattern(link.pattern, link.kit, room.steps)) || {};
    link.accuracy = scoreLink(
      heard.pattern,
      played,
      heard.kit,
      link.kit,
      room.steps
    );
  }
  const next = t.turnIndex + 1;
  if (next < t.order.length) {
    openTelephoneTurn(room, next, now);
    return;
  }
  openTelephoneReveal(room, now);
}

/**
 * Move the reveal on one beat. Returns false once the walkthrough is over (the
 * room lands in `done`). Shared by the host's Next button and the backstop timer.
 */
export function stepTelephoneReveal(room: PartyRoom, at: number): boolean {
  const t = room.telephone;
  if (!t || room.phase !== "reveal") return false;
  const next = t.revealIndex + 1;
  if (next >= t.links.length) {
    t.revealIndex = Math.max(0, t.links.length - 1);
    t.revealDeadline = undefined;
    room.phase = "done";
    return false;
  }
  t.revealIndex = next;
  t.revealDeadline = at + TELEPHONE_REVEAL_SECONDS * 1000;
  return true;
}

/** Apply expired reveal steps. A stale room fast-forwards through all of them. */
function advanceTelephoneReveal(room: PartyRoom, now: number): boolean {
  const t = room.telephone;
  if (!t) return false;
  let changed = false;
  let guard = t.links.length + 2;
  while (
    room.phase === "reveal" &&
    t.revealDeadline !== undefined &&
    now > t.revealDeadline &&
    guard-- > 0
  ) {
    const at = t.revealDeadline;
    stepTelephoneReveal(room, at);
    changed = true;
  }
  return changed;
}

/** Host started the match: resolve kits (or open the draft) and leave the lobby. */
export function startParty(room: PartyRoom, now: number): void {
  const n = room.players.length;
  if (isTelephone(room)) {
    const t = room.telephone!;
    t.order = telephoneOrder(n, room.seed);
    t.links = [];
    room.phase = "build";
    openTelephoneTurn(room, 0, now);
    return;
  }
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
 * outright if too few players remain to run a heat). */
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
    // No voter pool possible — rank by the auto-judge and crown immediately.
    const standings = computeStandings([], n, quality, submittedAt);
    room.tournament = {
      heats: [],
      heatIndex: 0,
      deadline: now,
      standings,
      championSeat: standings[0],
    };
    room.phase = "done";
    return;
  }
  const heats = scheduleHeats(n, room.seed);
  room.tournament = {
    heats,
    heatIndex: 0,
    deadline: now + voteSecondsForHeat(heats[0].seats.length) * 1000,
  };
  room.phase = "voting";
}

/**
 * Apply every expired deadline in place. Returns true if anything changed. Pure
 * over (room, now): concurrent callers converge and the CAS lets one write win.
 */
export function advanceParty(room: PartyRoom, now: number): boolean {
  let changed = false;

  if (isTelephone(room)) {
    // Chain each forfeited turn off its own expired deadline (like the draft
    // auto-pick), so a room nobody polled for ten minutes catches all the way up.
    let guard = (room.telephone?.order.length ?? 0) + 1;
    while (
      room.phase === "build" &&
      room.buildDeadline !== undefined &&
      now > room.buildDeadline + BUILD_GRACE_MS &&
      guard-- > 0
    ) {
      settleTelephoneTurn(room, room.buildDeadline + BUILD_GRACE_MS);
      changed = true;
    }
    if (advanceTelephoneReveal(room, now)) changed = true;
    return changed;
  }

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
  gameMode: PartyGameMode;
  kitMode: PartyKitMode;
  kitSize: number;
  picksPerPlayer: number;
  bpm: number;
  steps: number;
  buildSeconds: PartySeconds;
  host: { token: string; name: string };
  now: number;
}

/**
 * The source beat is fixed at room creation — it's a pure function of the room
 * seed, so it can't drift as players come and go. Only the play order and the
 * per-turn kits wait for startParty, since those depend on the final roster.
 */
function buildTelephoneState(seed: number, steps: number): TelephoneState {
  const source = buildTelephoneSource(seed);
  return {
    genre: source.genre,
    origin: encodeVersusPattern(source.pattern, source.kit, steps),
    originKit: source.kit,
    order: [],
    turnIndex: 0,
    links: [],
    revealIndex: TELEPHONE_REVEAL_ORIGIN,
  };
}

export function buildPartyRoom(opts: BuildPartyRoomOpts): PartyRoom {
  const host: PartyPlayer = {
    token: opts.host.token,
    name: opts.host.name,
    lastSeen: opts.now,
  };
  const telephone = opts.gameMode === "telephone";
  return {
    id: opts.id,
    v: 1,
    createdAt: opts.now,
    phase: "lobby",
    gameMode: opts.gameMode,
    kitMode: opts.kitMode,
    kitSize: opts.kitSize,
    picksPerPlayer: opts.picksPerPlayer,
    bpm: opts.bpm,
    steps: opts.steps,
    buildSeconds: opts.buildSeconds,
    seed: opts.seed,
    kit:
      !telephone && opts.kitMode === "shared"
        ? pickVersusKit(opts.kitSize, opts.seed)
        : undefined,
    players: [host],
    telephone: telephone ? buildTelephoneState(opts.seed, opts.steps) : undefined,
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
  const heats: RedactedPartyHeat[] = t.heats.map((h) => ({
    seats: h.seats,
    stage: h.stage,
    tallies: tallyHeat(h),
    myVote: you !== null ? h.votes[you] : undefined,
    winner: h.winner,
    resolvedBy: h.resolvedBy,
  }));
  return {
    heats,
    heatIndex: t.heatIndex,
    deadline: t.deadline,
    standings: t.standings,
    championSeat: t.championSeat,
  };
}

/**
 * Re-encode the heard beat against the *presented* kit (real lanes + decoys),
 * with the decoy lanes silent. Every turn's `hearing` payload is then the same
 * shape whatever the real kit was, so its size gives nothing away, and the
 * client can decode and play it with the exact kit it already has on screen.
 *
 * This does hand the active player's own browser the beat it's copying — it has
 * to, because playback is local Web Audio synthesis. That matches the rest of
 * the app (the daily puzzle generates its target client-side too). What the
 * gating below buys is that nobody *else* — a waiting player, a spectator, or
 * someone who already had their turn — is sent the chain ahead of them.
 */
function heardForWire(
  heard: { pattern: Pattern; kit: SoundId[] },
  presentedKit: SoundId[],
  steps: number
): string {
  const padded: Pattern = {};
  for (const id of presentedKit) {
    padded[id] = heard.pattern[id]?.slice() ?? new Array(steps).fill(false);
  }
  return encodeVersusPattern(padded, presentedKit, steps);
}

function redactTelephone(
  room: PartyRoom,
  t: TelephoneState,
  you: number | null
): RedactedTelephone {
  const revealed = room.phase === "reveal" || room.phase === "done";
  const activeSeat = telephoneActiveSeat(room);

  const links: RedactedTelephoneLink[] = t.links.map((l) => ({
    seat: l.seat,
    kit: revealed || l.seat === you ? l.kit : undefined,
    listens: l.listens,
    submitted: Boolean(l.pattern),
    pattern: revealed ? l.pattern : undefined,
    accuracy: revealed ? l.accuracy : undefined,
  }));

  const out: RedactedTelephone = {
    order: t.order,
    turnIndex: t.turnIndex,
    links,
    revealIndex: t.revealIndex,
    revealDeadline: t.revealDeadline,
  };

  if (revealed) {
    out.origin = { pattern: t.origin, kit: t.originKit };
  } else if (you !== null && you === activeSeat) {
    const link = t.links[t.turnIndex];
    if (link) {
      out.hearing = {
        pattern: heardForWire(
          telephoneHeard(room, t.turnIndex),
          link.kit,
          room.steps
        ),
        kit: link.kit,
      };
    }
  }
  return out;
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
    // Feature: party vote-cancel — wire the CAS version so a late poll can't
    // resurrect a ballot after unvote already bumped `v`.
    v: room.v,
    phase: room.phase,
    gameMode: partyGameMode(room),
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
    telephone: room.telephone
      ? redactTelephone(room, room.telephone, you)
      : undefined,
  };
}
