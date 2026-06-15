import type { Genre, Pattern, SoundId } from "../types";
import { mulberry32 } from "./rng";

// Procedural beat generator. Produces musically-plausible drum patterns from
// per-genre rules so we never need hand-authored levels or audio assets. Given
// the same seed it always returns the same Pattern (see rng.ts), which is what
// makes the daily puzzle and shareable results fair across players.

type Rng = () => number;

/** Empty step array of the given length. */
function row(steps: number): boolean[] {
  return new Array(steps).fill(false);
}

/** Steps per beat assuming 4 beats per bar (16 steps -> 4, 8 -> 2, 4 -> 1). */
function beatStep(steps: number): number {
  return Math.max(1, Math.round(steps / 4));
}

/** Set a step if it's in range, guarding against odd step counts. */
function set(arr: boolean[], i: number, on = true): void {
  if (i >= 0 && i < arr.length) arr[i] = on;
}

/** Maybe-set a step with probability p. */
function maybe(arr: boolean[], i: number, p: number, rng: Rng): void {
  if (rng() < p) set(arr, i);
}

/**
 * Per-genre placement for one sound. Only called for sounds present in the
 * level's palette, so a level with just "bass" still gets a genre-appropriate
 * kick pattern.
 */
function placeSound(
  id: SoundId,
  genre: Genre,
  steps: number,
  rng: Rng
): boolean[] {
  const arr = row(steps);
  const b = beatStep(steps); // one beat
  const eighth = Math.max(1, Math.round(b / 2));

  switch (genre) {
    case "boombap": {
      if (id === "bass") {
        set(arr, 0);
        maybe(arr, b * 2 + eighth, 0.7, rng); // syncopated kick before beat 3
        maybe(arr, b * 3, 0.3, rng);
      }
      if (id === "snare" || id === "clap") {
        set(arr, b); // beat 2
        set(arr, b * 3); // beat 4
      }
      if (id === "hat") for (let i = 0; i < steps; i += eighth) set(arr, i);
      if (id === "openHat") maybe(arr, b * 3 + eighth, 0.5, rng);
      if (id === "tom") maybe(arr, steps - 1, 0.25, rng);
      break;
    }
    case "trap": {
      if (id === "bass") {
        set(arr, 0);
        maybe(arr, eighth * 3, 0.6, rng);
        maybe(arr, b * 2 + eighth, 0.5, rng);
        maybe(arr, b * 3, 0.4, rng);
      }
      if (id === "snare" || id === "clap") {
        set(arr, b * 2); // half-time snare on beat 3
        maybe(arr, b * 3 + eighth, 0.2, rng);
      }
      if (id === "hat") {
        for (let i = 0; i < steps; i += eighth) set(arr, i);
        // hi-hat rolls: occasionally fill a run with 16ths
        const rollStart = Math.floor(rng() * 4) * b;
        if (steps >= 16 && rng() < 0.7)
          for (let i = rollStart; i < rollStart + b; i++) set(arr, i);
      }
      if (id === "openHat") maybe(arr, b * 3 + eighth, 0.5, rng);
      if (id === "tom") maybe(arr, steps - eighth, 0.3, rng);
      break;
    }
    case "disco": {
      if (id === "bass") for (let i = 0; i < steps; i += b) set(arr, i); // 4-on-floor
      if (id === "snare" || id === "clap") {
        set(arr, b);
        set(arr, b * 3);
      }
      if (id === "openHat") for (let i = eighth; i < steps; i += b) set(arr, i); // offbeats
      if (id === "hat") for (let i = 0; i < steps; i += eighth) set(arr, i);
      if (id === "tom") maybe(arr, b * 3 + eighth, 0.3, rng);
      break;
    }
    case "synthwave": {
      if (id === "bass") {
        set(arr, 0);
        set(arr, b * 2);
        maybe(arr, b * 2 + eighth, 0.4, rng);
      }
      if (id === "snare" || id === "clap") {
        set(arr, b);
        set(arr, b * 3);
      }
      if (id === "hat") for (let i = 0; i < steps; i += eighth) set(arr, i);
      if (id === "openHat") for (let i = b; i < steps; i += b * 2) set(arr, i);
      if (id === "tom") {
        maybe(arr, steps - eighth * 2, 0.4, rng);
        maybe(arr, steps - eighth, 0.4, rng);
      }
      break;
    }
  }
  return arr;
}

/**
 * Generate a complete target pattern for a level.
 * @param seed   deterministic seed (level number or daily seed)
 * @param genre  genre rule set to follow
 * @param steps  grid width
 * @param sounds palette available on this level (only these get placed)
 */
export function generatePattern(
  seed: number,
  genre: Genre,
  steps: number,
  sounds: SoundId[]
): Pattern {
  const rng = mulberry32(seed);
  const pattern: Pattern = {};
  for (const id of sounds) {
    pattern[id] = placeSound(id, genre, steps, rng);
  }
  // Guarantee the puzzle is never empty: ensure at least one hit exists.
  const hasHit = sounds.some((id) => pattern[id]?.some(Boolean));
  if (!hasHit && sounds[0]) set(pattern[sounds[0]]!, 0);
  return pattern;
}
