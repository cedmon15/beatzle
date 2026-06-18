// Shared domain types for BeatMatch. These are referenced across the audio
// engine, game model, and UI components, so changes here ripple widely.

/** Visual shape primitives a sound can be drawn as on the grid. */
export type ShapeKind =
  | "circle"
  | "square"
  | "triangle"
  | "diamond"
  | "hexagon"
  | "star"
  | "cross"
  | "pentagon"
  | "chevron"
  | "burst"
  | "heart"
  | "flower";

/** Stable identifiers for each synthesized drum/instrument voice. */
export type SoundId =
  | "bass"
  | "snare"
  | "hat"
  | "clap"
  | "tom"
  | "openHat"
  | "rim"
  | "cowbell"
  | "shaker"
  | "crash"
  | "pluck"
  | "chord";

/**
 * Musical role a sound plays in a groove. The procedural generator places
 * sounds by role (not by id), so newly added sounds inherit sensible,
 * genre-aware placement automatically by mapping to one of these roles.
 * See SOUND_ROLE in game/generator.ts.
 */
export type Role =
  | "kick" // low-end anchor (bass)
  | "backbeat" // 2 & 4 / half-time accent (snare, clap)
  | "keepTime" // steady 8th/16th pulse (hat, shaker)
  | "accent" // sparse offbeat colour (openHat)
  | "perc" // syncopated percussion fills (tom, rim, cowbell)
  | "cymbal" // bar-start wash (crash)
  | "melodic"; // tonal stabs on strong beats (pluck, chord)

/** Genres the procedural generator knows how to build patterns for. */
export type Genre =
  | "boombap"
  | "trap"
  | "disco"
  | "synthwave"
  | "house"
  | "techno"
  | "dnb"
  | "reggaeton"
  | "lofi";

/** Top-level screen the app is showing. Drives routing in App.tsx. */
export type Mode = "menu" | "daily" | "practice" | "sandbox";

/**
 * A synthesis voice: schedules a single hit on the Web Audio graph at `time`,
 * routed into `out`. Implemented per-sound in audio/voices.ts.
 */
export type Voice = (ctx: AudioContext, time: number, out: AudioNode) => void;

/** Catalog entry describing how a sound looks and sounds. */
export interface Sound {
  id: SoundId;
  label: string;
  shape: ShapeKind;
  /** CSS color token name (see styles/tokens.css), e.g. "--c-bass". */
  colorVar: string;
  voice: Voice;
}

/**
 * A drum pattern: for each sound id, a boolean array of length `steps`.
 * `pattern[soundId][i] === true` means that sound fires on step i.
 */
export type Pattern = Partial<Record<SoundId, boolean[]>>;

/** Configuration for one puzzle level (drives difficulty ramp). */
export interface LevelConfig {
  level: number;
  steps: number;
  /** Subset of sound ids available on this level's palette. */
  sounds: SoundId[];
  genre: Genre;
  bpm: number;
  /** Short onboarding hint shown on the intro screen. */
  hint: string;
}

/** High-level phases of the gameplay loop. */
export type GamePhase = "intro" | "building" | "result";

/** Result of comparing the player's grid against the target. */
export interface Score {
  /** 0-100 F1-based accuracy. */
  accuracy: number;
  correct: number;
  missed: number;
  extra: number;
  /** Per-(sound,step) classification for the share grid. */
  perCell: CellResult[];
}

export type CellResult = "correct" | "missed" | "extra" | "emptyMatch";
