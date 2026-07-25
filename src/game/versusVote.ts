import type { Pattern, SoundId } from "../types.js";
import {
  compareQuality,
  qualityScore,
  type QualityBreakdown,
} from "./quality.js";

/**
 * Crowd-vote winner for a 1v1 room. Majority wins; a tie (including 0–0)
 * calls the quality auto-judge, then earliest submit — same philosophy as
 * party `settleHeat` / `roboBest`. Feature: versus crowd-vote tie-break.
 */
export function decideCrowdVoteWinner(
  tallies: { a: number; b: number },
  aIdx: 0 | 1,
  graded: [QualityBreakdown, QualityBreakdown],
  submittedAt: [number | undefined, number | undefined]
): { winner: 0 | 1 | -1; resolvedBy: "vote" | "robo" } {
  if (tallies.a > tallies.b) return { winner: aIdx, resolvedBy: "vote" };
  if (tallies.b > tallies.a) {
    return { winner: (1 - aIdx) as 0 | 1, resolvedBy: "vote" };
  }
  const cmp = compareQuality(graded[0], graded[1]);
  let winner: 0 | 1 | -1;
  if (cmp !== 0) {
    winner = cmp < 0 ? 0 : 1;
  } else {
    const sa = submittedAt[0] ?? Infinity;
    const sb = submittedAt[1] ?? Infinity;
    winner = sa < sb ? 0 : sb < sa ? 1 : -1;
  }
  return { winner, resolvedBy: "robo" };
}

/** Grade one seat the same way algo-judge rooms do at submit. */
export function gradeVersusBeat(
  pattern: Pattern,
  kit: SoundId[],
  steps: number,
  bpm: number
): QualityBreakdown {
  return qualityScore(pattern, kit, steps, bpm);
}
