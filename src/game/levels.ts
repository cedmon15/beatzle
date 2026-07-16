import type { Genre, LevelConfig, Role, SoundId } from "../types.js";
import { ALL_SOUND_IDS, SINGLE_PLAYER_SOUND_IDS } from "./soundIds.js";
import { SOUND_ROLE } from "./generator.js";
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

// --- Daily freshness: multiplayer-voice reskin + occasional spice FX. ---------
// Daily-only (Practice/levels keep GENRE_PROFILE unchanged). Both steps are seeded
// off dailySeed with their own XOR constants, kept separate from the pattern RNG
// and the size/extras kit seeds so kit tweaks never shift the generated beat.

/** Per-voice timbre-swap chance; the "boldness" knob (raise for bolder dailies). */
const DAILY_RESKIN_PROB = 0.5;
/**
 * When a slot reskins, how much to favor a rarely-seen multiplayer sibling over an
 * original-16 sibling. The original 16 already earn presence as base genre-kit
 * voices, so biasing reskin picks toward the expansion voices lifts the long tail
 * without inflating kit sizes (the "lift tail, stay lean" boldness lever).
 */
const RESKIN_EXPANSION_WEIGHT = 4;
/** Original single-player voices (get baseline presence from base kits). */
const CLASSIC_VOICES = new Set<SoundId>(SINGLE_PLAYER_SOUND_IDS);
/** Hard cap on daily kit size once spice voices may be added. */
const DAILY_KIT_MAX = 6;
/** Chance a daily gains its one "statement" FX (a build / drop / hit / wash). */
const DAILY_FX_STATEMENT_PROB = 0.32;
/** Independent chance EACH ornament fill is added, so 0, 1, or several may stack. */
const DAILY_FX_ORNAMENT_PROB = 0.2;

/**
 * Same-role, single-cell alternatives a daily voice may be reskinned to — the
 * original single-player voice plus its multiplayer siblings in that role. Swapping
 * within a role preserves placement/melody (musical by construction) and only
 * changes the timbre, so the daily stops always sounding like Boom/Crack/Tick.
 * (`clave`/`sub` keep their signature voice; span-2 `brush` is fine — its backbeat
 * onsets are snapped in generateDailyPattern.)
 */
const DAILY_ROLE_ALIASES: Partial<Record<Role, SoundId[]>> = {
  kick: ["bass", "punch", "thud"],
  backbeat: ["snare", "clap", "snap", "smack", "brush"],
  keepTime: ["hat", "shaker", "maraca", "tamb"],
  accent: ["openHat", "cabasa", "zap"],
  perc: ["tom", "rim", "conga", "bongo", "tabla", "cowbell", "block", "clank"],
  cymbal: ["crash", "china", "gong"],
  ride: ["ride", "bell"],
  bass: ["pluck", "reese"],
  stab: ["chord", "keys", "organ"],
  lead: ["lead", "chime"],
};

/**
 * Some voices' timbre defines a beat's whole vibe, so they only reskin into the
 * genres where they belong. Zap is a bright resonant saw-laser: it fits the clean
 * electronic/dance genres — and there the accent role also places it as several
 * driving offbeat hits (4 in house/disco, 2 in techno), never a lone blip — while
 * it would wreck a grungy boombap/drill/trap beat. Voices absent from this map
 * reskin into any genre.
 */
const VOICE_GENRE_ALLOW: Partial<Record<SoundId, Genre[]>> = {
  zap: ["house", "disco", "techno"],
};

/** Whether `id` is allowed to reskin into `genre` (unrestricted voices → true). */
function genreAllowsVoice(id: SoundId, genre: Genre): boolean {
  const allow = VOICE_GENRE_ALLOW[id];
  return !allow || allow.includes(genre);
}

// Spice FX are not one interchangeable clump — they split by musical function:
//
//  • "statement" FX each define a single transition moment (a build, a fall, a
//    drop, a hit, a snare roll, a wash). Two in one bar fight for that moment, so
//    a daily takes AT MOST ONE.
//  • "ornament" FX are rhythmic fills/pickups that layer happily, so each is
//    rolled independently — a daily can gain several.
//
// (placeFxLane places them all collision-aware, and the total stays ≤ DAILY_KIT_MAX.)
const DAILY_FX_STATEMENT: SoundId[] = [
  "riser", "downer", "subDrop", "impact", "roll", "noiseWash",
];
const DAILY_FX_ORNAMENT: SoundId[] = ["tomRun", "hatFill", "whoosh", "revHat"];

/**
 * Swap some of a daily kit's voices for a same-role sibling. Each voice fires the
 * swap with probability DAILY_RESKIN_PROB; when it does it always picks a
 * *different* same-role voice not already in the kit (so the timbre truly changes
 * and no two voices collide). Vibe-defining voices (see VOICE_GENRE_ALLOW) only
 * swap in where they fit the genre. Deterministic; returns canonical ALL_SOUND_IDS order.
 */
function reskinDailyKit(kit: SoundId[], seed: number, genre: Genre): SoundId[] {
  const rng = mulberry32(seed);
  const chosen = new Set<SoundId>(kit);
  for (const id of kit) {
    const pool = DAILY_ROLE_ALIASES[SOUND_ROLE[id]];
    if (!pool) continue;
    if (rng() >= DAILY_RESKIN_PROB) continue;
    const alts = pool.filter(
      (alt) => alt !== id && !chosen.has(alt) && genreAllowsVoice(alt, genre)
    );
    if (alts.length === 0) continue;
    // Weighted pick (one rng draw): bias toward expansion voices so the long tail
    // of rarely-seen sounds actually surfaces.
    const weights = alts.map((alt) =>
      CLASSIC_VOICES.has(alt) ? 1 : RESKIN_EXPANSION_WEIGHT
    );
    const total = weights.reduce((s, w) => s + w, 0);
    let r = rng() * total;
    let pick = alts[alts.length - 1];
    for (let k = 0; k < alts.length; k++) {
      r -= weights[k];
      if (r < 0) {
        pick = alts[k];
        break;
      }
    }
    chosen.delete(id);
    chosen.add(pick);
  }
  return ALL_SOUND_IDS.filter((sound) => chosen.has(sound));
}

/**
 * Add spice voices to the kit — added, never substituted, so the drum backbone
 * stays intact. Takes at most one "statement" FX plus any number of independently-
 * rolled "ornament" fills (see the DAILY_FX_* lists), so a daily can now carry more
 * than one FX without ever stacking two clashing statements. Capped at
 * DAILY_KIT_MAX. Deterministic; returns canonical ALL_SOUND_IDS order.
 */
function addDailyFx(kit: SoundId[], seed: number): SoundId[] {
  const rng = mulberry32(seed);
  const chosen = new Set<SoundId>(kit);
  const add = (id: SoundId) => {
    if (chosen.size < DAILY_KIT_MAX) chosen.add(id);
  };
  // At most one statement FX (a build/drop/hit/wash defines a single moment).
  if (rng() < DAILY_FX_STATEMENT_PROB) {
    add(DAILY_FX_STATEMENT[Math.floor(rng() * DAILY_FX_STATEMENT.length)]);
  }
  // Each ornament fill is rolled on its own, so several can coexist.
  for (const id of DAILY_FX_ORNAMENT) {
    if (rng() < DAILY_FX_ORNAMENT_PROB) add(id);
  }
  return ALL_SOUND_IDS.filter((sound) => chosen.has(sound));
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
  // Keep the genre kit's placement, then freshen it: reskin voices to same-role
  // multiplayer siblings and occasionally add one spice fill/build. Both steps use
  // their own seed so the *beat* generation is untouched by kit-logic tweaks.
  const base = pickDailyKit(date, genre);
  const reskinned = reskinDailyKit(base, dailySeed(date) ^ 0xbb67ae85, genre);
  const sounds = addDailyFx(reskinned, dailySeed(date) ^ 0x3c6ef372);
  return {
    level: 0,
    steps: 16,
    sounds,
    genre,
    bpm: GENRE_PROFILE[genre].bpm,
    hint: "",
    seed: dailySeed(date),
  };
}

export const TOTAL_CURATED = CURATED.length;
