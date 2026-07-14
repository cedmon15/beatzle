import { mulberry32 } from "./rng.js";
import { compareQuality, type QualityBreakdown } from "./quality.js";
import { CONNECTED_WINDOW_MS } from "./versusTypes.js";
import type {
  PartyDuel,
  PartyPlayer,
  PartyRoom,
  PartyTournament,
} from "./partyTypes.js";

// Pure, deterministic tournament logic for Beat Party: schedule a group stage,
// settle duels from votes (ties broken by the robo judge), rank standings, and
// run a single-elimination knockout to a champion. No DOM, no Date, no genre —
// importable by the Vercel functions in api/. All randomness flows through
// mulberry32(seed ^ NAMESPACE); the server computes and stores the schedule so
// every client renders an identical bracket from the redacted room.

// ---------- tunable scaling (retune after playtesting) ----------

/** At most this many group rounds regardless of lobby size, to keep it snappy. */
const GROUP_ROUNDS_CAP = 3;
/** Voting time per round (ms). Rounds also settle early once everyone eligible votes. */
export const PARTY_VOTE_SECONDS = 45;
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
/** How many beats advance to the knockout bracket (1 = winner-takes-all). */
export function partyKnockoutSize(n: number): number {
  if (n <= 3) return 1;
  if (n === 4) return 2;
  return 4;
}
/** Duels shown at once in a group round (a matching over the seats). */
export function partyConcurrentDuels(n: number): number {
  return Math.floor(n / 2);
}

const PARTY_GROUP_SEED_SALT = 0x50617274; // "Part"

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

/**
 * Full round-robin schedule via the circle method: each returned round is a
 * perfect matching (disjoint pairs), so within a round no beat appears twice and
 * every player is either in one duel or free to vote on all the others. Odd
 * lobbies get one bye per round (dropped).
 */
function circleRounds(n: number): Array<Array<[number, number]>> {
  const m = n % 2 === 0 ? n : n + 1;
  const bye = n; // only present when n is odd
  const arr = Array.from({ length: m }, (_, i) => i);
  const rounds: Array<Array<[number, number]>> = [];
  for (let r = 0; r < m - 1; r++) {
    const pairs: Array<[number, number]> = [];
    for (let i = 0; i < m / 2; i++) {
      const p1 = arr[i];
      const p2 = arr[m - 1 - i];
      if (p1 !== bye && p2 !== bye) {
        pairs.push(p1 < p2 ? [p1, p2] : [p2, p1]);
      }
    }
    rounds.push(pairs);
    // Rotate everyone but arr[0] one step (standard circle method).
    const rest = arr.slice(1);
    rest.unshift(rest.pop() as number);
    for (let i = 1; i < m; i++) arr[i] = rest[i - 1];
  }
  return rounds;
}

// ---------- scheduling ----------

/**
 * Build the group stage: a seed-shuffled slice of the full round-robin capped at
 * GROUP_ROUNDS_CAP rounds. Returns a flat duel list plus the round groupings
 * (indices into that list) shown together.
 */
export function scheduleGroupStage(
  n: number,
  seed: number
): { duels: PartyDuel[]; rounds: number[][] } {
  const allRounds = circleRounds(n);
  const rng = mulberry32((seed ^ PARTY_GROUP_SEED_SALT) >>> 0);
  shuffleInPlace(allRounds, rng);
  const chosen = allRounds.slice(0, Math.min(allRounds.length, GROUP_ROUNDS_CAP));

  const duels: PartyDuel[] = [];
  const rounds: number[][] = [];
  for (const pairs of chosen) {
    shuffleInPlace(pairs, rng);
    const idx: number[] = [];
    for (const [a, b] of pairs) {
      idx.push(duels.length);
      duels.push({ a, b, stage: "group", votes: {} });
    }
    rounds.push(idx);
  }
  return { duels, rounds };
}

/** Standard-bracket seeding: top seeds meet the bottom seeds first. */
function firstKnockoutPairs(seeds: number[]): Array<[number, number]> {
  if (seeds.length <= 2) return [[seeds[0], seeds[1]]];
  return [
    [seeds[0], seeds[3]],
    [seeds[1], seeds[2]],
  ];
}

// ---------- settlement ----------

function isConnected(player: PartyPlayer, now: number): boolean {
  return now - player.lastSeen <= CONNECTED_WINDOW_MS;
}

function tallyDuel(duel: PartyDuel): { a: number; b: number } {
  let a = 0;
  let b = 0;
  for (const seat of Object.keys(duel.votes)) {
    if (duel.votes[Number(seat)] === "a") a++;
    else b++;
  }
  return { a, b };
}

function roboWinner(
  a: number,
  b: number,
  quality: Array<QualityBreakdown | undefined>,
  submittedAt: Array<number | undefined>
): number {
  const qa = quality[a];
  const qb = quality[b];
  if (qa && qb) {
    const c = compareQuality(qa, qb);
    if (c !== 0) return c < 0 ? a : b;
  } else if (qa) return a;
  else if (qb) return b;
  const sa = submittedAt[a] ?? Infinity;
  const sb = submittedAt[b] ?? Infinity;
  if (sa !== sb) return sa < sb ? a : b;
  return Math.min(a, b);
}

/** Decide a duel: more votes wins; a tie (including 0-0) calls the robo judge. */
export function settleDuel(
  duel: PartyDuel,
  quality: Array<QualityBreakdown | undefined>,
  submittedAt: Array<number | undefined>
): void {
  if (duel.winner !== undefined) return;
  const { a, b } = tallyDuel(duel);
  if (a > b) {
    duel.winner = duel.a;
    duel.resolvedBy = "vote";
  } else if (b > a) {
    duel.winner = duel.b;
    duel.resolvedBy = "vote";
  } else {
    duel.winner = roboWinner(duel.a, duel.b, quality, submittedAt);
    duel.resolvedBy = "robo";
  }
}

/**
 * Rank seats after the group stage: most duel wins, then most votes received,
 * then the robo judge (quality), then earliest submit, then seat order.
 */
export function computeStandings(
  duels: PartyDuel[],
  n: number,
  quality: Array<QualityBreakdown | undefined>,
  submittedAt: Array<number | undefined>
): number[] {
  const wins = new Array(n).fill(0);
  const votesFor = new Array(n).fill(0);
  for (const d of duels) {
    if (d.stage !== "group" || d.winner === undefined) continue;
    wins[d.winner]++;
    const t = tallyDuel(d);
    votesFor[d.a] += t.a;
    votesFor[d.b] += t.b;
  }
  const seats = Array.from({ length: n }, (_, i) => i);
  seats.sort((x, y) => {
    if (wins[y] !== wins[x]) return wins[y] - wins[x];
    if (votesFor[y] !== votesFor[x]) return votesFor[y] - votesFor[x];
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

/** True once every connected non-participant has voted in every duel of the round. */
function roundComplete(room: PartyRoom, round: number[], now: number): boolean {
  const duels = room.tournament!.duels;
  for (const di of round) {
    const duel = duels[di];
    for (let seat = 0; seat < room.players.length; seat++) {
      if (seat === duel.a || seat === duel.b) continue;
      if (!isConnected(room.players[seat], now)) continue;
      if (duel.votes[seat] === undefined) return false;
    }
  }
  return true;
}

function appendRound(
  t: PartyTournament,
  pairs: Array<[number, number]>,
  stage: PartyDuel["stage"],
  settleTime: number
): void {
  const idx: number[] = [];
  for (const [a, b] of pairs) {
    idx.push(t.duels.length);
    t.duels.push({ a, b, stage, votes: {} });
  }
  t.rounds.push(idx);
  t.roundIndex = t.rounds.length - 1;
  t.deadline = settleTime + PARTY_VOTE_SECONDS * 1000;
}

/** Advance the bracket one round after the current round has been settled. Returns
 * false when the tournament is finished (champion set, phase → done). */
function advanceAfterRound(
  room: PartyRoom,
  settleTime: number,
  quality: Array<QualityBreakdown | undefined>,
  submittedAt: Array<number | undefined>
): boolean {
  const t = room.tournament!;
  const n = room.players.length;

  if (t.stage === "group") {
    if (t.roundIndex + 1 < t.rounds.length) {
      t.roundIndex++;
      t.deadline = settleTime + PARTY_VOTE_SECONDS * 1000;
      return true;
    }
    // Group stage complete → rank and seed the knockout.
    t.standings = computeStandings(t.duels, n, quality, submittedAt);
    const k = partyKnockoutSize(n);
    if (k <= 1) {
      t.championSeat = t.standings[0];
      room.phase = "done";
      return false;
    }
    t.stage = "knockout";
    const seeds = t.standings.slice(0, k);
    appendRound(t, firstKnockoutPairs(seeds), k === 2 ? "final" : "semi", settleTime);
    return true;
  }

  // Knockout: pair the winners of the round that just settled.
  const justRound = t.rounds[t.roundIndex];
  const winners = justRound.map((di) => t.duels[di].winner as number);
  if (winners.length <= 1) {
    t.championSeat = winners[0];
    room.phase = "done";
    return false;
  }
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i + 1 < winners.length; i += 2) {
    pairs.push([winners[i], winners[i + 1]]);
  }
  appendRound(t, pairs, winners.length === 2 ? "final" : "semi", settleTime);
  return true;
}

/**
 * Apply expired/complete voting rounds to the tournament in place. Pure over
 * (room, now): a stale room fast-forwards through every overdue round (settling
 * by robo when no votes came in), chaining each new deadline off the expired one
 * exactly like the versus draft auto-pick. Returns true if anything changed.
 */
export function advancePartyTournament(room: PartyRoom, now: number): boolean {
  const t = room.tournament;
  if (!t) return false;
  const quality = room.players.map((p) => p.quality);
  const submittedAt = room.players.map((p) => p.submittedAt);
  let changed = false;
  let guard = t.duels.length + room.players.length + 4;

  while (room.phase === "voting" && guard-- > 0) {
    const round = t.rounds[t.roundIndex];
    if (!round) break;
    const expired = now > t.deadline;
    if (!expired && !roundComplete(room, round, now)) break;
    const settleTime = expired ? t.deadline : now;
    for (const di of round) settleDuel(t.duels[di], quality, submittedAt);
    changed = true;
    if (!advanceAfterRound(room, settleTime, quality, submittedAt)) break;
  }
  return changed;
}
