import type { CellResult, Genre, Pattern, Score, SoundId } from "../types";
import { ALL_SOUND_IDS } from "./sounds";

// Wordle-style shareable result. Turns the per-cell scoring into an emoji grid
// players can paste into social posts/chats. Reproducible because the target is
// seeded per level (see levels.ts), so others can play "the same" beat.

const EMOJI: Record<CellResult, string> = {
  correct: "🟩", // placed a hit in the right spot
  missed: "🟨", // a hit you didn't place
  extra: "🟥", // a hit in the wrong spot
  emptyMatch: "⬛", // correctly left empty
};

/**
 * Build the share string.
 * @param steps used to wrap the flat perCell array (sounds x steps, row-major)
 *              back into rows that match the on-screen grid.
 */
export function buildShareText(
  level: number,
  score: Score,
  steps: number,
  daily = false
): string {
  const rows: string[] = [];
  for (let i = 0; i < score.perCell.length; i += steps) {
    rows.push(
      score.perCell
        .slice(i, i + steps)
        .map((c) => EMOJI[c])
        .join("")
    );
  }
  // Daily shares are dated (not levelled) so the header reads like a Wordle post
  // and everyone who shares "today" is comparing the same beat.
  const header = daily
    ? `BeatMatch Daily · ${new Date().toLocaleDateString()} · ${score.accuracy}% match`
    : `BeatMatch · Level ${level} · ${score.accuracy}% match`;
  return `${header}\n${rows.join("\n")}\nPlay: beatmatch.game`;
}

/** Just the emoji grid (no header), for in-modal preview. */
export function buildShareGrid(score: Score, steps: number): string {
  const rows: string[] = [];
  for (let i = 0; i < score.perCell.length; i += steps) {
    rows.push(
      score.perCell
        .slice(i, i + steps)
        .map((c) => EMOJI[c])
        .join("")
    );
  }
  return rows.join("\n");
}

// ---------- Sandbox remix links (no server) ----------
// A sandbox creation is encoded into a compact string that rides in the URL
// hash (#remix=...). This is the lightweight "publish" path: a link is fully
// self-contained, so others can open it and play/remix the beat with no DB.

const GENRES: Genre[] = [
  "boombap",
  "trap",
  "disco",
  "synthwave",
  "house",
  "techno",
  "dnb",
  "reggaeton",
  "lofi",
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
