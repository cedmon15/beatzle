// Practice campaign progress in localStorage. App/useGame read this when entering
// Practice so returning players resume at their last level instead of level 1.

const STORAGE_KEY = "groovle-practice-progress";

export type PracticeProgress = {
  /** Frontier level — where Continue / Next lands after clearing content. */
  level: number;
  /** True once the player has tapped Start (skips intro on return). */
  hasBegun: boolean;
  /** Highest level cleared via Next (0 = none). Drives level-select highlights. */
  completedThrough: number;
};

const DEFAULT: PracticeProgress = { level: 1, hasBegun: false, completedThrough: 0 };

/** Migrate older saves that predate completedThrough. */
function normalizeProgress(parsed: Partial<PracticeProgress>): PracticeProgress {
  const safeLevel =
    typeof parsed.level === "number" && Number.isFinite(parsed.level) && parsed.level >= 1
      ? Math.floor(parsed.level)
      : 1;
  const hasBegun = !!parsed.hasBegun;
  let completedThrough = 0;
  if (typeof parsed.completedThrough === "number" && Number.isFinite(parsed.completedThrough)) {
    completedThrough = Math.max(0, Math.floor(parsed.completedThrough));
  } else if (hasBegun) {
    // Legacy saves: infer cleared levels from the saved frontier.
    completedThrough = Math.max(0, safeLevel - 1);
  }
  completedThrough = Math.min(completedThrough, safeLevel - 1);
  return { level: safeLevel, hasBegun, completedThrough };
}

/** Read saved practice progress; falls back to level 1 on missing or bad data. */
export function loadPracticeProgress(): PracticeProgress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT;
    return normalizeProgress(parsed as Partial<PracticeProgress>);
  } catch {
    return DEFAULT;
  }
}

/** Persist practice progress; no-ops if storage is unavailable (private mode, quota). */
export function savePracticeProgress(progress: PracticeProgress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeProgress(progress)));
  } catch {
    // Progress simply won't stick for this session — game still plays normally.
  }
}

/** Storage key — LevelSelect listens for cross-tab updates on this key. */
export const PRACTICE_PROGRESS_STORAGE_KEY = STORAGE_KEY;
