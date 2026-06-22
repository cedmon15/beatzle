// Practice campaign progress in localStorage. App/useGame read this when entering
// Practice so returning players resume at their last level instead of level 1.

const STORAGE_KEY = "groovle-practice-progress";

export type PracticeProgress = {
  /** Frontier level — where Continue / Next lands after clearing content. */
  level: number;
  /** True once the player has tapped Start (skips intro on return). */
  hasBegun: boolean;
  /**
   * The exact levels the player has cleared (sorted, deduped). Each level is
   * tracked individually — clearing level 80 marks only 80, not 1..80 — so the
   * level picker shows a ✓ on the levels actually completed.
   */
  completedLevels: number[];
};

const DEFAULT: PracticeProgress = { level: 1, hasBegun: false, completedLevels: [] };

/** A new sorted, deduped array with `level` added to the cleared set. */
export function markLevelCompleted(completed: number[], level: number): number[] {
  return sanitizeLevels([...completed, level]);
}

/** Coerce to a sorted, deduped array of positive integers. */
function sanitizeLevels(levels: unknown): number[] {
  if (!Array.isArray(levels)) return [];
  const seen = new Set<number>();
  for (const raw of levels) {
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) {
      seen.add(Math.floor(raw));
    }
  }
  return [...seen].sort((a, b) => a - b);
}

/** Contiguous [1..through] — used to migrate the legacy "completedThrough" scalar. */
function rangeThrough(through: number): number[] {
  return Array.from({ length: Math.max(0, Math.floor(through)) }, (_, i) => i + 1);
}

/** Migrate older saves that predate completedLevels. */
function normalizeProgress(
  parsed: Partial<PracticeProgress> & { completedThrough?: unknown }
): PracticeProgress {
  const safeLevel =
    typeof parsed.level === "number" && Number.isFinite(parsed.level) && parsed.level >= 1
      ? Math.floor(parsed.level)
      : 1;
  const hasBegun = !!parsed.hasBegun;

  let completedLevels: number[];
  if (Array.isArray(parsed.completedLevels)) {
    completedLevels = sanitizeLevels(parsed.completedLevels);
  } else if (
    typeof parsed.completedThrough === "number" &&
    Number.isFinite(parsed.completedThrough)
  ) {
    // Legacy scalar: it meant "everything through N is done" — expand to [1..N].
    completedLevels = rangeThrough(parsed.completedThrough);
  } else if (hasBegun) {
    // Even older saves: infer cleared levels from the saved frontier.
    completedLevels = rangeThrough(safeLevel - 1);
  } else {
    completedLevels = [];
  }

  return { level: safeLevel, hasBegun, completedLevels };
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
