import type { Genre, SoundId } from "../types.js";
import type { QualityBreakdown } from "./quality.js";
import type { BuildSeconds } from "./versusTypes.js";

// Shared wire types and constants for Beat Party — the 3-to-9-player tournament
// mode. Imported by both the client hooks and the Vercel functions in api/, so
// everything here stays pure and environment-agnostic. Like versus, the full
// PartyRoom (with device tokens) never leaves the server — clients only ever
// see RedactedPartyRoom.
//
// Beat Party is a parallel system to the 1v1 versus mode: it reuses all the pure
// game logic (quality grader, codec, kit builder, melody) but has its own
// N-player room shape and an in-game voting tournament of sequential *heats*
// (3–4 beats judged together, one vote each), rather than versus's public A/B
// ballot page.

/**
 * Below three, a heat can only ever tie: each of two players may vote solely for
 * the other, so every heat would fall to the auto-judge and the vote is theatre.
 */
export const PARTY_MIN_PLAYERS = 3;
export const PARTY_MAX_PLAYERS = 9;

export type PartyPhase =
  | "lobby"
  | "draft"
  | "build"
  | "voting"
  | "reveal"
  | "done"
  | "abandoned";

/**
 * Which game the party is playing.
 * - `tournament` — the original: everyone builds at once, heats vote to a champion.
 * - `telephone`  — a chain: one generated beat, copied player by player, each
 *                  hearing only the previous recreation. See TelephoneState.
 *
 * Rooms created before this field existed have no `gameMode`; every reader must
 * treat `undefined` as `"tournament"` (the party TTL is 3h, so they linger).
 */
export type PartyGameMode = "tournament" | "telephone";

/**
 * How kits are assigned before the build:
 * - `shared`     — every player gets the same kit (host picks the size).
 * - `randomEach` — every player gets a different random kit of the same size.
 * - `draft`      — an N-player snake draft.
 *
 * Telephone ignores this entirely — its kits are derived per turn.
 */
export type PartyKitMode = "shared" | "randomEach" | "draft";

export type HeatStage = "group" | "final";

// ---------- telephone ----------

/**
 * One bar. Telephone is recreate-from-memory with only TELEPHONE_MAX_LISTENS
 * plays, so it uses the daily puzzle's grid length rather than the 32-step
 * tournament grid — two bars is far more than anyone can hold after 3 listens.
 */
export const TELEPHONE_STEPS = 16;
export const TELEPHONE_MAX_LISTENS = 3;

/**
 * Per-turn seconds. Telephone is sequential — only one player builds at a time —
 * so a full nine-player lobby multiplies whatever is chosen here nine times. The
 * tournament's 1/2/3/5 minute options would run 45 minutes; these keep a full
 * lobby around 15. Players can always lock in early.
 */
export const TELEPHONE_TURN_SECONDS_OPTIONS = [45, 60, 90, 120] as const;
export type TelephoneTurnSeconds =
  (typeof TELEPHONE_TURN_SECONDS_OPTIONS)[number];

/** Backstop per reveal step if the host stops pressing Next (or leaves). */
export const TELEPHONE_REVEAL_SECONDS = 60;

/**
 * Seconds on the clock for one build (tournament) or one turn (telephone). The
 * two ladders overlap at 60/120 but are otherwise different, and `buildSeconds`
 * carries whichever applies — so the deadline math in startParty needs no branch.
 */
export type PartySeconds = BuildSeconds | TelephoneTurnSeconds;

/** Reveal cursor value for the generated original, before any player's link. */
export const TELEPHONE_REVEAL_ORIGIN = -1;

/** One player's turn in the chain. */
export interface TelephoneLink {
  seat: number;
  /**
   * The kit this player is shown: the lanes they actually have to copy, plus
   * seeded decoys picked to be timbrally confusable (see game/confusable.ts).
   * Canonical ALL_SOUND_IDS order.
   */
  kit: SoundId[];
  /** Plays spent, capped at TELEPHONE_MAX_LISTENS. Server-owned so F5 can't reset it. */
  listens: number;
  /** versusCodec-encoded recreation. */
  pattern?: string;
  submittedAt?: number;
  /** F1 accuracy 0-100 against the beat this player actually heard. */
  accuracy?: number;
}

/** Full server-side telephone state. Most of this never reaches a client. */
export interface TelephoneState {
  /** Server-only: revealing the genre would narrow the kit. Never redacted out. */
  genre: Genre;
  /** Server-only until the reveal phase: the generated beat that started it all. */
  origin: string;
  originKit: SoundId[];
  /** Seat play order, shuffled off room.seed. */
  order: number[];
  /** Index into `order` / `links` whose turn is live. */
  turnIndex: number;
  links: TelephoneLink[];
  /** Reveal cursor: TELEPHONE_REVEAL_ORIGIN, then 0..links.length-1. */
  revealIndex: number;
  /** ms epoch backstop for the current reveal step. */
  revealDeadline?: number;
}

// ---------- draft ----------

export interface PartyDraftState {
  /** Snake seat order, length = players × picksPerPlayer; whose turn = order[pickIndex]. */
  order: number[];
  /** Per-seat picks, in pick order. picks[seat] is that player's kit-in-progress. */
  picks: SoundId[][];
  /** Remaining draftable slots. A sound appears `copies` times when copies > 1. */
  pool: SoundId[];
  pickIndex: number;
  /** ms epoch; expiry triggers a deterministic auto-pick. */
  deadline: number;
  /** How many copies of each board sound exist (1, or 2 when ≥5 players). */
  copies: number;
  /** The distinct board, in canonical order, for a stable layout as chips get taken. */
  board: SoundId[];
}

// ---------- tournament ----------

export interface PartyHeat {
  /**
   * Competing seats in display order (Beat A, B, C, D). Seeded-shuffled by the
   * server so the letters never leak seat order (seat 0 is always the host).
   */
  seats: number[];
  stage: HeatStage;
  /** voterSeat → the seat they backed. Presence enforces one vote per player. */
  votes: Record<number, number>;
  /** Winning seat once resolved (ties resolved to a concrete seat by the auto-judge). */
  winner?: number;
  resolvedBy?: "vote" | "robo";
}

export interface PartyTournament {
  /** Group heats in play order, then (for 5+ lobbies) a 1v1 final of the top two winners. */
  heats: PartyHeat[];
  /** The heat currently open for voting. */
  heatIndex: number;
  /** ms epoch deadline for the current heat's voting. */
  deadline: number;
  /** Seats ranked best-first, set when the champion is crowned. */
  standings?: number[];
  /** Set once the final heat is decided. */
  championSeat?: number;
}

// ---------- full server-side state ----------

/** Full server-side player record. `token` must never reach another client. */
export interface PartyPlayer {
  token: string;
  name: string;
  /** ms epoch of the player's last poll/action (drives "connected"). */
  lastSeen: number;
  /** Resolved at start (shared/randomEach) or accumulated during the draft. */
  kit?: SoundId[];
  /** versusCodec-encoded submission. */
  pattern?: string;
  /** The tempo this player chose for their own beat (set at submit). */
  bpm?: number;
  submittedAt?: number;
  /** Server-computed at submit; used for the auto-judge tie-break and result display. */
  quality?: QualityBreakdown;
}

/** Full server-side room state, stored as one JSON value in Redis (pty:room:{id}). */
export interface PartyRoom {
  id: string;
  /** CAS version, incremented on every write. */
  v: number;
  createdAt: number;
  phase: PartyPhase;
  /** Absent on rooms created before telephone shipped — read as "tournament". */
  gameMode?: PartyGameMode;
  kitMode: PartyKitMode;
  /** shared/randomEach: host-chosen sound count (VERSUS_KIT_MIN..MAX). */
  kitSize: number;
  /** draft: sounds each player drafts. */
  picksPerPlayer: number;
  /** Default tempo each player's slider starts from; each may override it. */
  bpm: number;
  steps: number;
  buildSeconds: PartySeconds;
  /** Melody seed + kit/draft/tournament seed namespace. */
  seed: number;
  /** shared mode only: the one kit everyone builds with (canonical order). */
  kit?: SoundId[];
  draft?: PartyDraftState;
  buildDeadline?: number;
  /** Index 0 = host. */
  players: PartyPlayer[];
  tournament?: PartyTournament;
  telephone?: TelephoneState;
}

// ---------- redacted wire form (what clients actually receive) ----------

export interface RedactedPartyPlayer {
  name: string;
  /** True on the entry that is the caller. */
  you: boolean;
  /** True for seat 0. */
  isHost: boolean;
  /** Polled within CONNECTED_WINDOW_MS. */
  connected: boolean;
  submitted: boolean;
  /** This player's chosen tempo (falls back to the room default until submit). */
  bpm: number;
  /** The caller's own kit always; every player's kit once phase ≥ build. */
  kit?: SoundId[];
  /** Server-computed beat score, revealed once phase is voting/done. */
  quality?: QualityBreakdown;
}

export interface RedactedPartyHeat {
  seats: number[];
  stage: HeatStage;
  /** Vote counts, parallel to `seats`. */
  tallies: number[];
  /** The seat the caller backed in this heat, if they voted. */
  myVote?: number;
  winner?: number;
  resolvedBy?: "vote" | "robo";
}

export interface RedactedPartyTournament {
  heats: RedactedPartyHeat[];
  heatIndex: number;
  deadline: number;
  standings?: number[];
  championSeat?: number;
}

export interface RedactedTelephoneLink {
  seat: number;
  /** The caller's own presented kit while they play; everyone's once revealed. */
  kit?: SoundId[];
  listens: number;
  submitted: boolean;
  /** Revealed with the beat itself, in phase reveal/done. */
  pattern?: string;
  accuracy?: number;
}

/** A beat plus the kit needed to decode and render it. */
export interface TelephoneBeat {
  pattern: string;
  kit: SoundId[];
}

export interface RedactedTelephone {
  order: number[];
  turnIndex: number;
  links: RedactedTelephoneLink[];
  revealIndex: number;
  revealDeadline?: number;
  /**
   * The beat to copy — sent ONLY to the seat whose turn it is. Playback is local
   * synthesis, so the active player's own client has to hold the pattern; the
   * point of gating it here is that nobody *else* (waiting player, spectator,
   * someone who has already gone) ever receives the link ahead of them.
   */
  hearing?: TelephoneBeat;
  /** The generated original. Withheld until phase is reveal/done. */
  origin?: TelephoneBeat;
}

export interface RedactedPartyRoom {
  id: string;
  /** CAS version from the server room — clients drop snapshots with an older `v`. */
  v: number;
  phase: PartyPhase;
  /** Always emitted, even for legacy rooms that stored no gameMode. */
  gameMode: PartyGameMode;
  kitMode: PartyKitMode;
  kitSize: number;
  picksPerPlayer: number;
  bpm: number;
  steps: number;
  buildSeconds: PartySeconds;
  seed: number;
  kit?: SoundId[];
  draft?: PartyDraftState;
  buildDeadline?: number;
  players: RedactedPartyPlayer[];
  /** Caller's seat index, or null for spectators. */
  you: number | null;
  /** Caller's own submitted pattern (rejoin insurance). */
  myPattern?: string;
  /** Every player's encoded pattern by seat, present once phase is voting/done. */
  patterns?: (string | null)[];
  tournament?: RedactedPartyTournament;
  telephone?: RedactedTelephone;
}
