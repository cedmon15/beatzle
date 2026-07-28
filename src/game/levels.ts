import type { Genre, LevelConfig, Role, SoundId } from "../types.js";
import { ALL_SOUND_IDS } from "./soundIds.js";
import { SOUND_ROLE } from "./generator.js";
import { dailySeed, hashString, mulberry32, personalSeed } from "./rng.js";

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

export const GENRE_CYCLE: Genre[] = [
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
    // daily-votes-6: ride/pluck sank boombap ("Ring timing off", pluck "social suicide")
    // — drop them from the daily flavour pool; tom/rim/shaker stay.
    extras: ["rim", "openHat", "shaker", "tom", "clap"],
    bpm: 90,
    hint: "A dusty, swung kick-and-snare with a steady Tick.",
  },
  trap: {
    core: ["bass", "snare", "hat"],
    // daily-votes-6: Lead was unbearable — Keys stays as the niche melodic (throttled).
    extras: ["openHat", "clap", "sub", "tom", "smack", "keys"],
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
    // daily-votes-6: ride columns read as noise; Lead over-appeared — chord/keys throttled.
    extras: ["hat", "shaker", "clave", "sub", "chord", "cabasa", "keys"],
    bpm: 124,
    hint: "A pumping four-on-the-floor with offbeat hats and stabs.",
  },
  techno: {
    core: ["bass", "clap", "hat"],
    // Lead kept only here as a niche melodic (throttle still applies).
    extras: ["openHat", "rim", "sub", "lead"],
    bpm: 130,
    hint: "A relentless straight kick with sparse, hypnotic stabs.",
  },
  dnb: {
    core: ["bass", "snare", "hat"],
    // china first among cymbal extras so "make china appear more" lands more often.
    extras: ["openHat", "china", "tom", "crash", "sub", "pluck"],
    bpm: 172,
    hint: "A fast breakbeat with a syncopated kick and snare.",
  },
  drill: {
    core: ["bass", "snare", "hat"],
    // daily-votes-6: Lead ruined drill kits — Keys as the rare melodic instead.
    extras: ["sub", "openHat", "clap", "cabasa", "keys"],
    bpm: 142,
    hint: "A sliding 808 Sub, half-time Crack, and skittering Tick rolls.",
  },
};

/** Endless kits never reach the full 12 sounds — they stay genre-forward. */
const KIT_CAP = 5;
/** Friday dailys can reach six instruments via a third extra and/or spice FX. */
const DAILY_FRIDAY_KIT_CAP = 6;

/**
 * Build a genre-coherent kit: the profile `core` plus a seeded selection of
 * `extrasCount` extras (capped at `cap` total). Seeded by the level so the kit
 * — and therefore the shareable target — is stable for everyone.
 */
export function pickPracticeKit(
  profile: (typeof GENRE_PROFILE)[Genre],
  extrasCount: number,
  seed: number,
  cap = KIT_CAP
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
    if (added >= extrasCount || chosen.size >= cap) break;
    if (!chosen.has(id)) {
      chosen.add(id);
      added++;
    }
  }
  return ALL_SOUND_IDS.filter((id) => chosen.has(id));
}

/**
 * Deterministically choose a daily kit from the genre profile: the profile `core`
 * (always three sounds) plus one seeded extra (four total — kit-full won the vote
 * pass). Fridays leave room for spice FX under DAILY_KIT_MAX by staying at four
 * drums so a statement + optional ornament can both land. Seeded independently of
 * the pattern seed so kit tweaks never shift the generated beat.
 */
function pickDailyKit(date: Date, genre: Genre): SoundId[] {
  const isFriday = date.getDay() === 5;
  return pickPracticeKit(
    GENRE_PROFILE[genre],
    1,
    dailySeed(date) ^ 0x9e3779b9,
    isFriday ? DAILY_FRIDAY_KIT_CAP : KIT_CAP
  );
}

// --- Personal Challenge: the per-device bonus puzzle. -------------------------
// Same generation rules as the daily (it reuses the whole pipeline below); only
// the genre choice and the kit-size draw differ. See getPersonalLevel.

/** Personal Challenge: chance of one statement FX, replacing the daily's Thu/Fri gating. */
const PERSONAL_FX_STATEMENT_PROB = 0.3;

/**
 * Genre for a Personal Challenge — anything except the one today's daily is
 * using, so playing the two back to back doesn't feel like the same puzzle twice.
 */
function pickPersonalGenre(seed: number, dailyGenre: Genre): Genre {
  const pool = GENRE_CYCLE.filter((g) => g !== dailyGenre);
  return pool[Math.floor(mulberry32(seed)() * pool.length)];
}

/**
 * Extras drawn on top of the genre core (always three), weighted 30/45/25 toward
 * two — so a 5-sound kit is the norm and 6 is common, while a plain 4-sound kit
 * still turns up. "Bigger kits more often", never a guaranteed big one.
 */
function pickPersonalExtrasCount(seed: number): number {
  const roll = mulberry32(seed)();
  if (roll < 0.3) return 1;
  if (roll < 0.75) return 2;
  return 3;
}

// --- Daily freshness: same-role reskin + spice FX. ----------------------------
// Daily-only (Practice/levels keep GENRE_PROFILE unchanged). Seeded off dailySeed
// with separate XOR constants, kept apart from the pattern RNG and kit-size
// seeds so kit tweaks never shift the generated beat.

/** Per-voice timbre-swap chance — reskin-low (~0.35) won; 0.4 keeps a little freshness. */
const DAILY_RESKIN_PROB = 0.4;
/** Hard cap once spice voices may be added on top of the genre kit. */
const DAILY_KIT_MAX = 6;
/** Friday: always try for a statement FX (room reserved by pickDailyKit). */
const FRIDAY_FX_STATEMENT_PROB = 1;
/** Independent chance a Friday also gets an ornament fill (room reserved). */
const FRIDAY_FX_ORNAMENT_PROB = 0.35;

/**
 * Same-role alternatives a daily voice may be reskinned to — close timbre
 * substitutes only (e.g. clap↔smack, hat↔maraca). Swapping within a role
 * preserves placement/melody and only changes the timbre. Signature voices
 * (clave/sub) and statement FX (riser/downer/…) are deliberately absent.
 * Daily freshness feature: keeps kits lean while rotating sibling voices.
 */
/**
 * Ornamental timekeepers that can decorate a beat but can't drive it. daily-votes:
 * tamb (Jingle) as the sole pulse in fast genres was consistently "can't carry
 * this much weight" / "boring". Guarded in reskinDailyKit — see below.
 */
const WEAK_KEEPTIME = new Set<SoundId>(["tamb"]);
/** Fast genres where a weak timekeeper can't hold the beat on its own. */
const FAST_GENRES: Genre[] = ["trap", "drill", "dnb"];

export const DAILY_ROLE_ALIASES: Partial<Record<Role, SoundId[]>> = {
  kick: ["bass", "punch", "thud"],
  // Snap remains available in versus, but daily reskins exclude its synthetic timbre.
  backbeat: ["snare", "clap", "smack", "brush"],
  keepTime: ["hat", "shaker", "maraca", "tamb"],
  accent: ["openHat", "cabasa", "zap"],
  // Clank gated out of acoustic genres via VOICE_GENRE_ALLOW — still listed for
  // electronic reskins.
  perc: ["tom", "rim", "conga", "bongo", "tabla", "cowbell", "block", "clank"],
  // China listed first — votes: "china sounds great make china appear more".
  cymbal: ["china", "crash", "gong"],
  ride: ["ride", "bell"],
  bass: ["pluck", "reese"],
  stab: ["chord"],
  // Keys ↔ Organ share this slot (sometimes EP, sometimes drawbar). Lead/chime rarer alts.
  lead: ["keys", "organ", "lead", "chime"],
};

/**
 * Statement FX pool, Impact-weighted. Across the experiment batch Impact never
 * appeared (Friday kit was full); Roll/Tom run were loved when they did.
 */
const FRIDAY_FX_STATEMENT_WEIGHTED: SoundId[] = [
  "impact",
  "impact",
  "impact",
  "roll",
  "roll",
  "riser",
  "downer",
  "tomRun",
  "tomRun",
  "subDrop",
  // noiseWash kept rare — batch-6: "wash and tom run are clashing".
  "noiseWash",
];
const FRIDAY_FX_ORNAMENT: SoundId[] = ["tomRun", "hatFill", "whoosh", "revHat"];

/**
 * Genre allow-list for vibe-defining voices (daily-votes locks). Voices absent
 * from this map reskin into any genre. batch-6: conflicting tastes → rarity via
 * narrow allow-lists rather than hard deletes.
 */
const VOICE_GENRE_ALLOW: Partial<Record<SoundId, Genre[]>> = {
  zap: ["techno"],
  reese: ["trap", "drill", "dnb", "techno", "house"],
  clank: ["techno", "drill", "trap", "house"],
  // Lead 83% neg — niche techno only. Keys/Organ share the melodic slot elsewhere.
  lead: ["techno"],
  keys: ["house", "techno", "trap", "drill"],
  // Same genres as Keys so reskin can flip Keys↔Organ in the shared slot.
  organ: ["house", "techno", "trap", "drill"],
  chime: ["techno", "dnb", "drill"],
  bongo: ["disco", "boombap", "house"],
  block: ["techno", "house", "trap", "drill", "dnb"],
  cowbell: ["disco", "boombap", "house", "techno"],
  // batch-6: "brush isnt working when its slow" vs "brushes sound good in faster" —
  // keep brush out of boombap; still available elsewhere.
  brush: ["trap", "drill", "dnb", "house", "techno", "disco"],
  // Ring sank boombap/house; the one good ride was disco — niche there.
  ride: ["disco"],
  bell: ["disco", "house"],
  // "tabla sounds comical" in trap — keep to acoustic/latin-leaning kits.
  tabla: ["disco", "boombap", "house"],
  // Pluck as boombap bass was "social suicide"; fine in dnb/electronic.
  pluck: ["dnb", "disco", "house", "techno", "trap", "drill"],
};

/** Pitched/melodic voices — batch-6 ask: ~15/100 days, not ~28. */
const DAILY_MELODIC = new Set<SoundId>([
  "lead",
  "keys",
  "chord",
  "organ",
  "chime",
  "pluck",
  "reese",
  "bell",
]);
/** Keep-prob when a daily kit already has a melodic (~0.7 → ~15/100). */
const DAILY_MELODIC_KEEP_PROB = 0.7;

/** Whether `id` is allowed to reskin into `genre` (unrestricted voices → true). */
export function genreAllowsVoice(id: SoundId, genre: Genre): boolean {
  const allow = VOICE_GENRE_ALLOW[id];
  return !allow || allow.includes(genre);
}

/**
 * Swap some of a daily kit's voices for a same-role sibling. Each voice fires the
 * swap with probability DAILY_RESKIN_PROB; when it does it picks a uniform-random
 * *different* same-role voice not already in the kit (so the timbre truly changes
 * and no two voices collide). Vibe-defining voices (see VOICE_GENRE_ALLOW) only
 * swap in where they fit the genre. Deterministic; returns canonical ALL_SOUND_IDS order.
 */
export function reskinDailyKit(kit: SoundId[], seed: number, genre: Genre): SoundId[] {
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
    const pick = alts[Math.floor(rng() * alts.length)];
    chosen.delete(id);
    chosen.add(pick);
  }
  // Jingle-can't-carry guard (daily-votes): in fast genres the daily kit has a
  // single timekeeper slot, so a hat→tamb reskin would leave tamb driving the
  // whole beat — the votes hated that ("jingle cant carry this much weight").
  // If the only keepTime voice left is a weak one, promote it back to a real
  // driving timekeeper that fits the genre. tamb can still appear in slow genres
  // (where it solos fine) or layered over a strong timekeeper.
  if (FAST_GENRES.includes(genre)) {
    const keepTimes = ALL_SOUND_IDS.filter(
      (s) => chosen.has(s) && SOUND_ROLE[s] === "keepTime"
    );
    if (keepTimes.length > 0 && keepTimes.every((s) => WEAK_KEEPTIME.has(s))) {
      const repl = (["hat", "shaker", "maraca"] as SoundId[]).find(
        (alt) => !chosen.has(alt) && genreAllowsVoice(alt, genre)
      );
      if (repl) {
        chosen.delete(keepTimes[0]);
        chosen.add(repl);
      }
    }
  }
  return ALL_SOUND_IDS.filter((sound) => chosen.has(sound));
}

/**
 * Add spice FX to a kit — never substitutes the drum backbone. `forceStatement`
 * guarantees one Impact/Roll/etc. when there's room (Fridays). Ornament fills are
 * optional extras under DAILY_KIT_MAX. Deterministic; canonical order.
 */
function addSpiceFx(
  kit: SoundId[],
  seed: number,
  opts: { forceStatement?: boolean; statementProb?: number; ornamentProb?: number }
): SoundId[] {
  const rng = mulberry32(seed);
  const chosen = new Set<SoundId>(kit);
  if (chosen.size >= DAILY_KIT_MAX) {
    return ALL_SOUND_IDS.filter((sound) => chosen.has(sound));
  }
  const add = (id: SoundId) => {
    if (chosen.size < DAILY_KIT_MAX) chosen.add(id);
  };
  const statementProb = opts.forceStatement
    ? 1
    : (opts.statementProb ?? FRIDAY_FX_STATEMENT_PROB);
  if (rng() < statementProb) {
    add(
      FRIDAY_FX_STATEMENT_WEIGHTED[
        Math.floor(rng() * FRIDAY_FX_STATEMENT_WEIGHTED.length)
      ]
    );
  }
  const ornamentProb = opts.ornamentProb ?? FRIDAY_FX_ORNAMENT_PROB;
  for (const id of FRIDAY_FX_ORNAMENT) {
    if (chosen.size >= DAILY_KIT_MAX) break;
    // batch-6: wash + tom-run stacked as "clashing" — skip tomRun when wash is in.
    if (id === "tomRun" && chosen.has("noiseWash")) continue;
    // batch-4: "make rev hat a bit more common" (3/3 good) — give it a higher roll,
    // but only where ornaments are enabled (ornamentProb 0 means "no FX stacking",
    // e.g. fast dnb, and must stay 0).
    const p =
      id === "revHat" && ornamentProb > 0
        ? Math.min(1, ornamentProb + 0.3)
        : ornamentProb;
    if (rng() < p) add(id);
  }
  return ALL_SOUND_IDS.filter((sound) => chosen.has(sound));
}

/**
 * batch-6: melodics were ~28/100 and "appearing too much". When a kit already has
 * one, keep it with DAILY_MELODIC_KEEP_PROB; otherwise swap it for a non-melodic
 * genre extra so drums stay the default and pitched voices stay niche (~15/100).
 */
export function throttleMelodicDaily(
  kit: SoundId[],
  seed: number,
  genre: Genre
): SoundId[] {
  const melodic = kit.filter((id) => DAILY_MELODIC.has(id));
  if (melodic.length === 0) return kit;
  const rng = mulberry32(seed);
  if (rng() < DAILY_MELODIC_KEEP_PROB) return kit;
  const chosen = new Set<SoundId>(kit);
  const fillers = GENRE_PROFILE[genre].extras.filter(
    (id) =>
      !DAILY_MELODIC.has(id) &&
      !chosen.has(id) &&
      genreAllowsVoice(id, genre)
  );
  for (const id of melodic) {
    if (fillers.length === 0) break;
    const pick = fillers[Math.floor(rng() * fillers.length)];
    chosen.delete(id);
    chosen.add(pick);
    fillers.splice(fillers.indexOf(pick), 1);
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
    hint: `${profile.hint} Trust your ears — tap a shape in Hear your kit to focus one layer, then play the beat.`,
  };
}

/** A featured daily puzzle (seeded by the date) for share-driven replay. */
export function getDailyLevel(date = new Date()): LevelConfig & { seed: number } {
  const genre = GENRE_CYCLE[date.getDate() % GENRE_CYCLE.length];
  const isFriday = date.getDay() === 5;
  const isThursday = date.getDay() === 4;
  let sounds = throttleMelodicDaily(
    reskinDailyKit(
      pickDailyKit(date, genre),
      dailySeed(date) ^ 0xbb67ae85,
      genre
    ),
    dailySeed(date) ^ 0x51eb5a7e,
    genre
  );
  if (isFriday) {
    // Always one statement FX (Impact weighted); optional ornament. Fast genres
    // (trap/drill/dnb) repeatedly flagged FX stacking as "too busy when this fast"
    // / "sounds like noise", so they get the statement but no ornament stacking.
    sounds = addSpiceFx(sounds, dailySeed(date) ^ 0x3c6ef372, {
      forceStatement: true,
      ornamentProb: FAST_GENRES.includes(genre) ? 0 : FRIDAY_FX_ORNAMENT_PROB,
    });
  } else if (isThursday) {
    // Midweek spice — always one statement FX (5 sounds). Friday stays the special
    // day that can stack an ornament to 6; Thursday keeps a single FX so kits stay lean.
    sounds = addSpiceFx(sounds, dailySeed(date) ^ 0x3c6ef372, {
      forceStatement: true,
      ornamentProb: 0,
    });
  }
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

/**
 * The Personal Challenge: a bonus puzzle seeded by this browser's device token, so
 * every player gets a different beat. Unlocked by finishing the shared daily and
 * rotating with it at local midnight.
 *
 * Deliberately the *same rules* as the daily — 16 steps, requirePresence
 * generation, the same reskin / melodic-throttle / spice pipeline — with two
 * differences: the genre is never today's daily genre, and kits skew larger (4–6
 * sounds, 5 typical) because this is the bonus round. Sub-seeds are XOR-decorrelated
 * exactly like getDailyLevel's, so kit tweaks never shift the generated beat.
 */
export function getPersonalLevel(
  token: string,
  date = new Date()
): LevelConfig & { seed: number } {
  const seed = personalSeed(token, date);
  const genre = pickPersonalGenre(
    seed ^ 0x7f4a7c15,
    GENRE_CYCLE[date.getDate() % GENRE_CYCLE.length]
  );
  let sounds = throttleMelodicDaily(
    reskinDailyKit(
      pickPracticeKit(
        GENRE_PROFILE[genre],
        pickPersonalExtrasCount(seed ^ 0x2545f491),
        seed ^ 0x9e3779b9,
        DAILY_KIT_MAX
      ),
      seed ^ 0xbb67ae85,
      genre
    ),
    seed ^ 0x51eb5a7e,
    genre
  );
  // Spice FX ungated from the weekday: a modest seeded chance of one statement any
  // day, and a no-op when the kit draw already filled DAILY_KIT_MAX. Ornament
  // stacking stays a Friday-only treat — allowing it here pinned two thirds of all
  // personal kits to the 6-sound cap, which swallowed the size draw above.
  sounds = addSpiceFx(sounds, seed ^ 0x3c6ef372, {
    statementProb: PERSONAL_FX_STATEMENT_PROB,
    ornamentProb: 0,
  });
  return {
    level: 0,
    steps: 16,
    sounds,
    genre,
    bpm: GENRE_PROFILE[genre].bpm,
    hint: "",
    seed,
  };
}

export const TOTAL_CURATED = CURATED.length;
