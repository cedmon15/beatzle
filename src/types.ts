// Shared domain types for Beatzle. These are referenced across the audio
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
  | "flower"
  | "ring"
  | "bar"
  | "octagon"
  | "semicircle"
  | "bolt"
  // Versus-expansion shapes (one per new versus-only sound). See Shape.tsx.
  | "egg"
  | "trapezoid"
  | "wave"
  | "quatrefoil"
  | "kite"
  | "capsule"
  | "sunrays"
  | "droplet"
  | "spiral"
  | "shield"
  | "arch"
  | "lens"
  | "parallelogram"
  | "gear"
  | "hourglass"
  | "crescent"
  | "pinwheel"
  | "blob"
  | "spade"
  | "club"
  | "wedge"
  | "ribbon"
  | "flash"
  // Multi-cell phrase FX (versus pack 2) — one shape per new span sound.
  | "funnel"
  | "blade"
  | "crosshair"
  | "slash"
  | "well"
  | "steps"
  | "haze"
  | "ladder";

/** Stable identifiers for each synthesized drum/instrument voice. */
export type SoundId =
  | "bass"
  | "snare"
  | "hat"
  | "clap"
  | "tom"
  | "openHat"
  | "rim"
  | "shaker"
  | "crash"
  | "pluck"
  | "chord"
  | "ride"
  | "clave"
  | "sub"
  | "conga"
  | "lead"
  // Versus-only expansion voices (never selected by daily/practice/levels or
  // Sandbox; only reachable through versus random kits + the draft pool).
  | "punch"
  | "thud"
  | "snap"
  | "brush"
  | "smack"
  | "roll"
  | "maraca"
  | "tamb"
  | "riser"
  | "cabasa"
  | "cowbell"
  | "bongo"
  | "tabla"
  | "block"
  | "clank"
  | "china"
  | "gong"
  | "bell"
  | "reese"
  | "keys"
  | "organ"
  | "chime"
  | "zap"
  // Versus multi-cell phrase FX (2-/4-cell spans). Appended after zap — never
  // reorder earlier ids (remix/versus codecs key lanes by id string, but kit
  // display order still follows this list).
  | "downer"
  | "revHat"
  | "impact"
  | "whoosh"
  | "subDrop"
  | "hatFill"
  | "noiseWash"
  | "tomRun";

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
  | "perc" // syncopated percussion fills (tom, rim, conga)
  | "cymbal" // bar-start wash (crash)
  | "bass" // low melodic bassline that follows the kick (pluck/Bass)
  | "stab" // chordal pad/stab on strong beats (chord/Glow)
  | "lead" // mid-low synthy bass pulse (lead)
  | "ride" // steady swung ride with a bar-start accent (ride)
  | "clave" // son/dembow clave click (clave)
  | "sub"; // deep 808 sub-bass locked to the low end (sub)

/** Genres the procedural generator knows how to build patterns for. */
export type Genre =
  | "boombap"
  | "trap"
  | "disco"
  | "house"
  | "techno"
  | "dnb"
  | "drill";

/** Top-level screen the app is showing. Drives routing in App.tsx. */
export type Mode =
  | "menu"
  | "daily"
  // Personal Challenge (#/personal): the per-device bonus puzzle today's daily
  // unlocks. Same screen as the daily; App gates the route on that unlock.
  | "personal"
  | "practice"
  | "sandbox"
  | "versus"
  | "vote"
  // Beat Party: invite-only 3-to-9-player tournament (#/party?room=ID).
  | "party"
  // Listen-only playback for short share links (#/listen?b=ID).
  | "listen"
  // Freeform about / feedback page (#/about) — Home's fourth secondary card.
  | "about"
  // Dev-only full multiplayer-kit free-build (#/soundlab); ignored in prod hashes.
  | "soundlab"
  // Dev-only daily-beat sampler (#/dailylab): audition N upcoming dailies exactly
  // as generated; ignored in prod hashes.
  | "dailylab"
  // Dev-only Personal Challenge sampler (#/personallab): audition N upcoming
  // personals for this device token; ignored in prod hashes.
  | "personallab"
  // Dev-only composer (#/revlab) for the result-reveal audio (bed loop + win/loss
  // stings); ignored in prod hashes.
  | "revlab";

/**
 * A synthesis voice: schedules a single hit on the Web Audio graph at `time`,
 * routed into `out`. Melodic voices may receive `freq` (the note to play, in Hz)
 * supplied per-step by the melody resolver; percussion voices ignore it and
 * melodic voices fall back to a sensible default pitch when it is absent (e.g.
 * palette preview, which has no genre context).
 *
 * `durSec` is the intended sounding length in seconds. It is only supplied for
 * multi-cell "span" sounds (see SOUND_SPAN in game/generator.ts) — the Sequencer
 * passes `secondsPerStep × span` so a Roll/Riser fills exactly the cells it
 * occupies at the current tempo. Fixed-length voices ignore it and use their own
 * envelope. Implemented in audio/voices.ts.
 */
export type Voice = (
  ctx: BaseAudioContext,
  time: number,
  out: AudioNode,
  freq?: number,
  durSec?: number
) => void;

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
  /**
   * Optional hand-authored target for the early guided/teaching levels. When set,
   * useGame uses it verbatim instead of generating from the seed — this keeps the
   * tutorial's overlap (or absence of one) and the 100%-match gate deterministic.
   * Procedural levels leave this undefined and generate as usual.
   */
  target?: Pattern;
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
