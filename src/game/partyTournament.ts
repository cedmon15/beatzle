import { mulberry32 } from "./rng.js";
import { compareQuality, type QualityBreakdown } from "./quality.js";
import { CONNECTED_WINDOW_MS } from "./versusTypes.js";
import type {
  PartyHeat,
  PartyPlayer,
  PartyRoom,
} from "./partyTypes.js";

// Pure, deterministic tournament logic for Beat Party: split the lobby into
// *heats* of 3–4 beats, judge them one at a time (everyone votes, nobody votes
// for themselves), then run the two strongest heat winners in a 1v1 final.
// (9-player lobbies yield three group winners — pickFinalists cuts to two by
// group-stage vote strength.) No DOM, no Date, no genre — importable by the
// Vercel functions in api/. All randomness flows through mulberry32(seed ^
// NAMESPACE); the server computes and stores the schedule so every client
// renders an identical bracket from the redacted room.

// ---------- tunable scaling (retune after playtesting) ----------

/** Most beats judged together in one heat — beyond this a round drags. */
export const MAX_HEAT_SIZE = 4;
/** Give two different players the same sound (never one player twice) at ≥5. */
export function draftCopies(n: number): number {
  return n >= 5 ? 2 : 1;
}
/** Per-pick draft seconds — shorter as the lobby (and total picks) grows. */
const PICK_SECONDS_BY_N = [25, 25, 25, 25, 22, 18, 18, 14, 12, 12]; // index = n
export function draftPickSeconds(n: number): number {
  return PICK_SECONDS_BY_N[clampInt(n, 0, PICK_SECONDS_BY_N.length - 1)];
}
/** How much bigger than the bare pick count the board is, for real choice. */
const DRAFT_MARGIN = 1.35;
/** Distinct sounds shown on the draft board (bounded by the catalog). */
export function draftBoardSize(
  n: number,
  picksPerPlayer: number,
  catalogSize: number
): number {
  const copies = draftCopies(n);
  const need = Math.ceil((n * picksPerPlayer * DRAFT_MARGIN) / copies);
  return Math.min(catalogSize, Math.max(picksPerPlayer + 2, need));
}
/**
 * Group-heat sizes for an n-player lobby, as balanced as possible with no heat
 * over MAX_HEAT_SIZE: 8 → [4,4], 7 → [4,3], 5 → [3,2], 9 → [3,3,3].
 */
export function heatSizes(n: number): number[] {
  const groups = Math.max(1, Math.ceil(n / MAX_HEAT_SIZE));
  const base = Math.floor(n / groups);
  const extra = n % groups;
  return Array.from({ length: groups }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * Voting seconds for a heat, scaled by how many beats there are to listen to.
 * It's a cap, not a floor — a heat settles the instant everyone has voted.
 */
export function voteSecondsForHeat(size: number): number {
  return 20 + 15 * Math.max(1, size);
}

const PARTY_GROUP_SEED_SALT = 0x50617274; // "Part"
const PARTY_FINAL_SEED_SALT = 0x46696e61; // "Fina"

// ---------- helpers ----------

function clampInt(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.floor(n)));
}

function shuffleInPlace<T>(items: T[], rng: () => number): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

/** Serpentine draft order: 0..n-1, then n-1..0, repeated picksPerPlayer times. */
export function snakeOrder(n: number, picksPerPlayer: number): number[] {
  const order: number[] = [];
  for (let round = 0; round < picksPerPlayer; round++) {
    const seats = Array.from({ length: n }, (_, i) => i);
    if (round % 2 === 1) seats.reverse();
    order.push(...seats);
  }
  return order;
}

// ---------- scheduling ----------

/**
 * The group stage: every seat shuffled off the room seed, then chunked into
 * balanced heats of at most MAX_HEAT_SIZE. Each beat is heard exactly once here;
 * the two strongest winners meet later in a 1v1 final (see openNextHeat).
 */
export function scheduleHeats(n: number, seed: number): PartyHeat[] {
  const seats = Array.from({ length: n }, (_, i) => i);
  shuffleInPlace(seats, mulberry32((seed ^ PARTY_GROUP_SEED_SALT) >>> 0));
  const heats: PartyHeat[] = [];
  let at = 0;
  for (const size of heatSizes(n)) {
    heats.push({ seats: seats.slice(at, at + size), stage: "group", votes: {} });
    at += size;
  }
  return heats;
}

// ---------- settlement ----------

function isConnected(player: PartyPlayer, now: number): boolean {
  return now - player.lastSeen <= CONNECTED_WINDOW_MS;
}

/** Vote counts for a heat, parallel to `heat.seats`. */
export function tallyHeat(heat: PartyHeat): number[] {
  const counts = new Array(heat.seats.length).fill(0);
  for (const voter of Object.keys(heat.votes)) {
    const slot = heat.seats.indexOf(heat.votes[Number(voter)]);
    if (slot >= 0) counts[slot]++;
  }
  return counts;
}

/**
 * How each seat performed *relative to the field it faced*, summed over the
 * heats it was in. Raw vote counts can't be compared across heats of different
 * sizes — a 7-player lobby splits [4,3], and the same voters spread over four
 * beats hand out fewer each than over three. Scaling by heat size normalises
 * that: an average beat scores 1.0 per heat whatever size its heat was.
 */
function heatStrength(heats: PartyHeat[], n: number): number[] {
  const total = new Array(n).fill(0);
  for (const heat of heats) {
    const counts = tallyHeat(heat);
    const cast = counts.reduce((a, b) => a + b, 0);
    if (cast === 0) continue; // auto-judge-settled heat tells us nothing about votes
    heat.seats.forEach((seat, i) => {
      if (seat < n) total[seat] += (heat.seats.length * counts[i]) / cast;
    });
  }
  return total;
}

/**
 * Final is always 1v1. With two group heats that's both winners; with three
 * (9-player → [3,3,3]) take the two strongest by group-stage vote share, then
 * quality / earliest submit / seat — same tie ladder as standings. Used when
 * openNextHeat appends the final after the last group heat settles.
 */
export function pickFinalists(
  winners: number[],
  heats: PartyHeat[],
  n: number,
  quality: Array<QualityBreakdown | undefined>,
  submittedAt: Array<number | undefined>
): number[] {
  if (winners.length <= 2) return winners.slice();
  const strength = heatStrength(heats, n);
  const ranked = winners.slice();
  ranked.sort((a, b) => {
    if (strength[b] !== strength[a]) return strength[b] - strength[a];
    const qa = quality[a];
    const qb = quality[b];
    if (qa && qb) {
      const c = compareQuality(qa, qb);
      if (c !== 0) return c;
    } else if (qa) return -1;
    else if (qb) return 1;
    const sa = submittedAt[a] ?? Infinity;
    const sb = submittedAt[b] ?? Infinity;
    if (sa !== sb) return sa - sb;
    return a - b;
  });
  return ranked.slice(0, 2);
}

/**
 * The auto-judge over any number of seats: best quality, then earliest submit,
 * then lowest seat. Used for tie-breaks and for empty heats nobody voted in.
 */
export function roboBest(
  seats: number[],
  quality: Array<QualityBreakdown | undefined>,
  submittedAt: Array<number | undefined>
): number {
  return seats.reduce((best, seat) => {
    const qb = quality[best];
    const qs = quality[seat];
    if (qb && qs) {
      const c = compareQuality(qs, qb);
      if (c !== 0) return c < 0 ? seat : best;
    } else if (qs) return seat;
    else if (qb) return best;
    const sb = submittedAt[best] ?? Infinity;
    const ss = submittedAt[seat] ?? Infinity;
    if (ss !== sb) return ss < sb ? seat : best;
    return Math.min(best, seat);
  }, seats[0]);
}

/** Decide a heat: most votes wins; a tie (including 0-0) calls the auto-judge. */
export function settleHeat(
  heat: PartyHeat,
  quality: Array<QualityBreakdown | undefined>,
  submittedAt: Array<number | undefined>
): void {
  if (heat.winner !== undefined || heat.seats.length === 0) return;
  const counts = tallyHeat(heat);
  const top = Math.max(...counts);
  const leaders = heat.seats.filter((_, i) => counts[i] === top);
  if (top > 0 && leaders.length === 1) {
    heat.winner = leaders[0];
    heat.resolvedBy = "vote";
  } else {
    heat.winner = roboBest(leaders, quality, submittedAt);
    heat.resolvedBy = "robo";
  }
}

/**
 * Final ranking: how far a beat got (champion → final runner-up → group winners
 * cut from a 3-way scramble → the rest), then how it polled against its own
 * heat, then the auto-judge (quality), earliest submit, seat. Tiers keep the
 * comparison fair — every seat within a tier has been through the same depth.
 */
export function computeStandings(
  heats: PartyHeat[],
  n: number,
  quality: Array<QualityBreakdown | undefined>,
  submittedAt: Array<number | undefined>
): number[] {
  const final = heats.find((h) => h.stage === "final");
  const champion = heats[heats.length - 1]?.winner;
  // Group winners not in the 1v1 final still outrank anyone who lost in groups.
  const groupWinners = new Set(
    heats
      .filter((h) => h.stage === "group" && h.winner !== undefined)
      .map((h) => h.winner as number)
  );
  const tier = (seat: number): number => {
    if (seat === champion) return 0;
    if (final?.seats.includes(seat)) return 1;
    if (groupWinners.has(seat)) return 2;
    return 3;
  };
  const strength = heatStrength(heats, n);
  const seats = Array.from({ length: n }, (_, i) => i);
  seats.sort((x, y) => {
    if (tier(x) !== tier(y)) return tier(x) - tier(y);
    if (strength[y] !== strength[x]) return strength[y] - strength[x];
    const qx = quality[x];
    const qy = quality[y];
    if (qx && qy) {
      const c = compareQuality(qx, qy);
      if (c !== 0) return c;
    } else if (qx) return -1;
    else if (qy) return 1;
    const sx = submittedAt[x] ?? Infinity;
    const sy = submittedAt[y] ?? Infinity;
    if (sx !== sy) return sx - sy;
    return x - y;
  });
  return seats;
}

// ---------- lazy advance ----------

/**
 * True once every connected player who *could* vote in this heat has. Entrants
 * vote too (just not for themselves), so the only skipped players are the
 * disconnected and anyone with no legal choice (a one-beat heat).
 */
function heatComplete(room: PartyRoom, heat: PartyHeat, now: number): boolean {
  for (let seat = 0; seat < room.players.length; seat++) {
    if (!isConnected(room.players[seat], now)) continue;
    if (heat.seats.every((s) => s === seat)) continue; // nothing they may pick
    if (heat.votes[seat] === undefined) return false;
  }
  return true;
}

/** Open the next heat, appending the final once the group stage is done. Returns
 * false when the tournament is finished (champion set, phase → done). */
function openNextHeat(
  room: PartyRoom,
  settleTime: number,
  quality: Array<QualityBreakdown | undefined>,
  submittedAt: Array<number | undefined>
): boolean {
  const t = room.tournament!;

  const crown = (): boolean => {
    t.championSeat = t.heats[t.heatIndex]?.winner;
    t.standings = computeStandings(t.heats, room.players.length, quality, submittedAt);
    room.phase = "done";
    return false;
  };

  const openAt = (index: number): boolean => {
    t.heatIndex = index;
    t.deadline = settleTime + voteSecondsForHeat(t.heats[index].seats.length) * 1000;
    return true;
  };

  if (t.heatIndex + 1 < t.heats.length) return openAt(t.heatIndex + 1);
  // Last group heat just settled: open a 1v1 final. A lobby with a single group
  // heat has already crowned its champion (that heat *was* the decision).
  const groups = t.heats.filter((h) => h.stage === "group");
  if (t.heats.some((h) => h.stage === "final") || groups.length <= 1) return crown();

  const winners = groups.map((h) => h.winner as number);
  // 9-player → 3 winners; cut to the two strongest so the final stays a duel.
  const finalists = pickFinalists(
    winners,
    groups,
    room.players.length,
    quality,
    submittedAt
  );
  shuffleInPlace(finalists, mulberry32((room.seed ^ PARTY_FINAL_SEED_SALT) >>> 0));
  t.heats.push({ seats: finalists, stage: "final", votes: {} });
  return openAt(t.heats.length - 1);
}

/**
 * Apply expired/complete voting heats to the tournament in place. Pure over
 * (room, now): a stale room fast-forwards through every overdue heat (settling
 * by auto-judge when no votes came in), chaining each new deadline off the expired one
 * exactly like the versus draft auto-pick. Returns true if anything changed.
 */
export function advancePartyTournament(room: PartyRoom, now: number): boolean {
  const t = room.tournament;
  if (!t?.heats) return false;
  const quality = room.players.map((p) => p.quality);
  const submittedAt = room.players.map((p) => p.submittedAt);
  let changed = false;
  let guard = t.heats.length + room.players.length + 4;

  while (room.phase === "voting" && guard-- > 0) {
    const heat = t.heats[t.heatIndex];
    if (!heat) break;
    const expired = now > t.deadline;
    if (!expired && !heatComplete(room, heat, now)) break;
    const settleTime = expired ? t.deadline : now;
    settleHeat(heat, quality, submittedAt);
    changed = true;
    if (!openNextHeat(room, settleTime, quality, submittedAt)) break;
  }
  return changed;
}
