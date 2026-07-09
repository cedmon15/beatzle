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
];
