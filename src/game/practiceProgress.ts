// Practice campaign progress in localStorage. App/useGame read this when entering
// Practice so returning players resume at their last level instead of level 1.

const STORAGE_KEY = "groovle-practice-progress";

export type PracticeProgress = {
  /** 1-based level the player should continue on. */
  level: number;
  /** True once the player has tapped Start (skips intro on return). */
  hasBegun: boolean;
};

const DEFAULT: PracticeProgress = { level: 1, hasBegun: false };

/** Read saved practice progress; falls back to level 1 on missing or bad data. */
export function loadPracticeProgress(): PracticeProgress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT;
    const { level, hasBegun } = parsed as Partial<PracticeProgress>;
    const safeLevel =
      typeof level === "number" && Number.isFinite(level) && level >= 1
        ? Math.floor(level)
        : 1;
    return { level: safeLevel, hasBegun: !!hasBegun };
  } catch {
    return DEFAULT;
  }
}

/** Persist practice progress; no-ops if storage is unavailable (private mode, quota). */
export function savePracticeProgress(progress: PracticeProgress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Progress simply won't stick for this session — game still plays normally.
  }
}
