import type { Genre, Pattern, Role, SoundId } from "../types";
import { mulberry32 } from "./rng";

// Procedural beat generator. Produces musically-plausible drum patterns from
// per-genre rules so we never need hand-authored levels or audio assets. Given
// the same seed it always returns the same Pattern (see rng.ts), which is what
// makes the daily puzzle and shareable results fair across players.
//
// Placement is keyed off a sound's musical ROLE (kick, backbeat, keep-time,
// accent, perc, cymbal, melodic) rather than its specific id. This is the
// "scalable generation" change: adding a new sound only requires mapping it to a
// role + density below, and it instantly gets genre-aware, good-sounding
// placement everywhere the generator is used (daily puzzle, endless levels, and
// the sandbox's Generate/Fill-layer tools).

type Rng = () => number;

/**
 * Each sound's groove role. Multiple sounds can share a role (e.g. hat + shaker
 * both keep time); they're differentiated by SOUND_DENSITY below.
 */
const SOUND_ROLE: Record<SoundId, Role> = {
  bass: "kick",
  snare: "backbeat",
  clap: "backbeat",
  hat: "keepTime",
  shaker: "keepTime",
  openHat: "accent",
  tom: "perc",
  rim: "perc",
  cowbell: "perc",
  crash: "cymbal",
  pluck: "melodic",
  chord: "melodic",
};

/**
 * 0..1 weight scaling how busy a sound is within its role. Lets two sounds in
 * the same role read differently (a sparse pad "Glow" vs a busier "Blip"; a
 * thinned offbeat shaker under a steady hat), which keeps layered beats from
 * turning to mud.
 */
const SOUND_DENSITY: Record<SoundId, number> = {
  bass: 1,
  snare: 1,
  clap: 0.9,
  hat: 1,
  shaker: 0.5,
  openHat: 0.7,
  tom: 0.6,
  rim: 0.7,
  cowbell: 0.5,
  crash: 0.4,
  pluck: 0.6,
  chord: 0.3,
};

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

/** In-place Fisher-Yates using the seeded rng (keeps generation deterministic). */
function shuffle<T>(items: T[], rng: Rng): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
}

/**
 * Place one role's hits for a genre. `density` (0..1) thins/thickens the role so
 * sounds sharing a role still differ. All randomness goes through `rng` so the
 * result is reproducible for a given seed.
 *
 * When `requirePresence` is true (daily puzzles), probabilistic roles anchor
 * their canonical hit(s) first so every kit member speaks in the target loop.
 */
function placeRole(
  role: Role,
  genre: Genre,
  steps: number,
  rng: Rng,
  density: number,
  requirePresence = false
): boolean[] {
  const arr = row(steps);
  const b = beatStep(steps); // one beat
  const e = Math.max(1, Math.round(b / 2)); // one eighth (the offbeat offset)

  switch (role) {
    case "kick": {
      set(arr, 0); // groove anchor: kick always lands on beat 1
      if (genre === "disco" || genre === "house" || genre === "techno") {
        for (let i = 0; i < steps; i += b) set(arr, i); // four-on-the-floor
      } else if (genre === "boombap" || genre === "lofi") {
        // lofi is a lazier boombap: same shape, lighter syncopation.
        maybe(arr, b * 2 + e, genre === "lofi" ? 0.5 : 0.7, rng); // syncopated kick before beat 3
        maybe(arr, b * 3, 0.3, rng);
      } else if (genre === "trap") {
        maybe(arr, e * 3, 0.6, rng);
        maybe(arr, b * 2 + e, 0.5, rng);
        maybe(arr, b * 3, 0.4, rng);
      } else if (genre === "dnb") {
        // breakbeat two-step: anchor on 1 plus syncopated kicks around beat 3.
        maybe(arr, b * 2 + e, 0.6, rng);
        maybe(arr, b + e, 0.3, rng);
      } else if (genre === "reggaeton") {
        set(arr, b * 2); // kick on beats 1 and 3
      } else {
        // synthwave
        set(arr, b * 2);
        maybe(arr, b * 2 + e, 0.4, rng);
      }
      break;
    }

    case "backbeat": {
      if (genre === "trap") {
        set(arr, b * 2); // half-time snare on beat 3
        maybe(arr, b * 3 + e, 0.2, rng);
      } else if (genre === "reggaeton") {
        // dembow: 2 & 4 plus the syncopated "and" that gives the signature lilt.
        set(arr, b);
        set(arr, b * 3);
        set(arr, b * 2 + e);
        maybe(arr, e, 0.4, rng);
      } else {
        set(arr, b); // beat 2
        set(arr, b * 3); // beat 4
      }
      break;
    }

    case "keepTime": {
      for (let i = 0; i < steps; i += e) set(arr, i); // steady eighths
      if ((genre === "trap" || genre === "dnb") && steps >= 16 && rng() < 0.6) {
        // hi-hat roll: fill one random beat with 16ths (trap/dnb fast feel)
        const rollStart = Math.floor(rng() * 4) * b;
        for (let i = rollStart; i < rollStart + b; i++) set(arr, i);
      }
      if (genre === "lofi") {
        // lazy, swung feel: thin out some of the steady eighths.
        for (let i = 0; i < steps; i += e) if (rng() < 0.3) set(arr, i, false);
        // Daily kit contract: lofi thinning must not zero a required keep-time lane.
        if (requirePresence && !arr.some(Boolean)) set(arr, 0);
      }
      // A low-density keep-time voice (e.g. shaker under a hat) drops to the
      // offbeats so the two layers interlock instead of doubling.
      if (density < 0.6) {
        arr.fill(false);
        for (let i = e; i < steps; i += b) set(arr, i);
      }
      break;
    }

    case "accent": {
      if (genre === "disco" || genre === "house" || genre === "techno") {
        for (let i = e; i < steps; i += b) set(arr, i); // open hat on every offbeat
      } else if (requirePresence) {
        // Anchor beat-4 offbeat first, then optional secondary colour.
        set(arr, b * 3 + e);
        maybe(arr, b + e, 0.25, rng);
      } else {
        maybe(arr, b * 3 + e, 0.5, rng);
        maybe(arr, b + e, 0.25, rng);
      }
      break;
    }

    case "perc": {
      // Syncopated colour: offbeat eighths only, never on the beats (that's the
      // kick/backbeat's job), capped so fills stay tasteful.
      const cand: number[] = [];
      for (let i = e; i < steps; i += e) if (i % b !== 0) cand.push(i);
      if (
        (genre === "trap" || genre === "techno" || genre === "dnb") &&
        steps >= 16
      )
        for (let i = 1; i < steps; i += 2)
          if (!cand.includes(i)) cand.push(i);
      shuffle(cand, rng);
      const cap = Math.max(1, Math.round(cand.length * 0.4 * density));
      for (let k = 0; k < cap; k++) set(arr, cand[k]);
      break;
    }

    case "cymbal": {
      // Bar-start wash; daily kits always include the downbeat splash.
      if (requirePresence || rng() < 0.7) set(arr, 0);
      break;
    }

    case "melodic": {
      if (density <= 0.35) {
        // Pad-like (e.g. "Glow"): root on beat 1, sometimes beat 3.
        set(arr, 0);
        maybe(arr, b * 2, 0.6, rng);
      } else {
        // Pluck-like (e.g. "Blip"): strong beats plus a few offbeats.
        set(arr, 0);
        for (const s of [b, b * 2, b * 3]) maybe(arr, s, 0.5, rng);
        const offs: number[] = [];
        for (let i = e; i < steps; i += b) offs.push(i);
        shuffle(offs, rng);
        const cap = Math.max(1, Math.round(offs.length * 0.4 * density));
        for (let k = 0; k < cap; k++) set(arr, offs[k]);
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
    pattern[id] = placeRole(SOUND_ROLE[id], genre, steps, rng, SOUND_DENSITY[id]);
  }
  // Guarantee the puzzle is never empty: ensure at least one hit exists.
  const hasHit = sounds.some((id) => pattern[id]?.some(Boolean));
  if (!hasHit && sounds[0]) set(pattern[sounds[0]]!, 0);
  return pattern;
}

/**
 * Daily target pattern: every kit sound must appear at least once. Uses
 * requirePresence inside placeRole so anchors are baked into generation.
 */
export function generateDailyPattern(
  seed: number,
  genre: Genre,
  steps: number,
  sounds: SoundId[]
): Pattern {
  const rng = mulberry32(seed);
  const pattern: Pattern = {};
  for (const id of sounds) {
    pattern[id] = placeRole(
      SOUND_ROLE[id],
      genre,
      steps,
      rng,
      SOUND_DENSITY[id],
      true
    );
  }
  return pattern;
}

/**
 * Generate just one sound's row using its role. Powers the sandbox "Fill layer"
 * tool so a player can build a beat up one instrument at a time and have each
 * layer land in musically sensible spots.
 */
export function fillLayer(
  id: SoundId,
  genre: Genre,
  steps: number,
  seed: number
): boolean[] {
  const rng = mulberry32(seed);
  return placeRole(SOUND_ROLE[id], genre, steps, rng, SOUND_DENSITY[id]);
}

/**
 * Nudge an existing pattern with a few biased toggles. Powers the sandbox
 * "Variation" tool: tweaks land on the eighth grid (so they stay in time) and
 * the kick anchor on beat 1 is always preserved so the groove never falls apart.
 */
export function mutatePattern(
  pattern: Pattern,
  sounds: SoundId[],
  steps: number,
  seed: number
): Pattern {
  const rng = mulberry32(seed);
  const e = Math.max(1, Math.round(beatStep(steps) / 2));
  const next: Pattern = {};
  for (const id of sounds) {
    const arr = (pattern[id] ?? row(steps)).slice();
    const tweaks = 1 + Math.floor(rng() * 2);
    for (let k = 0; k < tweaks; k++) {
      const pos = Math.floor(rng() * Math.ceil(steps / e)) * e;
      if (pos < steps) arr[pos] = !arr[pos];
    }
    next[id] = arr;
  }
  for (const id of sounds) if (SOUND_ROLE[id] === "kick") set(next[id]!, 0);
  return next;
}

export { SOUND_ROLE, SOUND_DENSITY };
