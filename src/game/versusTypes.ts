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

export const VERSUS_STEPS = 16;

/** Snake-ish draft order: B's double pick repays A going first, then strict
 * alternation. Six picks each. */
export const DRAFT_ORDER: ReadonlyArray<0 | 1> = [
  0, 1, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0,
];
export const DRAFT_KIT_SIZE = 6;
export const PICK_SECONDS = 25;

export const BUILD_SECONDS_OPTIONS = [60, 120, 180, 300] as const;
export type BuildSeconds = (typeof BUILD_SECONDS_OPTIONS)[number];

/** Genres a versus room can be created with (same set the generator knows). */
export const VERSUS_GENRES: Genre[] = [
  "boombap",
  "trap",
  "disco",
  "house",
  "techno",
  "dnb",
  "drill",
];

/** How long past the build deadline a submit is still honored. */
export const BUILD_GRACE_MS = 30_000;
/** Opponent counts as connected if they polled within this window. */
export const CONNECTED_WINDOW_MS = 30_000;
/** Public voting hard cap after both players submit. */
export const VOTING_WINDOW_MS = 24 * 60 * 60 * 1000;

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
  /** Algo-judged rooms: the authoritative server-computed breakdowns. */
  breakdown?: [QualityBreakdown, QualityBreakdown];
  /** Vote-judged rooms: tallies snapshotted when voting closed. */
  votes?: { a: number; b: number };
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
  genre: Genre;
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
}

export interface RedactedRoom {
  id: string;
  phase: RoomPhase;
  matchMode: MatchMode;
  judge: JudgeMode;
  genre: Genre;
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
  genre: Genre;
  bpm: number;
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
}
