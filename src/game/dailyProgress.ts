// Challenge progress in localStorage. useGame hydrates today's grid, tries, best
// score, and peek budget on mount so returning players resume free play.
//
// Two puzzles share this format and this module, one save slot each: the shared
// date-seeded "daily", and the per-device "personal" bonus puzzle it unlocks. Both
// self-invalidate at local midnight, so the slots never need explicit clearing.

import type { Pattern, Score, SoundId } from "../types";
import { ALL_SOUND_IDS } from "./sounds";

/** Which puzzle a save slot belongs to. */
export type ChallengeSlot = "daily" | "personal";

const STORAGE_KEYS: Record<ChallengeSlot, string> = {
  daily: "groovle-daily-progress",
  personal: "groovle-personal-progress",
};

/** Calendar key matching dailySeed in rng.ts — one save slot per puzzle day. */
export function dailyDateKey(date = new Date()): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

export type ChallengeProgress = {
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
  parsed: Partial<ChallengeProgress> & {
    playerRows?: unknown;
    bestPlayerRows?: unknown;
  },
  sounds: SoundId[],
  steps: number
): ChallengeProgress | null {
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

export type ChallengeProgressSave = {
  player: Pattern;
  attemptsUsed: number;
  finalResultShown: boolean;
  bestPlayer: Pattern | null;
  bestScore: Pick<Score, "accuracy" | "correct" | "missed" | "extra"> | null;
  peekedSounds: Iterable<SoundId>;
  sounds: SoundId[];
  steps: number;
};

/** Read today's save for one slot; null if missing, corrupt, or from another day. */
export function loadChallengeProgress(
  slot: ChallengeSlot,
  sounds: SoundId[],
  steps: number
): ChallengeProgress | null {
  const parsed = readSlot(slot);
  if (!parsed) return null;
  return normalizeProgress(parsed as Partial<ChallengeProgress>, sounds, steps);
}

/** Persist one slot's progress; no-ops if storage is unavailable. */
export function saveChallengeProgress(
  slot: ChallengeSlot,
  data: ChallengeProgressSave
): void {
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
    localStorage.setItem(STORAGE_KEYS[slot], JSON.stringify(payload));
  } catch {
    // Progress simply won't stick for this session — game still plays normally.
  }
}

/** Raw parse of a slot, no kit needed — backs the two flag readers below. */
function readSlot(slot: ChallengeSlot): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS[slot]);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Has today's daily produced its final result? This is the Personal Challenge's
 * unlock gate, and it's exact: useGame only opens the daily result modal once
 * tries are exhausted or an early perfect lands, and both set finalResultShown.
 * Deliberately kit-free so callers (App's route guard) can ask without building
 * today's config first.
 */
export function dailyComplete(date = new Date()): boolean {
  const parsed = readSlot("daily");
  return (
    !!parsed &&
    parsed.dateKey === dailyDateKey(date) &&
    parsed.finalResultShown === true
  );
}

/**
 * Has this slot been opened today? A record is written on mount, so for the
 * personal slot this answers "have they visited the Personal Challenge" — which
 * is what stops the header switch pulsing after the first visit.
 */
export function challengeStarted(
  slot: ChallengeSlot,
  date = new Date()
): boolean {
  const parsed = readSlot(slot);
  return !!parsed && parsed.dateKey === dailyDateKey(date);
}

/** Storage key for a slot — useGame listens for cross-tab updates on it. */
export function challengeProgressKey(slot: ChallengeSlot): string {
  return STORAGE_KEYS[slot];
}
