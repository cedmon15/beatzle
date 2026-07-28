import type { Genre, LevelConfig, Pattern, SoundId } from "../types.js";
// soundIds (not sounds) — encode/decode must stay DOM-free so api/share can
// validate listen payloads without pulling Web Audio voices.
import { ALL_SOUND_IDS } from "./soundIds.js";

// Shareable result. The share artifact is an actual audio clip of the player's
// beat (rendered offline — see audio/renderBeat.ts), handed to the native share
// sheet as a file. Caption + site link ride in the share text; we avoid
// ShareData.url so chat apps don't attach the Beatzle OG preview tile.

export const GENRE_LABEL: Record<Genre, string> = {
  boombap: "Boom Bap",
  trap: "Trap",
  disco: "Disco",
  house: "House",
  techno: "Techno",
  dnb: "Drum & Bass",
  drill: "Drill",
};

/** Canonical site origin — appended to native-share caption text (and used for
 * feedback remix links). Kept out of ShareData.url to skip the OG preview tile. */
export const SHARE_URL = "https://playbeatzle.com/";

export interface CaptionParams {
  level: number;
  config: LevelConfig;
  /** F1 match score (0–100) shown as the brag line in the share message. */
  accuracy: number;
  /** Challenge puzzles (daily and personal) have no level, so they omit the tag. */
  challenge?: "daily" | "personal";
}

/**
 * Short caption shared next to the audio clip in the native share sheet. The
 * personal challenge reads the same as the daily on purpose: the artifact is a
 * clip of the player's own beat either way, and naming a puzzle the recipient
 * can't open (it's seeded to the sender's device) would only confuse them.
 */
export function buildAudioCaption({
  level,
  config,
  accuracy,
  challenge,
}: CaptionParams): string {
  const genre = GENRE_LABEL[config.genre];
  const header = challenge
    ? `🥁 Check out my beat on Beatzle · ${genre} · ${config.bpm} BPM`
    : `🥁 Check out my beat on Beatzle · Level ${level} · ${genre} · ${config.bpm} BPM`;
  return `${header}\n${accuracy}% match`;
}

/** Caption for a sandbox/remix beat shared from the free-build screen. */
export function buildRemixCaption(genre: Genre, bpm: number): string {
  return `🥁 Check out my beat on Beatzle · ${GENRE_LABEL[genre]} · ${bpm} BPM`;
}

// ---------- Sandbox remix links (no server) ----------
// A sandbox creation is encoded into a compact string that rides in the URL
// hash (#remix=...). This is the lightweight "publish" path: a link is fully
// self-contained, so others can open it and play/remix the beat with no DB.

const GENRES: Genre[] = [
  "boombap",
  "trap",
  "disco",
  "house",
  "techno",
  "dnb",
  "drill",
];

export interface RemixState {
  genre: Genre;
  steps: number;
  bpm: number;
  pattern: Pattern;
}

/** Encode a sandbox beat to a base64 string. Only non-empty lanes are stored. */
export function encodeRemix(state: RemixState): string {
  const rows = ALL_SOUND_IDS.filter((id) => state.pattern[id]?.some(Boolean))
    .map(
      (id) =>
        `${id}:${(state.pattern[id] ?? []).map((b) => (b ? 1 : 0)).join("")}`
    )
    .join(",");
  return btoa(`${state.genre}|${state.steps}|${state.bpm}|${rows}`);
}

/** Decode a remix string back into sandbox state, or null if it's malformed. */
export function decodeRemix(code: string): RemixState | null {
  try {
    const [genre, stepsStr, bpmStr, rowsStr = ""] = atob(code).split("|");
    const steps = parseInt(stepsStr, 10);
    const bpm = parseInt(bpmStr, 10);
    if (!GENRES.includes(genre as Genre)) return null;
    if (!Number.isFinite(steps) || steps < 1 || steps > 64) return null;
    if (!Number.isFinite(bpm) || bpm < 40 || bpm > 240) return null;
    const pattern: Pattern = {};
    if (rowsStr) {
      for (const seg of rowsStr.split(",")) {
        const [id, bits] = seg.split(":");
        if (!ALL_SOUND_IDS.includes(id as SoundId) || !bits) continue;
        pattern[id as SoundId] = bits.split("").map((c) => c === "1");
      }
    }
    return { genre: genre as Genre, steps, bpm, pattern };
  } catch {
    return null;
  }
}
