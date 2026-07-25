import type { SoundId } from "../types.js";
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
  | "done"
  | "abandoned";

/**
 * How kits are assigned before the build:
 * - `shared`     — every player gets the same kit (host picks the size).
 * - `randomEach` — every player gets a different random kit of the same size.
 * - `draft`      — an N-player snake draft.
 */
export type PartyKitMode = "shared" | "randomEach" | "draft";

export type HeatStage = "group" | "final";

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
  kitMode: PartyKitMode;
  /** shared/randomEach: host-chosen sound count (VERSUS_KIT_MIN..MAX). */
  kitSize: number;
  /** draft: sounds each player drafts. */
  picksPerPlayer: number;
  /** Default tempo each player's slider starts from; each may override it. */
  bpm: number;
  steps: number;
  buildSeconds: BuildSeconds;
  /** Melody seed + kit/draft/tournament seed namespace. */
  seed: number;
  /** shared mode only: the one kit everyone builds with (canonical order). */
  kit?: SoundId[];
  draft?: PartyDraftState;
  buildDeadline?: number;
  /** Index 0 = host. */
  players: PartyPlayer[];
  tournament?: PartyTournament;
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

export interface RedactedPartyRoom {
  id: string;
  /** CAS version from the server room — clients drop snapshots with an older `v`. */
  v: number;
  phase: PartyPhase;
  kitMode: PartyKitMode;
  kitSize: number;
  picksPerPlayer: number;
  bpm: number;
  steps: number;
  buildSeconds: BuildSeconds;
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
}
