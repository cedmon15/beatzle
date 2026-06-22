// Daily puzzle progress in localStorage. useGame hydrates today's grid, tries,
// best score, and peek budget on mount so returning players resume free play.

import type { Pattern, Score, SoundId } from "../types";
import { ALL_SOUND_IDS } from "./sounds";

const STORAGE_KEY = "groovle-daily-progress";

/** Calendar key matching dailySeed in rng.ts — one save slot per puzzle day. */
export function dailyDateKey(date = new Date()): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export type DailyProgress = {
  dateKey: string;
  player: Pattern;
  attemptsUsed: number;
  /** True once the full result modal has fired — further submits are pill-only. */
  finalResultShown: boolean;
  bestPlayer: Pattern | null;
  bestAccuracy: number;
  bestCorrect: number;
  bestMissed: number;
  bestExtra: number;
  peekedSounds: SoundId[];
};

/** Compact row encoding — same bit-string format as encodeRemix rows. */
function encodePatternRows(pattern: Pattern, sounds: SoundId[], steps: number): string {
  return sounds
    .filter((id) => pattern[id]?.some(Boolean))
    .map((id) => {
      const row = (pattern[id] ?? []).slice(0, steps);
      while (row.length < steps) row.push(false);
      return `${id}:${row.map((b) => (b ? 1 : 0)).join("")}`;
    })
    .join(",");
}

function decodePatternRows(
  rowsStr: string,
  sounds: SoundId[],
  steps: number
): Pattern {
  const pattern: Pattern = {};
  for (const id of sounds) {
    pattern[id] = new Array(steps).fill(false);
  }
  if (!rowsStr) return pattern;
  for (const seg of rowsStr.split(",")) {
    const colon = seg.indexOf(":");
    if (colon < 0) continue;
    const id = seg.slice(0, colon);
    const bits = seg.slice(colon + 1);
    if (!ALL_SOUND_IDS.includes(id as SoundId) || !bits) continue;
    if (!sounds.includes(id as SoundId)) continue;
    const row = bits.split("").map((c) => c === "1");
    while (row.length < steps) row.push(false);
    pattern[id as SoundId] = row.slice(0, steps);
  }
  return pattern;
}

function sanitizeSounds(raw: unknown): SoundId[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (id): id is SoundId =>
      typeof id === "string" && ALL_SOUND_IDS.includes(id as SoundId)
  );
}

function normalizeProgress(
  parsed: Partial<DailyProgress> & { playerRows?: unknown; bestPlayerRows?: unknown },
  sounds: SoundId[],
  steps: number
): DailyProgress | null {
  const dateKey =
    typeof parsed.dateKey === "string" && parsed.dateKey.length > 0
      ? parsed.dateKey
      : null;
  if (!dateKey || dateKey !== dailyDateKey()) return null;

  const attemptsUsed =
    typeof parsed.attemptsUsed === "number" &&
    Number.isFinite(parsed.attemptsUsed) &&
    parsed.attemptsUsed >= 0
      ? Math.floor(parsed.attemptsUsed)
      : 0;

  const player =
    typeof parsed.playerRows === "string"
      ? decodePatternRows(parsed.playerRows, sounds, steps)
      : decodePatternRows("", sounds, steps);

  const hasBest =
    typeof parsed.bestPlayerRows === "string" &&
    parsed.bestPlayerRows.length > 0 &&
    typeof parsed.bestAccuracy === "number";

  return {
    dateKey,
    player,
    attemptsUsed,
    finalResultShown: !!parsed.finalResultShown,
    bestPlayer: hasBest
      ? decodePatternRows(parsed.bestPlayerRows as string, sounds, steps)
      : null,
    bestAccuracy: hasBest ? Math.floor(parsed.bestAccuracy!) : 0,
    bestCorrect:
      typeof parsed.bestCorrect === "number" && Number.isFinite(parsed.bestCorrect)
        ? Math.floor(parsed.bestCorrect)
        : 0,
    bestMissed:
      typeof parsed.bestMissed === "number" && Number.isFinite(parsed.bestMissed)
        ? Math.floor(parsed.bestMissed)
        : 0,
    bestExtra:
      typeof parsed.bestExtra === "number" && Number.isFinite(parsed.bestExtra)
        ? Math.floor(parsed.bestExtra)
        : 0,
    peekedSounds: sanitizeSounds(parsed.peekedSounds),
  };
}

export type DailyProgressSave = {
  player: Pattern;
  attemptsUsed: number;
  finalResultShown: boolean;
  bestPlayer: Pattern | null;
  bestScore: Pick<Score, "accuracy" | "correct" | "missed" | "extra"> | null;
  peekedSounds: Iterable<SoundId>;
  sounds: SoundId[];
  steps: number;
};

/** Read today's daily save; null if missing, corrupt, or from another day. */
export function loadDailyProgress(
  sounds: SoundId[],
  steps: number
): DailyProgress | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    return normalizeProgress(parsed as Partial<DailyProgress>, sounds, steps);
  } catch {
    return null;
  }
}

/** Persist daily progress; no-ops if storage is unavailable. */
export function saveDailyProgress(data: DailyProgressSave): void {
  try {
    const payload = {
      dateKey: dailyDateKey(),
      playerRows: encodePatternRows(data.player, data.sounds, data.steps),
      attemptsUsed: data.attemptsUsed,
      finalResultShown: data.finalResultShown,
      bestPlayerRows: data.bestScore
        ? encodePatternRows(data.bestPlayer ?? {}, data.sounds, data.steps)
        : "",
      bestAccuracy: data.bestScore?.accuracy ?? 0,
      bestCorrect: data.bestScore?.correct ?? 0,
      bestMissed: data.bestScore?.missed ?? 0,
      bestExtra: data.bestScore?.extra ?? 0,
      peekedSounds: [...data.peekedSounds],
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Progress simply won't stick for this session — game still plays normally.
  }
}

/** Storage key — useGame may listen for cross-tab updates on this key. */
export const DAILY_PROGRESS_STORAGE_KEY = STORAGE_KEY;
