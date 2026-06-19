import type { Genre, LevelConfig, SoundId } from "../types";
import { ALL_SOUND_IDS } from "./sounds";
import { dailySeed, hashString, mulberry32 } from "./rng";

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
    hint: "Two shapes now. The Crack lands on the off-beats. Stuck? While the beat plays, tap a shape to hear just that layer (2 per level).",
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
    sounds: ["bass", "snare", "hat", "clap", "cowbell"],
    genre: "trap",
    bpm: 138,
    hint: "The Bell rings out a sparse, metallic accent.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "openHat", "crash"],
    genre: "synthwave",
    bpm: 116,
    hint: "The Wash usually splashes once, right on the downbeat.",
  },
  {
    steps: 16,
    sounds: ["bass", "snare", "hat", "pluck", "chord"],
    genre: "synthwave",
    bpm: 112,
    hint: "Two melodic shapes: the Blip and the Glow land on strong beats.",
  },
];

// Endless levels draw from the full kit so advanced play keeps surprising.
const ALL: SoundId[] = ALL_SOUND_IDS;
const GENRE_CYCLE: Genre[] = [
  "boombap",
  "disco",
  "synthwave",
  "trap",
  "house",
  "techno",
  "dnb",
  "reggaeton",
  "lofi",
];

// Daily tempo per genre so fast/slow styles feel right (dnb races, lofi drags).
const DAILY_BPM: Record<Genre, number> = {
  boombap: 90,
  trap: 140,
  disco: 120,
  synthwave: 115,
  house: 124,
  techno: 130,
  dnb: 172,
  reggaeton: 95,
  lofi: 75,
};

// Daily kit pools (existing sound ids only). Every daily is bass (kick) + one
// backbeat + one or two genre extras (~1/7 days are 3-sound easies); pools are
// curated per genre so any seeded pick still grooves.
const DAILY_BACKBEAT: Record<Genre, SoundId[]> = {
  boombap: ["snare"],
  trap: ["clap", "snare"],
  disco: ["clap", "snare"],
  synthwave: ["snare", "clap"],
  house: ["clap", "snare"],
  techno: ["clap", "snare"],
  dnb: ["snare"],
  reggaeton: ["snare", "clap"],
  lofi: ["snare"],
};

const DAILY_EXTRAS: Record<Genre, SoundId[]> = {
  boombap: ["hat", "rim", "openHat"],
  trap: ["hat", "openHat", "cowbell"],
  disco: ["hat", "openHat", "shaker", "cowbell"],
  synthwave: ["hat", "pluck", "chord", "crash", "openHat"],
  house: ["hat", "openHat", "shaker", "cowbell"],
  techno: ["hat", "openHat", "rim", "cowbell"],
  dnb: ["hat", "openHat", "rim", "crash"],
  reggaeton: ["hat", "cowbell", "rim", "openHat"],
  lofi: ["hat", "rim", "shaker", "pluck"],
};

/**
 * Deterministically choose a daily kit (3 or 4 sounds): always bass (kick), one
 * genre backbeat, and one or two distinct genre extras. ~1/7 days cap at 3 for
 * an easier solve. Seeded independently of the pattern seed (so tweaking kit
 * logic never shifts the generated beat), sorted into ALL_SOUND_IDS order.
 */
function pickDailyKit(date: Date, genre: Genre): SoundId[] {
  // Size roll uses its own seed so 4-sound days keep the same extras as before.
  const targetSize =
    mulberry32(dailySeed(date) ^ 0x6a09e667)() < 1 / 7 ? 3 : 4;
  const rng = mulberry32(dailySeed(date) ^ 0x9e3779b9);
  const pick = <T>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];

  const chosen = new Set<SoundId>(["bass"]);
  chosen.add(pick(DAILY_BACKBEAT[genre]));

  const extras = DAILY_EXTRAS[genre].slice();
  // Seeded Fisher-Yates so extra picks are varied but reproducible per day.
  for (let i = extras.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [extras[i], extras[j]] = [extras[j], extras[i]];
  }
  for (const id of extras) {
    if (chosen.size >= targetSize) break;
    chosen.add(id);
  }

  return ALL_SOUND_IDS.filter((id) => chosen.has(id));
}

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
    hint: "Recreate the full pattern. Trust your ears. While the beat plays, tap a shape to focus one layer (2 peeks).",
  };
}

/** A featured daily puzzle (seeded by the date) for share-driven replay. */
export function getDailyLevel(date = new Date()): LevelConfig & { seed: number } {
  // Genre rotates daily; kit size (3 or 4) and tempo follow from it. Three-sound
  // days are easier (~1/7); four-sound days cap transcription load for a ~2–4
  // min solve. pickDailyKit rotates which sounds appear (Boom + backbeat + extras).
  const genre = GENRE_CYCLE[date.getDate() % GENRE_CYCLE.length];
  return {
    level: 0,
    steps: 16,
    sounds: pickDailyKit(date, genre),
    genre,
    bpm: DAILY_BPM[genre],
    hint: "",
    seed: dailySeed(date),
  };
}

export const TOTAL_CURATED = CURATED.length;
