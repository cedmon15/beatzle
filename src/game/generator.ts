import type { Genre, Pattern, Role, SoundId } from "../types.js";
import { hashString, mulberry32 } from "./rng.js";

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
  crash: "cymbal",
  pluck: "bass",
  chord: "stab",
  lead: "lead",
  ride: "ride",
  clave: "clave",
  sub: "sub",
  conga: "perc",
  // Versus-expansion voices. These never reach the genre generator (they are
  // not in any GENRE_PROFILE pool), but SOUND_ROLE is a total Record<SoundId>
  // and the versus quality grader is role-based, so every id still needs a role.
  punch: "kick",
  thud: "kick",
  snap: "backbeat",
  brush: "backbeat",
  smack: "backbeat",
  roll: "perc", // multi-cell snare buzz fill (span 4) — a transitional roll
  maraca: "keepTime",
  tamb: "keepTime",
  riser: "cymbal", // one-cell build-up sweep whose audio still fills a beat
  cabasa: "accent",
  cowbell: "perc",
  bongo: "perc",
  tabla: "perc",
  block: "perc",
  clank: "perc",
  china: "cymbal",
  gong: "cymbal",
  bell: "ride",
  reese: "bass",
  keys: "stab",
  organ: "stab",
  chime: "lead",
  zap: "accent",
  // Phrase FX stay sparse so their longer audio does not overwhelm a beat.
  downer: "cymbal",
  revHat: "accent",
  impact: "accent",
  whoosh: "accent",
  subDrop: "sub",
  hatFill: "perc", // span-2 accelerating hat fill
  noiseWash: "cymbal",
  tomRun: "perc", // span-4 descending tom fill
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
  crash: 0.4,
  pluck: 0.55, // Bass: a moving bassline, moderately busy
  chord: 0.3, // Stab: sparse chordal pad
  lead: 0.6, // Lead: a melodic line, fairly busy
  ride: 0.8, // a steady timekeeper, so fairly busy within its role
  clave: 0.5,
  sub: 0.7,
  conga: 0.6,
  // Versus-expansion voices. Density feeds the versus grader's per-role busyness
  // expectation (ROLE_TARGET_FILL × SOUND_DENSITY), so these are tuned to how
  // busy each sound wants to be within its role.
  punch: 1, // a kick — anchors every downbeat
  thud: 0.9,
  snap: 1,
  brush: 0.7, // softer backbeat colour, a touch sparser
  smack: 0.9,
  roll: 0.3, // you place ~1 roll per phrase, so its expected onset count is low
  maraca: 0.6,
  tamb: 0.5,
  riser: 0.3, // sparse transition FX; its one-cell placement should remain occasional
  cabasa: 0.6,
  cowbell: 0.5,
  bongo: 0.6,
  tabla: 0.6,
  block: 0.55,
  clank: 0.45,
  china: 0.4,
  gong: 0.3, // dramatic, sparse bar-start colour
  bell: 0.5, // sparse: a pitched bell rings, so keep it to the quarter-note pulse (below the busy-offbeat gate), never all 8 eighths
  reese: 0.55, // a moving bassline
  keys: 0.35, // sparse chordal stabs
  organ: 0.3,
  chime: 0.5,
  zap: 0.3, // sparse FX accent
  // Phrase FX: low density so one placement on a 32-step grid scores near ideal
  // (e.g. cymbal 0.1 × 0.3 × 32 ≈ 1 onset — same calibration as riser/roll).
  downer: 0.3,
  revHat: 0.35,
  impact: 0.35,
  whoosh: 0.35,
  subDrop: 0.3,
  hatFill: 0.35,
  noiseWash: 0.25,
  tomRun: 0.3,
};

/**
 * Multi-cell "span" sounds: a note occupies a FIXED number of grid cells instead
 * of a single step (item 8 — longer sounds like a drum roll).
 * A span-N sound is only ever placed on step multiples of N (the grid renders one
 * wide cell per N columns and the toggle snaps there), so its lane still stores a
 * single `true` at the note's start. Only listed here for span > 1; everything
 * else is implicitly span 1. Kept in this DOM-free module (not sounds.ts) because
 * the Sequencer, grid, codec, and grader all need it and api/ imports it too.
 */
export const SOUND_SPAN: Partial<Record<SoundId, number>> = {
  roll: 4, // beat-long snare buzz roll (fill/build)
  hatFill: 2, // accelerating closed-hat fill
  tomRun: 4, // descending tom fill
};
/** Cells a single note of this sound occupies (1 for ordinary one-step sounds). */
export function spanOf(id: SoundId): number {
  return SOUND_SPAN[id] ?? 1;
}

/**
 * Playback length can outlive a note's visual footprint. The single-cell
 * experiment keeps each voice's existing timed sweep while only Roll, Hat Fill,
 * and Tom Run retain multi-cell placement.
 */
const SOUND_DURATION_STEPS: Partial<Record<SoundId, number>> = {
  brush: 2,
  riser: 4,
  china: 2,
  downer: 4,
  revHat: 2,
  impact: 2,
  whoosh: 2,
  subDrop: 4,
  noiseWash: 4,
};

/** Steps of audio produced by one note; multi-cell sounds fill their footprint. */
export function durationStepsOf(id: SoundId): number {
  return SOUND_DURATION_STEPS[id] ?? spanOf(id);
}

/**
 * Daily-only "spice" placement for the fill/build/sweep voices. Each of these is a
 * transition by construction (Roll/Tom run crescendo→accent, Riser builds,
 * Downer/Sub drop fall, Rev hat/Whoosh/Hat fill are pickups), so it can't go
 * through the generic role placer — its scattered offbeats would land a *span*
 * sound on an invalid onset (a dead, un-played note) and place transitions
 * un-musically. Instead each voice gets a curated set of onsets — the spots it
 * genuinely works, not just the bar end — written on the canonical 16-step bar and
 * scaled to the grid. Seeded pick from the set makes the position vary day to day.
 * Membership here is also what flags a sound as a daily spice FX (see
 * generateDailyPattern). Kept DOM-free like the rest of this module.
 */
const SPICE_FX_ONSETS: Partial<Record<SoundId, number[]>> = {
  roll: [8, 12], // snare fill resolving into beat 4 / the next "1" (back half only)
  tomRun: [0, 4, 8, 12], // descending tom groove can anchor any beat
  hatFill: [4, 6, 10, 12, 14], // bright hat ornament — rolls sit anywhere
  riser: [8, 12], // a build resolves on a strong beat
  downer: [0, 8, 12], // a fall lands on a beat (a drop) or sweeps the turnaround
  subDrop: [0, 8], // a bass drop arrives on a strong beat
  noiseWash: [0, 8], // sustained air over a half-bar
  impact: [0, 8, 12], // a section-marker boom on a strong beat / turnaround
  whoosh: [2, 6, 10, 14], // offbeat ear-candy sweep on any "&"
  revHat: [6, 10, 14], // reverse-hat pickup into beat 3, 4, or the "1"
};

/** Spice voices loose enough to place a second hit from their set (ornament feel). */
const SPICE_FX_ORNAMENT = new Set<SoundId>(["hatFill", "tomRun", "whoosh", "revHat"]);

/**
 * Extra crowding weight a backbeat (snare/clap/…) column carries when a spice FX
 * chooses its onset. A backbeat's mid transient fuses with an FX far more audibly
 * than a kick or hat does (two claps read as one muddy hit), so this is large
 * enough to dominate any realistic non-backbeat stack — the FX only doubles a
 * snare when every one of its curated onsets already has one.
 */
const FX_BACKBEAT_WEIGHT = 8;

/** True if this sound uses the daily spice-FX placer instead of role placement. */
export function isSpiceFx(id: SoundId): boolean {
  return SPICE_FX_ONSETS[id] !== undefined;
}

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
  // Map a position on a canonical 16-step bar to this grid, so genre figures can
  // be written in familiar 16th-note terms and still scale to 4/8-step levels.
  const at = (p16: number) => Math.round((p16 / 16) * steps);
  const wide = steps >= 16; // 16th-note detail only reads on the full grid

  switch (role) {
    case "kick": {
      set(arr, 0); // groove anchor: kick always lands on beat 1
      if (genre === "house" || genre === "techno") {
        for (let i = 0; i < steps; i += b) set(arr, i); // rigid four-on-the-floor
      } else if (genre === "disco") {
        for (let i = 0; i < steps; i += b) set(arr, i); // four-on-the-floor
        if (wide) maybe(arr, at(14), 0.5, rng); // disco "push": pickup kick on the & of 4
      } else if (genre === "boombap") {
        // boom-bap bounce: the off-grid kick around beat 3 is the signature, with
        // an extra pickup before the backbeat.
        maybe(arr, b * 2 + e, 0.7, rng); // the "and of 3"
        if (wide) {
          maybe(arr, at(6), 0.45, rng); // "and of 2" pickup
          maybe(arr, b * 3, 0.25, rng);
        }
      } else if (genre === "trap") {
        maybe(arr, e * 3, 0.6, rng);
        maybe(arr, b * 2 + e, 0.5, rng);
        maybe(arr, b * 3, 0.4, rng);
        if (wide) maybe(arr, at(13), 0.3, rng); // 808-style ghost kick
      } else if (genre === "drill") {
        // drill: trap-adjacent but darker — the kick slides with the 808 around
        // beat 3 and pushes into the "a of 4".
        maybe(arr, b * 2 + e, 0.6, rng); // the "and of 3"
        maybe(arr, b * 3, 0.45, rng); // beat 4
        if (wide) maybe(arr, at(13), 0.35, rng); // sliding ghost kick on the "a of 4"
      } else if (genre === "dnb") {
        // breakbeat two-step: the kick on the "and of 3" is what makes it a break.
        set(arr, b * 2 + e);
        if (wide) maybe(arr, b + e, 0.3, rng);
      } else {
        // disco/house/techno are handled above; any other genre gets a driving
        // 1 & 3 with an optional offbeat pickup.
        set(arr, b * 2);
        maybe(arr, b * 2 + e, 0.4, rng);
      }
      break;
    }

    case "backbeat": {
      if (genre === "trap" || genre === "drill") {
        set(arr, b * 2); // half-time snare/clap on beat 3
        maybe(arr, b * 3 + e, 0.2, rng); // optional displaced ghost
      } else if (genre === "dnb") {
        // amen-style break: 2 & 4 with a displaced ghost snare for the broken feel.
        set(arr, b);
        set(arr, b * 3);
        if (wide) {
          maybe(arr, at(7), 0.5, rng); // ghost "a of 2"
          maybe(arr, b * 2 + e, 0.4, rng); // "and of 3"
        }
      } else {
        // boom bap / disco / house / techno: hard backbeat on 2 & 4.
        set(arr, b); // beat 2
        set(arr, b * 3); // beat 4
        if (genre === "disco" && wide) maybe(arr, at(15), 0.3, rng); // disco snare pickup
      }
      break;
    }

    case "keepTime": {
      if (genre === "techno" && wide) {
        // relentless straight sixteenths — the hypnotic techno engine.
        for (let i = 0; i < steps; i++) set(arr, i);
      } else {
        for (let i = 0; i < steps; i += e) set(arr, i); // steady eighths
      }
      if (
        (genre === "trap" || genre === "drill" || genre === "dnb") &&
        wide &&
        rng() < 0.6
      ) {
        // hi-hat roll: fill one random beat with 16ths (trap/drill/dnb fast feel)
        const rollStart = Math.floor(rng() * 4) * b;
        for (let i = rollStart; i < rollStart + b; i++) set(arr, i);
      }
      if (genre === "house" && wide) {
        // pumping house feel: thin some on-beat hats so the offbeats lead.
        for (let i = 0; i < steps; i += b) if (rng() < 0.4) set(arr, i, false);
        if (requirePresence && !arr.some(Boolean)) set(arr, e);
      }
      if (genre === "disco" && wide) {
        // busy live disco hats: sprinkle a few sixteenths between the eighths.
        for (let i = 1; i < steps; i += 2) maybe(arr, i, 0.25, rng);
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
      if (genre === "house" || genre === "disco") {
        for (let i = e; i < steps; i += b) set(arr, i); // open hat on every offbeat
      } else if (genre === "techno") {
        // sparser, minimal: open hat only on the offbeats of beats 2 & 4.
        if (wide) {
          set(arr, at(6));
          set(arr, at(14));
        } else {
          for (let i = e; i < steps; i += b) set(arr, i);
        }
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
        (genre === "trap" ||
          genre === "drill" ||
          genre === "techno" ||
          genre === "dnb") &&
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

    case "bass": {
      set(arr, 0); // root anchor on beat 1 (pitch comes from the melody resolver)
      if (genre === "house" || genre === "disco") {
        // the classic offbeat bassline that bounces between four-floor kicks.
        for (let i = e; i < steps; i += b) set(arr, i);
      } else if (genre === "techno") {
        for (let i = e; i < steps; i += b) maybe(arr, i, 0.7, rng);
      } else if (genre === "trap") {
        maybe(arr, b * 2 + e, 0.6, rng);
        maybe(arr, b * 3, 0.3, rng);
        if (wide) maybe(arr, at(11), 0.4, rng);
      } else if (genre === "dnb") {
        set(arr, b * 2 + e); // two-step bass, tracking the break kick
        maybe(arr, b * 3, 0.3, rng);
      } else if (genre === "drill") {
        // drill bass tracks the sliding 808 around beats 3-4.
        maybe(arr, b * 2 + e, 0.6, rng);
        maybe(arr, b * 3, 0.3, rng);
      } else {
        // boombap: root on 1 (& sometimes 3) with movement.
        maybe(arr, b * 2, 0.6, rng);
        const offs: number[] = [];
        for (let i = e; i < steps; i += b) offs.push(i);
        shuffle(offs, rng);
        const cap = Math.round(offs.length * 0.4 * density);
        for (let k = 0; k < cap; k++) set(arr, offs[k]);
      }
      break;
    }

    case "stab": {
      if (genre === "house" || genre === "disco") {
        // the house/disco chord stab on the offbeat ("&").
        set(arr, e);
        for (let i = e + b; i < steps; i += b) maybe(arr, i, 0.7, rng);
      } else {
        // pad-like: root on beat 1, sometimes beat 3.
        set(arr, 0);
        maybe(arr, b * 2, 0.6, rng);
      }
      break;
    }

    case "lead": {
      set(arr, 0); // start the phrase on beat 1
      for (const s of [b, b * 2, b * 3]) maybe(arr, s, 0.5, rng); // chord tones on beats
      // a melodic line: offbeat eighths, plus 16ths for the busier genres.
      const cand: number[] = [];
      for (let i = e; i < steps; i += e) if (i % b !== 0) cand.push(i);
      if (wide && (genre === "trap" || genre === "drill" || genre === "dnb"))
        for (let i = 1; i < steps; i += 2) if (!cand.includes(i)) cand.push(i);
      shuffle(cand, rng);
      const cap = Math.max(1, Math.round(cand.length * 0.5 * density));
      for (let k = 0; k < cap; k++) set(arr, cand[k]);
      break;
    }

    case "ride": {
      set(arr, 0); // bar-start ping anchor
      for (let i = 0; i < steps; i += b) set(arr, i); // steady quarter-note ride
      if (density >= 0.7) {
        // Busy ride fills in the offbeat eighths for a "ting-a-ting" shimmer.
        for (let i = e; i < steps; i += b) maybe(arr, i, 0.7, rng);
      }
      if (genre === "boombap") {
        // Swung feel: drop the occasional offbeat so the ride lopes, not marches.
        for (let i = e; i < steps; i += b) if (rng() < 0.3) set(arr, i, false);
      }
      break;
    }

    case "clave": {
      // Son clave: the signature 3-2 wood-block figure as a latin accent,
      // scaled to the grid. Positions are defined on a 16-step bar.
      const sonClave16 = [0, 3, 6, 10, 12];
      const figure = sonClave16;
      for (const p of figure) {
        const i = Math.round((p / 16) * steps);
        // Lower-density (non-signature) claves keep only the strong anchor hits.
        if (density >= 0.5 || p === 0 || p === 6) set(arr, i);
      }
      break;
    }

    case "sub": {
      set(arr, 0); // the sub always anchors the low end on beat 1
      if (genre === "trap") {
        // 808 glide: the sub follows the kick's syncopation into beat 3.
        maybe(arr, b * 2 + e, 0.6, rng);
        if (wide) maybe(arr, at(11), 0.4, rng);
      } else if (genre === "drill") {
        // drill's signature sliding 808: busier than trap, moving across beats 3-4.
        maybe(arr, b * 2 + e, 0.7, rng);
        maybe(arr, b * 3, 0.4, rng);
        if (wide) maybe(arr, at(11), 0.5, rng);
      } else if (genre === "dnb") {
        set(arr, b * 2 + e); // tracks the two-step kick
      } else if (
        genre === "house" ||
        genre === "techno" ||
        genre === "disco"
      ) {
        set(arr, b * 2); // a low root under the kick on 1 & 3
      } else {
        // boombap: a simple low anchor on 1, sometimes 3.
        maybe(arr, b * 2, 0.5, rng);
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
 * Snap every hit in a span-N lane down to its onset (a multiple of N), dropping
 * any onset whose footprint would run past the grid. The Sequencer only fires a
 * span hit on a multiple of the span and the Grid reads the note off that onset,
 * so an unsnapped hit (e.g. a scattered offbeat from placeRole) is invisible and
 * silent — this guarantees every span note actually renders and plays.
 */
function snapSpanLane(lane: boolean[], span: number): boolean[] {
  if (span <= 1) return lane;
  const out = row(lane.length);
  for (let i = 0; i < lane.length; i++) {
    if (!lane[i]) continue;
    const onset = Math.floor(i / span) * span;
    if (onset + span <= lane.length) out[onset] = true;
  }
  return out;
}

/**
 * Place a daily spice-FX voice from its curated onset set (SPICE_FX_ONSETS): map
 * each 16-step reference onset onto the grid, snap it to a valid span onset, then
 * pick the least-crowded of those valid homes so the FX gets air to speak rather
 * than fusing onto an already-occupied beat — e.g. an Impact stacking on the
 * backbeat reads as one muddy clap, not a section marker. `occ[i]` is how many
 * other voices already hit step i; ties among equally-free onsets break by seed,
 * so the position still varies day to day. For the ornament voices we sometimes
 * add a second hit (the next-least-crowded onset). Always yields at least one hit.
 */
function placeFxLane(
  id: SoundId,
  steps: number,
  rng: Rng,
  occ?: number[]
): boolean[] {
  const arr = row(steps);
  const span = spanOf(id);
  const candidates = Array.from(
    new Set(
      (SPICE_FX_ONSETS[id] ?? [])
        .map((p16) => Math.floor(Math.round((p16 / 16) * steps) / span) * span)
        .filter((s) => s >= 0 && s + span <= steps)
    )
  );
  if (candidates.length === 0) {
    set(arr, Math.max(0, Math.floor((steps - span) / span) * span)); // safety: bar-end
    return arr;
  }
  // Sum occupancy across the whole span footprint so a fill weighs its full reach.
  const crowd = (onset: number): number => {
    if (!occ) return 0;
    let c = 0;
    for (let k = 0; k < span; k++) c += occ[onset + k] ?? 0;
    return c;
  };
  // Shuffle first (seeded), then a stable sort by crowding → least-crowded onset
  // wins, with the seeded order breaking ties within a crowding tier.
  shuffle(candidates, rng);
  candidates.sort((a, b) => crowd(a) - crowd(b));
  set(arr, candidates[0]);
  if (SPICE_FX_ORNAMENT.has(id) && candidates.length > 1 && rng() < 0.35) {
    set(arr, candidates[1]);
  }
  return arr;
}

/**
 * Daily target pattern: every kit sound must appear at least once. Ordinary voices
 * use requirePresence inside placeRole so anchors are baked into generation; the
 * fill/build/sweep spice voices use their bespoke placer (placeFxLane) instead, and
 * any remaining span voice (e.g. a span-2 brush) is snapped to valid onsets.
 */
export function generateDailyPattern(
  seed: number,
  genre: Genre,
  steps: number,
  sounds: SoundId[]
): Pattern {
  const rng = mulberry32(seed);
  const pattern: Pattern = {};
  // Two passes: place the ordinary role voices first, then the spice FX last so
  // placeFxLane can see the occupied columns and steer clear of them (avoids an
  // FX fusing onto an existing hit — e.g. Impact landing on the backbeat).
  const fxIds: SoundId[] = [];
  for (const id of sounds) {
    if (isSpiceFx(id)) {
      fxIds.push(id);
      continue;
    }
    const lane = placeRole(
      SOUND_ROLE[id],
      genre,
      steps,
      rng,
      SOUND_DENSITY[id],
      true
    );
    pattern[id] = snapSpanLane(lane, spanOf(id));
  }
  // Weighted occupancy: a backbeat column counts much heavier so a transient FX
  // avoids fusing onto the snare/clap (see FX_BACKBEAT_WEIGHT) before it avoids a
  // mere kick/hat stack.
  const occ = new Array<number>(steps).fill(0);
  for (const id of Object.keys(pattern) as SoundId[]) {
    const w = SOUND_ROLE[id] === "backbeat" ? 1 + FX_BACKBEAT_WEIGHT : 1;
    pattern[id]!.forEach((on, i) => {
      if (on) occ[i] += w;
    });
  }
  for (const id of fxIds) {
    const lane = placeFxLane(id, steps, rng, occ);
    pattern[id] = lane;
    // Fold this FX into occupancy so a second (rare) FX also steers clear.
    lane.forEach((on, i) => {
      if (on) occ[i]++;
    });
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

/**
 * Per-step probability that this sound lands on each step in the given genre,
 * estimated by sampling placeRole over a fixed set of seeds. This is how the
 * versus quality grader (game/quality.ts) reads placeRole's genre rules without
 * duplicating them: the expectation grid stays correct if placeRole is tuned.
 * Deterministic (fixed "groovle-quality-*" seed namespace) and memoized.
 */
const EXPECTATION_SAMPLES = 32;
const expectationCache = new Map<string, number[]>();

export function roleExpectation(
  id: SoundId,
  genre: Genre,
  steps: number
): number[] {
  const key = `${genre}|${id}|${steps}`;
  const cached = expectationCache.get(key);
  if (cached) return cached;
  const sum = new Array<number>(steps).fill(0);
  for (let k = 0; k < EXPECTATION_SAMPLES; k++) {
    const rng = mulberry32(hashString(`groovle-quality-${genre}-${id}-${k}`));
    const arr = placeRole(SOUND_ROLE[id], genre, steps, rng, SOUND_DENSITY[id]);
    for (let i = 0; i < steps; i++) if (arr[i]) sum[i] += 1;
  }
  const mean = sum.map((n) => n / EXPECTATION_SAMPLES);
  expectationCache.set(key, mean);
  return mean;
}

export { SOUND_ROLE, SOUND_DENSITY };
