import { TOTAL_CURATED } from "./levels";

// Practice levels are open to everyone — any user can jump to any level. The
// picker still needs a finite ceiling to render (procedural levels are endless),
// so cap the list at a generous number well past the curated set.
export const MAX_PRACTICE_LEVEL = Math.max(TOTAL_CURATED, 99);

/** Top selectable practice level (never below the player's own progress). */
export function practiceUnlockedMax(completedLevels: number[]): number {
  const maxCompleted = completedLevels.length ? Math.max(...completedLevels) : 0;
  return Math.max(MAX_PRACTICE_LEVEL, maxCompleted + 1);
}

/** Every level from 1 up to the cap is selectable — no gating. */
export function isPracticeLevelUnlocked(
  level: number,
  completedLevels: number[]
): boolean {
  return level >= 1 && level <= practiceUnlockedMax(completedLevels);
}
