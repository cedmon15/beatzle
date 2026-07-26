import type { Genre, Pattern, SoundId } from "../types.js";
import { generateDailyPattern } from "./generator.js";
import {
  GENRE_CYCLE,
  GENRE_PROFILE,
  pickPracticeKit,
  reskinDailyKit,
  throttleMelodicDaily,
} from "./levels.js";
import { presentKit } from "./confusable.js";
import { mulberry32 } from "./rng.js";
import { scorePattern } from "./scoring.js";
import { TELEPHONE_STEPS } from "./partyTypes.js";

// Pure, deterministic logic for Beat Party's Telephone mode. No DOM, no Date —
// imported by the Vercel functions in api/ as well as the client, so both agree
// on the source beat, the turn order, and every presented kit.
//
// The chain: the generator makes one beat; player 1 copies it; player 2 copies
// player 1's *recreation* (never the original); and so on. What each player is
// asked to reproduce is therefore whatever the person before them actually
// played — including any decoy they fell for, which is how the drift compounds.

const TELEPHONE_GENRE_SALT = 0x7e1e9017;
const TELEPHONE_KIT_SALT = 0x2545f491;
const TELEPHONE_ORDER_SALT = 0x94d049bb;
const TELEPHONE_DECOY_SALT = 0x85ebca6b;

/** Extras drawn on top of the genre's three core sounds. */
const TELEPHONE_EXTRAS = 1;

function shuffle<T>(items: T[], rng: () => number): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

/**
 * The room's hidden genre. It is never sent to clients — it only decides which
 * sounds are real and which decoys are plausible. (Tempo comes from the same
 * profile, so a sharp listener can infer roughly where they are; that's fine.)
 */
export function pickTelephoneGenre(seed: number): Genre {
  const rng = mulberry32((seed ^ TELEPHONE_GENRE_SALT) >>> 0);
  return GENRE_CYCLE[Math.floor(rng() * GENRE_CYCLE.length)];
}

export interface TelephoneSource {
  genre: Genre;
  kit: SoundId[];
  pattern: Pattern;
  bpm: number;
}

/**
 * The beat that starts the chain. Reuses the daily puzzle's kit pipeline, which
 * is already tuned for "hear this once, now rebuild it" — with one deliberate
 * omission: addSpiceFx is skipped. Spice voices (riser, downer, whoosh, …) are
 * unmistakable, so they neither challenge the copier nor give the decoy picker
 * anything to work with.
 *
 * generateDailyPattern rather than generatePattern because its requirePresence
 * flag guarantees every kit member sounds at least once. A silent lane in a
 * recreate mode is unguessable, and would poison every link downstream.
 */
export function buildTelephoneSource(seed: number): TelephoneSource {
  const genre = pickTelephoneGenre(seed);
  const profile = GENRE_PROFILE[genre];
  const kit = throttleMelodicDaily(
    reskinDailyKit(
      pickPracticeKit(profile, TELEPHONE_EXTRAS, (seed ^ TELEPHONE_KIT_SALT) >>> 0),
      (seed ^ 0xbb67ae85) >>> 0,
      genre
    ),
    (seed ^ 0x51eb5a7e) >>> 0,
    genre
  );
  return {
    genre,
    kit,
    pattern: generateDailyPattern(seed, genre, TELEPHONE_STEPS, kit),
    bpm: profile.bpm,
  };
}

/**
 * Seat play order. Shuffled rather than seat order so the host isn't always
 * first (going first is the only turn that hears a clean generated beat).
 */
export function telephoneOrder(n: number, seed: number): number[] {
  const seats = Array.from({ length: n }, (_, i) => i);
  shuffle(seats, mulberry32((seed ^ TELEPHONE_ORDER_SALT) >>> 0));
  return seats;
}

/**
 * The lanes of `pattern` that actually fire, in canonical kit order. This — not
 * the kit the player was shown — is what the next player has to reproduce, so
 * decoys they ignored vanish and decoys they used become real.
 */
export function usedLanes(pattern: Pattern, kit: readonly SoundId[]): SoundId[] {
  return kit.filter((id) => pattern[id]?.some(Boolean));
}

/** The kit shown for a turn: the lanes to copy plus seeded confusable decoys. */
export function telephoneTurnKit(
  realKit: readonly SoundId[],
  genre: Genre,
  seed: number,
  turnIndex: number
): SoundId[] {
  return presentKit(
    realKit,
    genre,
    (seed ^ (TELEPHONE_DECOY_SALT + turnIndex * 0x9e3779b9)) >>> 0
  );
}

/**
 * How faithfully `player` reproduced `target`, 0-100.
 *
 * Scored over the *union* of both lane sets, which is what makes decoys cost
 * something: a hit on a lane the target never used is counted as `extra` and
 * drags precision down, exactly like a misplaced hit on a real lane. Passing
 * only the target's lanes would make falling for a decoy completely free.
 */
export function scoreLink(
  target: Pattern,
  player: Pattern,
  targetKit: readonly SoundId[],
  playerKit: readonly SoundId[],
  steps: number
): number {
  const lanes = new Set<SoundId>([...targetKit, ...playerKit]);
  return scorePattern(target, player, [...lanes], steps).accuracy;
}
