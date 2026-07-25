import type { Pattern, SoundId } from "../types";
import { VERSUS_STEPS } from "./versusTypes";

// Persisted settings that score the result reveal (Beat Battle & Beat Party):
//   - "bed"  — a looping beat (composed on the 32-step grid) under the drumroll
//              churn + grading animation.
//   - "win" / "loss" — external sound-effect files that hit on the crown. These
//              are NOT synthesized from the kit; they're real SFX bundled under
//              public/reveal/ (see ATTRIBUTION.md), chosen in the dev RevealLab.
// The reveal ships working off the authored default bed + the default stings;
// the lab (#/revlab) overrides them into localStorage. localStorage is guarded
// so this stays safe to import anywhere on the client.

export type RevealSlot = "bed" | "win" | "loss";
export type StingKind = "win" | "loss";

/** A composed reveal loop. Steps are always VERSUS_STEPS (32). */
export interface RevealBeat {
  bpm: number;
  pattern: Pattern;
}

/** One bundled external sting the crown can play. `src` is served from /public. */
export interface StingFile {
  id: string;
  label: string;
  src: string;
  /** Short attribution line shown in the lab (full terms in ATTRIBUTION.md). */
  credit: string;
}

// ---- localStorage keys (keep the app's original `groovle-` namespace) --------
const BED_KEY = "groovle-reveal-bed";
const STING_KEY: Record<StingKind, string> = {
  win: "groovle-reveal-sting-win",
  loss: "groovle-reveal-sting-loss",
};

// ---- Bundled external stings (Gravity Sound, CC BY 4.0) ----------------------
export const STING_LIBRARY: Record<StingKind, StingFile[]> = {
  win: [
    {
      id: "fanfare",
      label: "Brass fanfare",
      src: "/reveal/win-fanfare.mp3",
      credit: "Brass fanfare — Pixabay (u_ss015dykrt)",
    },
    {
      id: "completion",
      label: "Completion",
      src: "/reveal/win-completion.mp3",
      credit: "“Completion” — Gravity Sound, CC BY 4.0",
    },
  ],
  loss: [
    {
      id: "trumpet",
      label: "Failure trumpet",
      src: "/reveal/loss-trumpet.mp3",
      credit: "Failure trumpet — Pixabay (universfield)",
    },
    {
      id: "damaged",
      label: "Damaged Retro",
      src: "/reveal/loss-damaged.mp3",
      credit: "“Damaged Retro” — Gravity Sound, CC BY 4.0",
    },
    {
      id: "smack",
      label: "Smack",
      src: "/reveal/loss-smack.mp3",
      credit: "“Smack” — Gravity Sound, CC BY 4.0",
    },
  ],
};

const DEFAULT_STING_ID: Record<StingKind, string> = {
  win: "fanfare",
  loss: "trumpet",
};

/** Build a 32-step pattern from a `{ soundId: [onset steps] }` spec. */
function pat(spec: Partial<Record<SoundId, number[]>>): Pattern {
  const p: Pattern = {};
  for (const [id, steps] of Object.entries(spec)) {
    const row = new Array(VERSUS_STEPS).fill(false);
    for (const s of steps ?? []) {
      if (s >= 0 && s < VERSUS_STEPS) row[s] = true;
    }
    p[id as SoundId] = row;
  }
  return p;
}

/** Default bed — the beat composed in the Reveal lab (transcribed verbatim). */
export const DEFAULT_BED: RevealBeat = {
  bpm: 104,
  pattern: pat({
    bass: [0, 4, 8, 10, 11, 16, 18, 20, 22, 24, 26, 27, 29, 30, 31],
    thud: [0, 4, 8, 10, 16, 20, 24, 26, 27, 29, 30, 31],
    shaker: [2, 6, 13, 14, 15, 18, 22, 29, 30, 31],
    cabasa: [13, 15, 29, 31],
  }),
};

/** True when a row exists with at least one onset (Sequencer is silent otherwise). */
export function hasHits(pattern: Pattern): boolean {
  return Object.values(pattern).some((row) => row?.some(Boolean));
}

function isBoolRow(v: unknown): v is boolean[] {
  return Array.isArray(v) && v.every((x) => typeof x === "boolean");
}

/** Validate a parsed blob into a RevealBeat, or null if the shape is off. */
function coerceBeat(raw: unknown): RevealBeat | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as { bpm?: unknown; pattern?: unknown };
  if (typeof obj.bpm !== "number" || !Number.isFinite(obj.bpm)) return null;
  if (!obj.pattern || typeof obj.pattern !== "object") return null;
  const pattern: Pattern = {};
  for (const [id, row] of Object.entries(obj.pattern as Record<string, unknown>)) {
    if (isBoolRow(row) && row.length === VERSUS_STEPS) pattern[id as SoundId] = row;
  }
  return { bpm: obj.bpm, pattern };
}

// ---- Bed (composed beat) -----------------------------------------------------
/** Read the bed from localStorage, falling back to the authored default. */
export function loadBed(): RevealBeat {
  try {
    const raw = window.localStorage.getItem(BED_KEY);
    if (!raw) return DEFAULT_BED;
    return coerceBeat(JSON.parse(raw)) ?? DEFAULT_BED;
  } catch {
    return DEFAULT_BED;
  }
}

/** Persist the bed. Empty lanes are dropped to keep the blob small. */
export function saveBed(beat: RevealBeat): void {
  try {
    const pattern: Pattern = {};
    for (const [id, row] of Object.entries(beat.pattern)) {
      if (row?.some(Boolean)) pattern[id as SoundId] = row;
    }
    window.localStorage.setItem(BED_KEY, JSON.stringify({ bpm: beat.bpm, pattern }));
  } catch {
    /* private mode / quota — the default keeps playing */
  }
}

/** Clear the bed override so it reverts to the authored default. */
export function resetBed(): void {
  try {
    window.localStorage.removeItem(BED_KEY);
  } catch {
    /* ignore */
  }
}

// ---- Win / loss stings (external files) --------------------------------------
/** The chosen sting id for a kind (localStorage, else the default). */
export function loadStingId(kind: StingKind): string {
  try {
    return window.localStorage.getItem(STING_KEY[kind]) ?? DEFAULT_STING_ID[kind];
  } catch {
    return DEFAULT_STING_ID[kind];
  }
}

export function saveStingId(kind: StingKind, id: string): void {
  try {
    window.localStorage.setItem(STING_KEY[kind], id);
  } catch {
    /* ignore */
  }
}

export function resetStingId(kind: StingKind): void {
  try {
    window.localStorage.removeItem(STING_KEY[kind]);
  } catch {
    /* ignore */
  }
}

/** Resolve the StingFile a kind should play right now (chosen, else first). */
export function resolveSting(kind: StingKind): StingFile {
  const lib = STING_LIBRARY[kind];
  const id = loadStingId(kind);
  return lib.find((f) => f.id === id) ?? lib[0]!;
}
