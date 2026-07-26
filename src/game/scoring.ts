// NodeNext (api/tsconfig.json) requires the extension even on a type-only import
// — Telephone scores its chain server-side, so this module is api-reachable.
import type { CellResult, Pattern, Score, SoundId } from "../types.js";

// Accuracy scoring. Compares the player's grid against the target using an
// F1-style measure over *hit* cells rather than raw cell equality. Drum grids
// are sparse (mostly empty), so plain cell-match accuracy would award ~90% for
// an empty grid. F1 (harmonic mean of precision and recall) only rewards
// correctly-placed hits, which is the honest "match %" the product plan wants.

export function scorePattern(
  target: Pattern,
  player: Pattern,
  sounds: SoundId[],
  steps: number
): Score {
  let correct = 0;
  let missed = 0;
  let extra = 0;
  const perCell: CellResult[] = [];

  for (const id of sounds) {
    const t = target[id] ?? [];
    const p = player[id] ?? [];
    for (let i = 0; i < steps; i++) {
      const onT = !!t[i];
      const onP = !!p[i];
      if (onT && onP) {
        correct++;
        perCell.push("correct");
      } else if (onT && !onP) {
        missed++;
        perCell.push("missed");
      } else if (!onT && onP) {
        extra++;
        perCell.push("extra");
      } else {
        perCell.push("emptyMatch");
      }
    }
  }

  const precision = correct / (correct + extra || 1);
  const recall = correct / (correct + missed || 1);
  const f1 =
    precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

  // If the target is empty (shouldn't happen, generator guards it) a matching
  // empty grid is a perfect score.
  const targetHasHits = correct + missed > 0;
  const accuracy = targetHasHits
    ? Math.round(f1 * 100)
    : extra === 0
      ? 100
      : 0;

  return { accuracy, correct, missed, extra, perCell };
}

/** Look up a per-cell result by sound lane and step (row-major perCell order). */
export function cellResultAt(
  perCell: CellResult[],
  sounds: SoundId[],
  steps: number,
  sound: SoundId,
  step: number,
): CellResult | undefined {
  const soundIndex = sounds.indexOf(sound);
  if (soundIndex < 0 || step < 0 || step >= steps) return undefined;
  return perCell[soundIndex * steps + step];
}

/** Friendly grade label for a given accuracy, shown on the result screen. */
export function gradeLabel(accuracy: number): string {
  if (accuracy === 100) return "PERFECT";
  if (accuracy >= 90) return "NAILED IT";
  if (accuracy >= 75) return "SOLID";
  if (accuracy >= 50) return "GETTING THERE";
  return "KEEP TRYING";
}
