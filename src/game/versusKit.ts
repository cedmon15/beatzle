import type { Genre, SoundId } from "../types.js";
import { ALL_SOUND_IDS } from "./soundIds.js";
import { GENRE_PROFILE } from "./levels.js";
import { SOUND_ROLE } from "./generator.js";
import { mulberry32 } from "./rng.js";

// Kit builder for standard versus matches. Bigger than practice kits (KIT_CAP
// is a practice-difficulty constraint, not reused here) but with the same
// "tools to succeed" guarantee: the genre core always supplies a kick, a
// backbeat, and a timekeeper, so no shared kit can be musically unviable.

export const VERSUS_KIT_MIN = 4;
export const VERSUS_KIT_MAX = 8;

type Rng = () => number;

function shuffle<T>(items: T[], rng: Rng): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

/**
 * Deterministically pick a versus kit of `size` sounds (clamped to 4–8):
 * the genre core (kick + backbeat + timekeeper), then seeded extras from the
 * genre's own pool, then — only if that pool runs dry — a cross-genre top-up
 * that prefers sounds whose role isn't in the kit yet. All randomness flows
 * through mulberry32(seed); the caller stores both the seed and the resulting
 * kit, so clients never need to recompute this.
 */
export function pickVersusKit(
  genre: Genre,
  size: number,
  seed: number
): SoundId[] {
  const target = Math.min(
    VERSUS_KIT_MAX,
    Math.max(VERSUS_KIT_MIN, Math.floor(size))
  );
  const rng = mulberry32(seed);
  const profile = GENRE_PROFILE[genre];
  const chosen = new Set<SoundId>(profile.core);

  const extras = profile.extras.slice();
  shuffle(extras, rng);
  for (const id of extras) {
    if (chosen.size >= target) break;
    chosen.add(id);
  }

  if (chosen.size < target) {
    const rolesInKit = new Set([...chosen].map((id) => SOUND_ROLE[id]));
    const missing = ALL_SOUND_IDS.filter((id) => !chosen.has(id));
    const newRole = missing.filter((id) => !rolesInKit.has(SOUND_ROLE[id]));
    const sameRole = missing.filter((id) => rolesInKit.has(SOUND_ROLE[id]));
    shuffle(newRole, rng);
    shuffle(sameRole, rng);
    for (const id of [...newRole, ...sameRole]) {
      if (chosen.size >= target) break;
      chosen.add(id);
    }
  }

  return ALL_SOUND_IDS.filter((id) => chosen.has(id));
}
