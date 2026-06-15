import type { CellResult, Score } from "../types";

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
  steps: number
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
  const header = `BeatMatch · Level ${level} · ${score.accuracy}% match`;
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
