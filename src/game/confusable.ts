import type { Genre, SoundId } from "../types.js";
import { ALL_SOUND_IDS } from "./soundIds.js";
import { isSpiceFx, SOUND_ROLE, spanOf } from "./generator.js";
import { DAILY_ROLE_ALIASES, genreAllowsVoice } from "./levels.js";
import { mulberry32 } from "./rng.js";

// Timbral confusability, for Telephone's decoy kits.
//
// A decoy only does its job if it is *plausibly* the sound you heard. Nobody
// ever mistakes Downer for Rev hat, so throwing spice/FX voices into the kit
// adds clutter rather than doubt. What does work is near neighbours: Boom vs
// Thud, Tick vs Maraca, Crack vs Impact, Sweep vs Brush.
//
// Nothing in the codebase encoded that before this file. The closest thing is
// DAILY_ROLE_ALIASES in levels.ts, whose own comment calls its entries "close
// timbre substitutes only (e.g. clap<->smack, hat<->maraca)" — the right idea,
// but it is organised by generator *role*, which is about placement, not sound.
// Two consequences: it misses cross-role pairs (cabasa "Sweep" is an accent
// while brush "Brush" is a backbeat, yet they are both soft noise sweeps), and
// it deliberately omits FX-adjacent voices like impact, which is exactly the
// kind of thump that gets mistaken for a snare.
//
// So FAMILIES below is hand-authored by *ear*, and the role aliases are kept as
// a second-choice fallback. Spice FX are excluded everywhere by construction.

/**
 * Sounds grouped by how they read to a listener, not by musical function. A
 * sound may appear in more than one family (shaker is both a timekeeper tick
 * and a noise sweep) — that overlap is the point.
 */
export const CONFUSABLE_FAMILIES: ReadonlyArray<readonly SoundId[]> = [
  // Low weight — the "was that the kick or a tom?" family.
  ["bass", "thud", "punch", "tom", "sub"],
  // High ticks and rattles.
  ["hat", "maraca", "shaker", "tamb"],
  // Mid cracks. impact lives here even though the generator treats it as FX:
  // it is a big mid-range hit and reads as a heavy snare.
  ["snare", "impact", "smack", "clap", "snap", "rim"],
  // Soft noise sweeps.
  ["cabasa", "brush", "shaker", "crash"],
  // Dry wood / metal knocks.
  ["clave", "block", "cowbell", "clank", "bongo", "tabla", "conga", "rim"],
  // Metallic sustain.
  ["ride", "bell", "china", "crash", "gong"],
  // Pitched voices — a pitched decoy against a percussive real one is spotted
  // instantly, so these only ever stand in for each other.
  ["pluck", "reese", "chord", "keys", "organ", "chime", "lead"],
];

/**
 * A decoy has to be placeable on the same grid as the sound it imitates.
 * Span-4 voices (roll, keys, organ, tomRun) may only sit on step multiples of
 * their span, so a player who "hears" one can't put it where they think they
 * heard it. Allowed as decoys only when the real sound shares the constraint.
 */
function spanCompatible(candidate: SoundId, realKit: readonly SoundId[]): boolean {
  const span = spanOf(candidate);
  return span === 1 || realKit.some((id) => spanOf(id) === span);
}

/** Every sound that could stand in for `id` by ear, best guesses first. */
function neighboursOf(id: SoundId): SoundId[] {
  const out: SoundId[] = [];
  for (const family of CONFUSABLE_FAMILIES) {
    if (!family.includes(id)) continue;
    for (const sibling of family) {
      if (sibling !== id && !out.includes(sibling)) out.push(sibling);
    }
  }
  // Second choice: same generator role. Catches anything the ear-families miss.
  for (const alias of DAILY_ROLE_ALIASES[SOUND_ROLE[id]] ?? []) {
    if (alias !== id && !out.includes(alias)) out.push(alias);
  }
  return out;
}

function shuffle<T>(items: T[], rng: () => number): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

const DECOY_SALT = 0x7e1e; // "tele"

/** Decoys sit between two and three — enough doubt without burying the kit. */
export function decoyCountFor(realKitSize: number): number {
  return Math.max(2, Math.min(3, Math.round(realKitSize / 2)));
}

/**
 * Pick `count` sounds that are NOT in `realKit` but could be mistaken for
 * something that is. Deterministic for a given seed so the server and every
 * client agree on the kit a player was shown.
 *
 * Tiers, in order: a neighbour of a real kit member, then any genre-plausible
 * leftover. Spice FX are never eligible — see the note at the top of this file.
 */
export function pickDecoys(
  realKit: readonly SoundId[],
  genre: Genre,
  seed: number,
  count = decoyCountFor(realKit.length)
): SoundId[] {
  const rng = mulberry32((seed ^ DECOY_SALT) >>> 0);
  const taken = new Set<SoundId>(realKit);
  const picked: SoundId[] = [];

  const eligible = (id: SoundId): boolean =>
    !taken.has(id) &&
    !isSpiceFx(id) &&
    genreAllowsVoice(id, genre) &&
    spanCompatible(id, realKit);

  // Tier 1: walk the real kit in shuffled order, taking one near-neighbour each.
  // Spreading across kit members beats draining one family, so the decoys cast
  // doubt on several lanes rather than making one lane a coin flip.
  const anchors = [...realKit];
  shuffle(anchors, rng);
  for (const anchor of anchors) {
    if (picked.length >= count) break;
    const candidates = neighboursOf(anchor).filter(eligible);
    if (candidates.length === 0) continue;
    shuffle(candidates, rng);
    const pick = candidates[0];
    taken.add(pick);
    picked.push(pick);
  }

  // Tier 2: a small kit may have no neighbours left. Fall back to anything the
  // genre would plausibly use, so the kit still reaches its decoy count.
  if (picked.length < count) {
    const rest = ALL_SOUND_IDS.filter(eligible);
    shuffle(rest, rng);
    for (const id of rest) {
      if (picked.length >= count) break;
      taken.add(id);
      picked.push(id);
    }
  }

  return picked;
}

/**
 * The kit a player is shown for their turn: the lanes they must reproduce plus
 * decoys, in canonical catalog order so the palette and grid never betray which
 * is which by position.
 */
export function presentKit(
  realKit: readonly SoundId[],
  genre: Genre,
  seed: number,
  count?: number
): SoundId[] {
  const shown = new Set<SoundId>([
    ...realKit,
    ...pickDecoys(realKit, genre, seed, count),
  ]);
  return ALL_SOUND_IDS.filter((id) => shown.has(id));
}
