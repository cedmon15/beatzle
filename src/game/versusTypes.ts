import type { Genre, SoundId } from "../types.js";
import type { QualityBreakdown } from "./quality.js";

// Shared wire types and constants for the versus (1v1) mode. Imported by both
// the client hooks and the Vercel functions in api/, so everything here must
// stay pure and environment-agnostic. The full Room shape (with device
// tokens) never leaves the server — clients only ever see RedactedRoom.

export type RoomPhase =
  | "lobby"
  | "draft"
  | "build"
  | "voting"
  | "done"
  | "abandoned";

export type MatchMode = "standard" | "draft";
export type JudgeMode = "algo" | "vote";

/** Two bars of sixteenth notes — the versus grid is deliberately longer than the
 * single-player 16-step bar so players can build fuller, 2-bar grooves. */
export const VERSUS_STEPS = 32;

/** Tempo is player-chosen in versus (no genre to fix it). Room.bpm seeds the
 * slider; each player can nudge their own beat's tempo within these bounds. */
export const VERSUS_DEFAULT_BPM = 110;
export const VERSUS_BPM_MIN = 70;
export const VERSUS_BPM_MAX = 180;

/** Versus has no genre, but the melodic voices still need a key. This fixes one
 * consonant key (dusty minor pentatonic) for every versus beat and vote page. */
export const VERSUS_MELODY_GENRE: Genre = "boombap";

/** Snake-ish draft order: B's double pick repays A going first, then strict
 * alternation. Six picks each. */
export const DRAFT_ORDER: ReadonlyArray<0 | 1> = [
  0, 1, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0,
];
export const DRAFT_KIT_SIZE = 6;
export const PICK_SECONDS = 25;

export const BUILD_SECONDS_OPTIONS = [60, 120, 180, 300] as const;
export type BuildSeconds = (typeof BUILD_SECONDS_OPTIONS)[number];

/** How long past the build deadline a submit is still honored. */
export const BUILD_GRACE_MS = 30_000;
/** Opponent counts as connected if they polled within this window. */
export const CONNECTED_WINDOW_MS = 30_000;
/**
 * Public voting hard cap after both players submit. Either player can close
 * early (both must agree), but nobody can hold the match open past this.
 * Feature: 3-minute crowd-vote cap.
 */
export const VOTING_WINDOW_MS = 3 * 60 * 1000;

export interface DraftState {
  /** picks[0] = host's sounds, picks[1] = guest's, in pick order. */
  picks: [SoundId[], SoundId[]];
  /** Remaining undrafted catalog. */
  pool: SoundId[];
  /** 0..11; whose turn = DRAFT_ORDER[pickIndex]. */
  pickIndex: number;
  /** ms epoch; expiry triggers a deterministic auto-pick. */
  deadline: number;
}

export interface VersusResult {
  /** 0 / 1 = player index, -1 = dead heat. */
  winner: 0 | 1 | -1;
  byForfeit?: boolean;
  /**
   * Quality breakdowns — always set for algo-judged rooms; also set when a
   * crowd-vote tie is broken by the auto-judge (`resolvedBy: "robo"`).
   */
  breakdown?: [QualityBreakdown, QualityBreakdown];
  /** Vote-judged rooms: tallies snapshotted when voting closed. */
  votes?: { a: number; b: number };
  /**
   * Vote-judged rooms: how the winner was chosen. `"robo"` means tallies
   * tied (incl. 0–0) and the quality auto-judge broke the deadlock — clients
   * then show `breakdown` scores/bars instead of the tied vote totals.
   */
  resolvedBy?: "vote" | "robo";
}

/** Full server-side player record. `token` must never reach the other client. */
export interface RoomPlayer {
  token: string;
  name: string;
  ready: boolean;
  /** ms epoch of the player's last poll/action (drives "connected"). */
  lastSeen: number;
  /** versusCodec-encoded submission. */
  pattern?: string;
  /** The tempo this player chose for their own beat (set at submit). */
  bpm?: number;
  submittedAt?: number;
  closedVoting?: boolean;
}

/** Full server-side room state, stored as one JSON value in Redis. */
export interface Room {
  id: string;
  /** CAS version, incremented on every write. */
  v: number;
  createdAt: number;
  phase: RoomPhase;
  matchMode: MatchMode;
  judge: JudgeMode;
  /** Default tempo both players' sliders start from; each may override it. */
  bpm: number;
  steps: number;
  buildSeconds: BuildSeconds;
  /** Melody seed + draft auto-pick seed namespace. */
  seed: number;
  /** Standard mode: the shared kit (canonical order). */
  kit?: SoundId[];
  draft?: DraftState;
  buildDeadline?: number;
  votingDeadline?: number;
  /** Index 0 = host / first-queued. */
  players: RoomPlayer[];
  isQueueMatch: boolean;
  result?: VersusResult;
}

// ---------- Redacted wire form (what clients actually receive) ----------

export interface RedactedPlayer {
  name: string;
  ready: boolean;
  /** True on the entry that is the caller. */
  you: boolean;
  submitted: boolean;
  closedVoting: boolean;
  /** Polled within CONNECTED_WINDOW_MS. */
  connected: boolean;
  /** This player's chosen tempo (falls back to the room default until submit). */
  bpm: number;
}

export interface RedactedRoom {
  id: string;
  phase: RoomPhase;
  matchMode: MatchMode;
  judge: JudgeMode;
  bpm: number;
  steps: number;
  buildSeconds: BuildSeconds;
  seed: number;
  kit?: SoundId[];
  draft?: DraftState;
  buildDeadline?: number;
  votingDeadline?: number;
  players: RedactedPlayer[];
  isQueueMatch: boolean;
  /** Caller's seat index, or null for spectators. */
  you: 0 | 1 | null;
  /** Caller's own submitted pattern (rejoin insurance). */
  myPattern?: string;
  /** Both encoded patterns, present only once the match is decided/being voted. */
  patterns?: [string | null, string | null];
  result?: VersusResult;
}

/** Payload of GET /api/vote — beats anonymized as A/B for public listeners. */
export interface VoteInfo {
  /** Each beat plays at the tempo its creator chose. */
  bpms: { a: number; b: number };
  steps: number;
  seed: number;
  beats: { a: string; b: string };
  kits: { a: SoundId[]; b: SoundId[] };
  tallies: { a: number; b: number };
  /** False once voting has closed. */
  open: boolean;
  youVoted: boolean;
  /** Player names, revealed only after voting closes. */
  names?: { a: string; b: string };
  /** "a" | "b" | "tie", present once closed. */
  outcome?: "a" | "b" | "tie";
  /** Present once closed — `"robo"` when auto-judge broke a vote tie. */
  resolvedBy?: "vote" | "robo";
}
