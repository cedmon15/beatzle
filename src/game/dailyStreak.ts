// Daily puzzle streak in localStorage. Home reads it for the streak badge;
// useGame records a qualifying result at submit time.
//
// This is deliberately a separate key from groovle-daily-progress: that one is a
// single-day save slot which self-invalidates the moment the date key changes and
// is wholesale-overwritten on every grid edit, so it can never carry history.

import { dailyDateKey } from "./dailyProgress";

const STORAGE_KEY = "groovle-daily-streak";

/**
 * Match percentage that earns the day. Matches gradeLabel's "NAILED IT" tier in
 * scoring.ts so the grade the player sees and the streak they earn agree.
 */
export const DAILY_STREAK_THRESHOLD = 90;

export type DailyStreak = {
  current: number;
  best: number;
  /** dailyDateKey() of the most recent qualifying day; null if never earned. */
  lastDateKey: string | null;
};

const EMPTY: DailyStreak = { current: 0, best: 0, lastDateKey: null };

/**
 * Parse a dailyDateKey back to local midnight. The key is unpadded "YYYY-M-D"
 * (e.g. "2026-7-25"), so it is neither lexically comparable nor safe to hand to
 * `new Date(string)` — round-tripping through dailyDateKey rejects junk like
 * "2026-13-40", which Date would silently roll over into a real day.
 */
function parseDateKey(key: string): Date | null {
  const parts = key.split("-");
  if (parts.length !== 3) return null;
  const [y, m, d] = parts.map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) {
    return null;
  }
  const date = new Date(y, m - 1, d);
  return dailyDateKey(date) === key ? date : null;
}

/** Whole days from one date key to another; null if either key is unusable. */
function dayGap(fromKey: string | null, toKey: string): number | null {
  if (!fromKey) return null;
  const from = parseDateKey(fromKey);
  const to = parseDateKey(toKey);
  if (!from || !to) return null;
  // Both are local midnight, so rounding absorbs the ±1h DST shift.
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

function normalizeStreak(parsed: Partial<DailyStreak>): DailyStreak {
  const int = (raw: unknown): number =>
    typeof raw === "number" && Number.isFinite(raw) && raw > 0
      ? Math.floor(raw)
      : 0;
  const current = int(parsed.current);
  return {
    current,
    // Best can never be below the run it contains, even if storage was edited.
    best: Math.max(int(parsed.best), current),
    lastDateKey:
      typeof parsed.lastDateKey === "string" && parsed.lastDateKey.length > 0
        ? parsed.lastDateKey
        : null,
  };
}

/** Read the raw saved record without applying lapse rules. */
function loadStreak(): DailyStreak {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return EMPTY;
    return normalizeStreak(parsed as Partial<DailyStreak>);
  } catch {
    return EMPTY;
  }
}

function saveStreak(streak: DailyStreak): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(streak));
  } catch {
    // Streak simply won't stick for this session — game still plays normally.
  }
}

/**
 * The streak as of `now`. A missed day does not zero the record on the spot;
 * the run lapses lazily here once the last qualifying day is older than
 * yesterday (Wordle semantics — today counts as "still alive, not yet played").
 * Read-only: merely opening the home screen can never corrupt the record.
 */
export function readDailyStreak(now = new Date()): DailyStreak {
  const saved = loadStreak();
  const gap = dayGap(saved.lastDateKey, dailyDateKey(now));
  const alive = gap === 0 || gap === 1;
  return alive ? saved : { ...saved, current: 0 };
}

/**
 * Record a daily submit. No-ops unless this is the first qualifying result of
 * the calendar day, so repeat submits (and a second tab) can't double-count.
 * Returns the streak as of `now`, lapse rules applied.
 */
export function recordDailyResult(
  accuracy: number,
  now = new Date()
): DailyStreak {
  if (accuracy < DAILY_STREAK_THRESHOLD) return readDailyStreak(now);

  const saved = loadStreak();
  const todayKey = dailyDateKey(now);
  if (saved.lastDateKey === todayKey) return saved; // already earned today

  const gap = dayGap(saved.lastDateKey, todayKey);
  const current = gap === 1 ? saved.current + 1 : 1;
  const next: DailyStreak = {
    current,
    best: Math.max(saved.best, current),
    lastDateKey: todayKey,
  };
  saveStreak(next);
  return next;
}

/** Storage key — exported for cross-tab listeners and QA seeding. */
export const DAILY_STREAK_STORAGE_KEY = STORAGE_KEY;
