import type { Sound, SoundId } from "../types";
import { VOICES } from "../audio/voices";
import { ALL_SOUND_IDS } from "./soundIds";

// The sound catalog: the single source of truth mapping each drum voice to its
// non-technical visual identity (shape + color). The UI reads `shape`/`colorVar`
// to render grid cells and palette chips; audio reads `voice`. Colors map to CSS
// custom properties defined in styles/tokens.css.

export const SOUNDS: Record<SoundId, Sound> = {
  bass: {
    id: "bass",
    label: "Boom",
    shape: "circle",
    colorVar: "--c-bass",
    voice: VOICES.bass,
  },
  snare: {
    id: "snare",
    label: "Crack",
    shape: "square",
    colorVar: "--c-snare",
    voice: VOICES.snare,
  },
  hat: {
    id: "hat",
    label: "Tick",
    shape: "triangle",
    colorVar: "--c-hat",
    voice: VOICES.hat,
  },
  clap: {
    id: "clap",
    label: "Clap",
    shape: "diamond",
    colorVar: "--c-clap",
    voice: VOICES.clap,
  },
  tom: {
    id: "tom",
    label: "Thump",
    shape: "hexagon",
    colorVar: "--c-tom",
    voice: VOICES.tom,
  },
  openHat: {
    id: "openHat",
    label: "Shimmer",
    shape: "star",
    colorVar: "--c-openhat",
    voice: VOICES.openHat,
  },
  rim: {
    id: "rim",
    label: "Knock",
    shape: "cross",
    colorVar: "--c-rim",
    voice: VOICES.rim,
  },
  shaker: {
    id: "shaker",
    label: "Shake",
    shape: "chevron",
    colorVar: "--c-shaker",
    voice: VOICES.shaker,
  },
  crash: {
    id: "crash",
    label: "Wash",
    shape: "burst",
    colorVar: "--c-crash",
    voice: VOICES.crash,
  },
  pluck: {
    id: "pluck",
    label: "Bass",
    shape: "heart",
    colorVar: "--c-pluck",
    voice: VOICES.pluck,
  },
  chord: {
    id: "chord",
    label: "Glow",
    shape: "flower",
    colorVar: "--c-chord",
    voice: VOICES.chord,
  },
  lead: {
    id: "lead",
    label: "Lead",
    shape: "bolt",
    colorVar: "--c-lead",
    voice: VOICES.lead,
  },
  ride: {
    id: "ride",
    label: "Ring",
    shape: "ring",
    colorVar: "--c-ride",
    voice: VOICES.ride,
  },
  clave: {
    id: "clave",
    label: "Clave",
    shape: "bar",
    colorVar: "--c-clave",
    voice: VOICES.clave,
  },
  sub: {
    id: "sub",
    label: "Sub",
    shape: "octagon",
    colorVar: "--c-sub",
    voice: VOICES.sub,
  },
  conga: {
    id: "conga",
    label: "Conga",
    shape: "semicircle",
    colorVar: "--c-conga",
    voice: VOICES.conga,
  },
};

// Canonical id order lives in soundIds.ts (pure, importable server-side).
export { ALL_SOUND_IDS };
