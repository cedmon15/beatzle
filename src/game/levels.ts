import type { Genre, LevelConfig, SoundId } from "../types";
import { dailySeed, hashString } from "./rng";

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
  },
  {
    steps: 4,
    sounds: ["bass", "snare"],
    genre: "boombap",
    bpm: 92,
    hint: "Two shapes now. The Crack lands on the off-beats.",
  },
  {
    steps: 8,
    sounds: ["bass", "snare"],
    genre: "boombap",
    bpm: 95,
    hint: "The grid just doubled. Listen for the spacing.",
  },
  {
    steps: 8,
    sounds: ["bass", "snare", "hat"],
    genre: "disco",
    bpm: 112,
    hint: "Ticks keep time. They usually repeat steadily.",
  },
  {
    steps: 8,
    sounds: ["bass", "snare", "hat", "clap"],
    genre: "trap",
    bpm: 140,
    hint: "Trap feel: the Crack hits later, in the middle.",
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
    genre: "synthwave",
    bpm: 115,
    hint: "Shimmers ring out longer than Ticks. Place them wide.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "clap", "openHat"],
    genre: "trap",
    bpm: 142,
    hint: "Listen for hi-hat rolls - clusters of fast Ticks.",
  },
];

const ALL: SoundId[] = ["bass", "snare", "hat", "clap", "tom", "openHat"];
const GENRE_CYCLE: Genre[] = ["boombap", "disco", "synthwave", "trap"];

/** Deterministic seed for a numbered level. */
export function levelSeed(level: number): number {
  return hashString(`beatmatch-level-${level}`);
}

/** Build the config for a 1-based level number. */
export function getLevel(level: number): LevelConfig {
  const idx = level - 1;
  if (idx >= 0 && idx < CURATED.length) {
    return { level, ...CURATED[idx] };
  }
  // Procedural endless levels once curated content is exhausted.
  const genre = GENRE_CYCLE[(level - 1) % GENRE_CYCLE.length];
  return {
    level,
    steps: 16,
    sounds: ALL,
    genre,
    bpm: [88, 120, 115, 140][(level - 1) % 4],
    hint: "Recreate the full pattern. Trust your ears.",
  };
}

/** A featured daily puzzle (seeded by the date) for share-driven replay. */
export function getDailyLevel(date = new Date()): LevelConfig & { seed: number } {
  return {
    level: 0,
    steps: 16,
    sounds: ["bass", "snare", "hat", "clap"],
    genre: GENRE_CYCLE[date.getDate() % GENRE_CYCLE.length],
    bpm: 110,
    hint: "Today's beat. Everyone gets the same one - share your score!",
    seed: dailySeed(date),
  };
}

export const TOTAL_CURATED = CURATED.length;
