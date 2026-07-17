import type { Genre, SoundId } from "../types";
import { mulberry32 } from "./rng";

// Pitch for the melodic voices (Bass / Stab / Lead). The grid is on/off only, so
// players never transcribe pitch — instead each melodic hit's note is a
// deterministic function of (genre, soundId, step): the genre fixes a key
// (root + scale) and each role walks a contour through that scale. Every note is
// in-scale, so any combination the player places stays consonant, while the
// choice of scale/root gives each genre a distinct tonal mood (dark minor vs
// bright major, etc.) — that's how melody carries genre identity.
//
// Seeded by the level/daily seed so the exact notes vary per puzzle while the
// genre's key stays fixed; reproducible, so the shareable target is stable.

type Scale = number[]; // semitone offsets from the root, within one octave

const MINOR: Scale = [0, 2, 3, 5, 7, 8, 10];
const MAJOR: Scale = [0, 2, 4, 5, 7, 9, 11];
const MINOR_PENT: Scale = [0, 3, 5, 7, 10];
const MAJOR_PENT: Scale = [0, 2, 4, 7, 9];
const PHRYGIAN: Scale = [0, 1, 3, 5, 7, 8, 10];

// Root frequencies (Hz) at a low reference octave; role octaves shift up from here.
const A2 = 110;
const C3 = 130.81;
const E2 = 82.41;

// Each genre's key: a root + a scale, chosen for mood.
const KEY: Record<Genre, { root: number; scale: Scale }> = {
  boombap: { root: A2, scale: MINOR_PENT }, // dusty pentatonic
  trap: { root: A2, scale: MINOR }, // moody minor
  dnb: { root: E2, scale: MINOR }, // deep, fast minor
  house: { root: A2, scale: MAJOR_PENT }, // bright, uplifting
  disco: { root: C3, scale: MAJOR }, // happy major
  techno: { root: A2, scale: PHRYGIAN }, // hypnotic, dark
  drill: { root: A2, scale: PHRYGIAN }, // dark, menacing
};

type MelodicRole = "bass" | "stab" | "lead" | "arp";

// Which melodic ids exist and the role (contour) each plays. This is what lets a
// player build a "backing track": place a bassline (Bass/Growl), a chord/pad
// (Glow/Organ), and a moving melody (Lead/Keys/Chime) and every hit sounds
// in-key. Organ rides the broken-chord "arp" contour so consecutive hits clearly
// change pitch. Unpitched / phrase-FX voices (Bell, Cowbell, Downer, etc.) are
// absent here, so the resolver returns undefined for them.
//
// Single-player voices (pluck/chord/lead) keep their original contours, so daily/
// practice/sandbox melodies are unchanged — only versus-only voices were re-routed.
const MELODIC_ROLE: Partial<Record<SoundId, MelodicRole>> = {
  pluck: "bass",
  chord: "stab",
  lead: "lead",
  reese: "bass", // second bassline flavour
  keys: "lead", // EP walking melody (was stab — now clearly pitch-moving)
  organ: "arp", // organ broken-chord arpeggio (a moving pad)
  chime: "lead", // glassy top-line melody
};

// Octaves above the genre root that each role sits in.
const ROLE_OCTAVE: Record<MelodicRole, number> = {
  bass: 0, // low bassline
  stab: 1, // mid chord
  lead: 1, // mid-low synthy pulse (re-voiced from bright top-line lead)
  arp: 1, // mid broken-chord line
};

/** Resolve a scale-degree index (may exceed scale length / be negative) to Hz. */
function noteHz(root: number, scale: Scale, octave: number, degree: number): number {
  const len = scale.length;
  const oct = octave + Math.floor(degree / len);
  const semis = scale[((degree % len) + len) % len] + 12 * oct;
  return root * Math.pow(2, semis / 12);
}

/** Scale-degree index whose semitone is closest to `semi` (e.g. the fifth, ~7). */
function degreeForSemitone(scale: Scale, semi: number): number {
  let best = 0;
  let bestDelta = Infinity;
  for (let i = 0; i < scale.length; i++) {
    const d = Math.abs(scale[i] - semi);
    if (d < bestDelta) {
      bestDelta = d;
      best = i;
    }
  }
  return best;
}

/**
 * A per-step contour of scale-degree indices for one role. Designed so any
 * subset of placed steps still reads as a musical, in-key line.
 */
function buildContour(
  role: MelodicRole,
  scale: Scale,
  steps: number,
  rng: () => number
): number[] {
  const c = new Array<number>(steps).fill(0);

  if (role === "stab") {
    // The chord voice fills in the fifth + octave itself; the contour just sets
    // the root, occasionally lifting to the fifth above for a change of colour.
    const fifth = degreeForSemitone(scale, 7);
    for (let i = 0; i < steps; i++) c[i] = i % 8 === 0 && rng() < 0.4 ? fifth : 0;
    return c;
  }

  if (role === "bass") {
    // Root on the strong beats; a fifth or octave lift on some offbeats so the
    // bassline moves without ever leaving the key.
    const fifth = degreeForSemitone(scale, 7);
    for (let i = 0; i < steps; i++) {
      if (i % 4 === 0) c[i] = 0;
      else c[i] = rng() < 0.45 ? (rng() < 0.5 ? fifth : scale.length) : 0;
    }
    return c;
  }

  if (role === "arp") {
    // Broken-chord arpeggio: cycle root -> third -> fifth -> octave, advancing
    // every step so consecutive hits always change pitch (a lively backing part
    // for Arp/Organ). Every tone is a chord tone, so it stays consonant no matter
    // which subset of steps the player fills.
    const third = degreeForSemitone(scale, 4);
    const fifth = degreeForSemitone(scale, 7);
    const tones = [0, third, fifth, scale.length]; // scale.length index = the octave
    for (let i = 0; i < steps; i++) c[i] = tones[i % tones.length];
    return c;
  }

  // lead: a stepwise melodic walk, anchored to a chord tone on each strong beat.
  const chordTones = [0, degreeForSemitone(scale, 4), degreeForSemitone(scale, 7)];
  let deg = 0;
  for (let i = 0; i < steps; i++) {
    if (i % 4 === 0) {
      deg = chordTones[Math.floor(rng() * chordTones.length)];
    } else {
      deg += rng() < 0.5 ? 1 : -1; // small stepwise move
      if (deg < 0) deg = 0;
      if (deg > scale.length + 1) deg = scale.length; // keep it from wandering too high
    }
    c[i] = deg;
  }
  return c;
}

/** A resolver: the note (Hz) a melodic sound plays on a given step, or undefined. */
export type MelodyResolver = (soundId: SoundId, step: number) => number | undefined;

/**
 * Build the melody resolver for a genre. Returns undefined for unpitched ids, so
 * the Sequencer can call it for every sound and only pitched voices (the melodic
 * Bass/Stab/Lead plus the Sub root anchor) get a note. The same resolver is used
 * for both the target and the player's grid so placements sound in the same key.
 */
export function makeMelody(genre: Genre, steps: number, seed: number): MelodyResolver {
  const key = KEY[genre];
  // One rng stream, consumed in a fixed order, so the contours are reproducible.
  const rng = mulberry32(seed ^ 0x5bd1e995);
  const contours: Record<MelodicRole, number[]> = {
    bass: buildContour("bass", key.scale, steps, rng),
    stab: buildContour("stab", key.scale, steps, rng),
    lead: buildContour("lead", key.scale, steps, rng),
    arp: buildContour("arp", key.scale, steps, rng),
  };

  return (soundId, step) => {
    // The Sub isn't a walking line — it's a fixed low root anchor. Hand it the
    // genre root one octave below the Bass so it reinforces the key everywhere
    // instead of clashing against non-A genres. The subDrop wobble bass shares that
    // root so its resonant harmonics stay in key too.
    if (soundId === "sub" || soundId === "subDrop")
      return noteHz(key.root, key.scale, -1, 0);
    const role = MELODIC_ROLE[soundId];
    if (!role) return undefined;
    const contour = contours[role];
    const deg = contour[((step % contour.length) + contour.length) % contour.length];
    return noteHz(key.root, key.scale, ROLE_OCTAVE[role], deg);
  };
}
