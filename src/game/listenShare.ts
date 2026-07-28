import type { Genre, Pattern } from "../types.js";
import { decodeRemix, encodeRemix } from "./share.js";

// Listen-only share payloads (Feature: short listen links). Stored under
// Redis `share:beat:{id}` and opened at `#/listen?b=ID`. Unlike sandbox
// `#remix=` links these need a server so the URL stays short; the seed is
// required so makeMelody matches the WAV/clipboard beat the sharer heard.

/** How long a minted listen link stays resolvable. */
export const LISTEN_SHARE_TTL_S = 15 * 24 * 60 * 60; // 15 days

export interface ListenBeat {
  genre: Genre;
  steps: number;
  bpm: number;
  pattern: Pattern;
  /** Feeds makeMelody(genre, steps, seed) so pitches match the shared clip. */
  seed: number;
}

/** Wire form: remix code + seed (keeps POST bodies small / already validated). */
export interface ListenBeatWire {
  code: string;
  seed: number;
}

export function toListenWire(beat: ListenBeat): ListenBeatWire {
  return {
    code: encodeRemix({
      genre: beat.genre,
      steps: beat.steps,
      bpm: beat.bpm,
      pattern: beat.pattern,
    }),
    seed: beat.seed,
  };
}

/** Decode a stored wire blob, or null if anything is off. */
export function fromListenWire(raw: unknown): ListenBeat | null {
  if (!raw || typeof raw !== "object") return null;
  const { code, seed } = raw as Record<string, unknown>;
  if (typeof code !== "string" || code.length === 0 || code.length > 2048) {
    return null;
  }
  if (typeof seed !== "number" || !Number.isFinite(seed)) return null;
  const state = decodeRemix(code);
  if (!state) return null;
  return { ...state, seed: seed >>> 0 };
}
