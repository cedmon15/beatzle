import type { Genre, LevelConfig, SoundId } from "../types.js";
import { ALL_SOUND_IDS } from "./soundIds.js";
import { dailySeed, hashString, mulberry32 } from "./rng.js";

// Level progression. Encodes the "incredibly gentle learning curve" from the
// product plan: level 1 is a 4-step grid with a single sound, then steps and
// palette grow. useGame reads these configs to build the target pattern and the
// player's empty grid. Each level has a deterministic seed so the target beat is
// stable and shareable.

/**
 * Hand-tuned opening levels for onboarding. Beyond this list, levels are
 * generated procedurally (full palette, cycling genres) so play never runs out.
 */
const CURATED: Omit<LevelConfig, "level">[] = [
  {
    steps: 4,
    sounds: ["bass"],
    genre: "disco",
    bpm: 90,
    hint: "Tap a step to drop a Boom. Match every beat you hear.",
    // Hand-authored so the guided L1 walkthrough (and its 100% gate) is deterministic.
    // Three Booms: steps 0, 2, and the last cell (3).
    target: { bass: [true, false, true, true] },
  },
  {
    steps: 4,
    sounds: ["bass", "snare"],
    genre: "boombap",
    bpm: 92,
    hint: "Two shapes now — Boom and Crack trade off. Match every beat you hear.",
    // Interleaved with NO overlap: the two sounds never share a step, so L2 stays
    // bare-bones (isolation isn't needed and isn't shown until L3).
    target: {
      bass: [true, false, true, false],
      snare: [false, true, false, true],
    },
  },
  {
    steps: 4,
    sounds: ["bass", "snare"],
    genre: "boombap",
    bpm: 95,
    hint: "Two sounds can land on the same step. Focus a layer to hear them apart.",
    // Deliberate overlap on step 3 (Boom + Crack together). The guided L3
    // walkthrough forces isolating the Boom to hear what's stacked there.
    target: {
      bass: [true, false, true, true],
      snare: [false, true, false, true],
    },
  },
  {
    steps: 8,
    sounds: ["bass", "snare", "hat"],
    genre: "disco",
    bpm: 112,
    hint: "Ticks keep time. They usually repeat steadily.",
    // Clean, regular four-on-the-floor so the faster L4 100% gate stays achievable.
    target: {
      bass: [true, false, true, false, true, false, true, false],
      snare: [false, false, true, false, false, false, true, false],
      hat: [false, true, false, true, false, true, false, true],
    },
  },
  {
    steps: 8,
    sounds: ["bass", "snare", "hat", "clap"],
    genre: "trap",
    bpm: 140,
    hint: "The Crack hits later, in the middle.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat"],
    genre: "boombap",
    bpm: 88,
    hint: "Full grid. Find the groove between Boom and Crack.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "clap"],
    genre: "disco",
    bpm: 120,
    hint: "Four-on-the-floor: the Boom hits every strong beat.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "openHat"],
    genre: "house",
    bpm: 124,
    hint: "Shimmers ring out longer than Ticks. Place them wide.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "clap", "openHat"],
    genre: "trap",
    bpm: 142,
    hint: "Listen for hi-hat rolls - clusters of fast Ticks.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "rim"],
    genre: "boombap",
    bpm: 90,
    hint: "New shape: the Knock adds a syncopated, off-beat tap.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "shaker"],
    genre: "disco",
    bpm: 118,
    hint: "The Shake slips between the Ticks on the off-beats.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "lead"],
    genre: "techno",
    bpm: 130,
    hint: "New shape: the Lead adds a punchy synth pulse under the beat.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "openHat", "crash"],
    genre: "drill",
    bpm: 142,
    hint: "The Wash usually splashes once, right on the downbeat.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "pluck", "chord"],
    genre: "house",
    bpm: 124,
    hint: "Two more melodic shapes: the Bass walks the low line and the Glow pads underneath.",
  },
  // From here the curated band tours the remaining genres and the two new
  // signature sounds (Ring, Clave) one at a time, so every voice and genre is
  // met before procedural play begins.
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "ride"],
    genre: "boombap",
    bpm: 88,
    hint: "New shape: the Ring is a steady ride cymbal with a loose, swung feel.",
  },
  {
    steps: 16,
    sounds: ["bass", "clap", "openHat", "ride"],
    genre: "house",
    bpm: 124,
    hint: "Four-on-the-floor Boom, offbeat Shimmer, and a driving Ring.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "clave"],
    genre: "disco",
    bpm: 120,
    hint: "New shape: the Clave taps out a wooden son-clave groove.",
  },
  {
    steps: 16,
    sounds: ["bass", "clap", "hat", "openHat"],
    genre: "techno",
    bpm: 130,
    hint: "A relentless straight kick with sparse, hypnotic stabs.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "openHat"],
    genre: "dnb",
    bpm: 172,
    hint: "Fast and breaky - the kick and snare syncopate.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "rim"],
    genre: "drill",
    bpm: 142,
    hint: "Half-time Crack with a syncopated Knock between the hits.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "sub"],
    genre: "trap",
    bpm: 140,
    hint: "New shape: the Sub is a deep 808 that slides under the Boom.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "clave", "conga"],
    genre: "disco",
    bpm: 120,
    hint: "New shape: the Conga is a warm hand-drum tapping syncopated mid hits.",
  },
];

const GENRE_CYCLE: Genre[] = [
  "boombap",
  "disco",
  "trap",
  "house",
  "techno",
  "dnb",
  "drill",
];

/**
 * Per-genre kit + tempo identity for the endless levels. `core` is the genre's
 * always-present backbone; `extras` is its flavour pool (drawn from as kits grow
 * with difficulty). This is what makes each genre recognizable by ear instead of
 * every high level playing the full kit — the signature percussion (Ring, Clave,
 * Conga) and the melodic voices (Bass, Glow stab, Lead) are gated to the genres
 * they belong to, so e.g. Leads land in house/techno/drill and the melody
 * carries each genre's key (see game/melody.ts).
 */
export const GENRE_PROFILE: Record<
  Genre,
  { core: SoundId[]; extras: SoundId[]; bpm: number; hint: string }
> = {
  boombap: {
    core: ["bass", "snare", "hat"],
    extras: ["rim", "ride", "openHat", "shaker", "pluck"],
    bpm: 90,
    hint: "A dusty, swung kick-and-snare with a steady Tick.",
  },
  trap: {
    core: ["bass", "snare", "hat"],
    extras: ["openHat", "clap", "sub", "lead"],
    bpm: 140,
    hint: "Half-time Crack, fast Tick rolls, and booming 808s.",
  },
  disco: {
    core: ["bass", "clap", "openHat"],
    extras: ["hat", "shaker", "clave", "ride", "conga", "chord"],
    bpm: 120,
    hint: "Four-on-the-floor Boom with an offbeat Shimmer.",
  },
  house: {
    core: ["bass", "clap", "openHat"],
    extras: ["hat", "shaker", "clave", "ride", "sub", "chord", "lead"],
    bpm: 124,
    hint: "A pumping four-on-the-floor with offbeat hats and stabs.",
  },
  techno: {
    core: ["bass", "clap", "hat"],
    extras: ["openHat", "rim", "sub", "lead"],
    bpm: 130,
    hint: "A relentless straight kick with sparse, hypnotic stabs.",
  },
  dnb: {
    core: ["bass", "snare", "hat"],
    extras: ["openHat", "ride", "tom", "crash", "sub", "pluck"],
    bpm: 172,
    hint: "A fast breakbeat with a syncopated kick and snare.",
  },
  drill: {
    core: ["bass", "snare", "hat"],
    extras: ["sub", "openHat", "clap", "lead"],
    bpm: 142,
    hint: "A sliding 808 Sub, half-time Crack, and skittering Tick rolls.",
  },
};

/** Endless kits never reach the full 12 sounds — they stay genre-forward. */
const KIT_CAP = 5;

/**
 * Build a genre-coherent kit: the profile `core` plus a seeded selection of
 * `extrasCount` extras (capped at KIT_CAP total). Seeded by the level so the kit
 * — and therefore the shareable target — is stable for everyone.
 */
function pickPracticeKit(
  profile: (typeof GENRE_PROFILE)[Genre],
  extrasCount: number,
  seed: number
): SoundId[] {
  const chosen = new Set<SoundId>(profile.core);
  const extras = profile.extras.slice();
  const rng = mulberry32(seed);
  for (let i = extras.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [extras[i], extras[j]] = [extras[j], extras[i]];
  }
  let added = 0;
  for (const id of extras) {
    if (added >= extrasCount || chosen.size >= KIT_CAP) break;
    if (!chosen.has(id)) {
      chosen.add(id);
      added++;
    }
  }
  return ALL_SOUND_IDS.filter((id) => chosen.has(id));
}

/**
 * Deterministically choose a daily kit of 3–5 sounds from the genre profile:
 * the profile `core` (always bass + a backbeat) plus 0, 1 or 2 seeded extras.
 * Because every `core` is 3 sounds and KIT_CAP is 5, the extra count maps 1:1 to
 * a 3/4/5-instrument kit. Five-instrument dailys are Friday-only; other weekdays
 * stay at 3–4. Seeded independently of the pattern seed (so tweaking kit logic
 * never shifts the generated beat); reuses pickPracticeKit so the daily and
 * practice share one genre-aware kit builder.
 */
function pickDailyKit(date: Date, genre: Genre): SoundId[] {
  // Size roll uses its own seed so it stays apart from the pattern RNG stream.
  const r = mulberry32(dailySeed(date) ^ 0x6a09e667)();
  const isFriday = date.getDay() === 5;
  // Fri: ~25% / 45% / 30% for 3 / 4 / 5 sounds. Other days: same 3:4 ratio, no 5s.
  const extrasCount = isFriday
    ? r < 0.25
      ? 0
      : r < 0.7
        ? 1
        : 2
    : r < 25 / 70
      ? 0
      : 1;
  return pickPracticeKit(
    GENRE_PROFILE[genre],
    extrasCount,
    dailySeed(date) ^ 0x9e3779b9
  );
}

/** Deterministic seed for a numbered level. */
export function levelSeed(level: number): number {
  // Keeps the original "groovle" namespace on purpose — see dailySeed(): renaming
  // would change every level's beat and break parity with shared links.
  return hashString(`groovle-level-${level}`);
}

/** Build the config for a 1-based level number. */
export function getLevel(level: number): LevelConfig {
  const idx = level - 1;
  if (idx >= 0 && idx < CURATED.length) {
    return { level, ...CURATED[idx] };
  }
  // Procedural endless levels once curated content is exhausted. The genre
  // rotates so every style recurs and is learned; the kit is genre-specific
  // (not the full 12) and grows a little each time we cycle back to a genre, so
  // difficulty ramps without ever turning into "everything at once".
  const genre = GENRE_CYCLE[(level - 1) % GENRE_CYCLE.length];
  const profile = GENRE_PROFILE[genre];
  const cyclesIn = Math.floor((level - CURATED.length - 1) / GENRE_CYCLE.length);
  const extrasCount = Math.min(profile.extras.length, 1 + cyclesIn);
  return {
    level,
    steps: 16,
    sounds: pickPracticeKit(profile, extrasCount, levelSeed(level)),
    genre,
    bpm: profile.bpm,
    hint: `${profile.hint} Trust your ears — tap a shape in Your kit to focus one layer, then play the beat.`,
  };
}

/** A featured daily puzzle (seeded by the date) for share-driven replay. */
export function getDailyLevel(date = new Date()): LevelConfig & { seed: number } {
  // Genre rotates daily; the kit (3–5 sounds) and tempo come from that genre's
  // profile, so the daily is as genre-recognizable as the practice levels.
  // Three-sound days are easier; five-sound days (Friday only) are the busiest.
  const genre = GENRE_CYCLE[date.getDate() % GENRE_CYCLE.length];
  return {
    level: 0,
    steps: 16,
    sounds: pickDailyKit(date, genre),
    genre,
    bpm: GENRE_PROFILE[genre].bpm,
    hint: "",
    seed: dailySeed(date),
  };
}

export const TOTAL_CURATED = CURATED.length;
