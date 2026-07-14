import type { SoundId } from "../types.js";

// The canonical sound-id order, extracted from sounds.ts so pure game logic
// (and the Vercel functions that import it) never drags in the Web Audio
// voices. This order is baked into remix links, versus payloads, and every
// kit's display order — do not reorder. sounds.ts re-exports this list and its
// SOUNDS record is keyed by SoundId, so the two cannot drift apart.
export const ALL_SOUND_IDS: SoundId[] = [
  "bass",
  "snare",
  "hat",
  "clap",
  "tom",
  "openHat",
  "rim",
  "shaker",
  "crash",
  "pluck",
  "chord",
  "lead",
  "ride",
  "clave",
  "sub",
  "conga",
  // Versus-expansion voices, appended (never reorder — remix links and versus
  // payloads encode lanes by this order). These are only ever reachable through
  // versus (random kits + draft pool), so they must NOT be added to
  // GENRE_PROFILE or SINGLE_PLAYER_SOUND_IDS.
  "punch",
  "thud",
  "snap",
  "brush",
  "smack",
  "roll",
  "maraca",
  "tamb",
  "riser",
  "cabasa",
  "cowbell",
  "bongo",
  "tabla",
  "block",
  "clank",
  "china",
  "gong",
  "bell",
  "reese",
  "keys",
  "organ",
  "chime",
  "zap",
  // Versus multi-cell phrase FX — append only (never reorder earlier ids).
  "downer",
  "revHat",
  "impact",
  "whoosh",
  "subDrop",
  "hatFill",
  "noiseWash",
  "tomRun",
];

// The single-player catalog: the original 16 voices, in their original order.
// Sandbox's free-build palette (and its Generate/Fill/Variation tools) read this
// instead of ALL_SOUND_IDS so the versus-expansion voices stay out of
// single-player. Daily/practice/levels never reference this — they draw from
// GENRE_PROFILE in levels.ts — so they are unaffected either way.
export const SINGLE_PLAYER_SOUND_IDS: SoundId[] = [
  "bass",
  "snare",
  "hat",
  "clap",
  "tom",
  "openHat",
  "rim",
  "shaker",
  "crash",
  "pluck",
  "chord",
  "lead",
  "ride",
  "clave",
  "sub",
  "conga",
];
