import type { Pattern, Role, SoundId } from "../types.js";
import { SOUND_DENSITY, SOUND_ROLE } from "./generator.js";
import { barsForSteps } from "./grid.js";

// Standalone beat-quality grader for versus matches: scores a pattern on its
// own musical merits (there is no target to match, and no genre — versus is
// genre-free). Categories reward a recognizable idea (Identity), steady pulse,
// swing without mush, sane density, and kit usage — not a prescribed kick/snare
// template, so experimental beats can still grade well.
//
// Phrase-aware: Identity compares the two halves of the grid (bar vs bar on
// 32 steps, or half-bar vs half-bar on a single 16-step bar) so a repeating or
// answering motif reads as identity regardless of which voices carry it.
//
// Deterministic and pure: no RNG, no Date, no genre. The server computes the
// authoritative score once at submit time and stores it in the room, so both
// players always see identical numbers.

/**
 * Wire key kept as `foundation` so Redis rooms graded before the Identity
 * rename and e2e mocks stay valid; player-facing copy uses COMPONENT_LABELS.
 */
export type QualityComponentKey =
  | "foundation"
  | "vibe"
  | "timekeeping"
  | "groove"
  | "density"
  | "coverage";

export interface QualityBreakdown {
  /** 0–100, rescaled to what this kit can achieve (see achievable max). */
  total: number;
  /** Raw points earned per component. */
  components: Record<QualityComponentKey, number>;
  /**
   * Max points achievable per component with this kit. Identity always uses
   * its full weight (role-agnostic); other bands may still zero out only via
   * the silent-grid short-circuit. total = 100 × Σearned / Σmax.
   */
  max: Record<QualityComponentKey, number>;
}

export const COMPONENT_LABELS: Record<QualityComponentKey, string> = {
  foundation: "Identity",
  vibe: "Vibe",
  timekeeping: "Timekeeping",
  groove: "Groove",
  density: "Density",
  coverage: "Kit usage",
};

/** One plain-language line per category, shown to players on the result screen. */
export const COMPONENT_HELP: Record<QualityComponentKey, string> = {
  foundation:
    "A recognizable idea runs through the beat",
  vibe: "The parts sound good together, with contrast, space and moments of impact.",
  timekeeping: "Something holds a steady pulse.",
  groove: "Off-beat accents give it swing.",
  density: "The right number of hits: not too sparse, not a wall of sound.",
  coverage: "You put every sound in your kit to use.",
};

const WEIGHTS: Record<QualityComponentKey, number> = {
  foundation: 25, // Identity: recurrence + transfer + motif clarity
  vibe: 15, // voice balance 5 + interplay 5 + phrase contrast 5
  timekeeping: 15,
  groove: 15, // breathing room 5 + syncopation sweet spot 10
  density: 15,
  coverage: 15,
};

const TIMEKEEPER_ROLES: readonly Role[] = ["keepTime", "ride", "accent"];

/**
 * Genre-free expected fill (fraction of steps a role hits) at SOUND_DENSITY 1.
 * Modulated per-sound by SOUND_DENSITY so a busy hat and a sparse shaker in the
 * same role read differently. Only the density band uses this — Identity and
 * timekeeping key off phrase shape / beat positions, not a fill target.
 */
const ROLE_TARGET_FILL: Record<Role, number> = {
  kick: 0.2,
  backbeat: 0.14,
  keepTime: 0.55,
  accent: 0.18,
  perc: 0.18,
  cymbal: 0.1,
  ride: 0.6,
  bass: 0.35,
  stab: 0.25,
  lead: 0.4,
  sub: 0.3,
  clave: 0.25,
};

/**
 * Tempo the base density targets assume. A beat played faster than this wants
 * fewer hits (events arrive quicker, so a packed grid muddies sooner); slower
 * than this it can carry more. `tempoFill` scales the density expectations and
 * the wall-of-sound thresholds so a beat is judged by whether its busyness
 * *works at the tempo the player chose* — pick a tempo that suits your beat and
 * you score better, mismatch it and you don't.
 */
const REF_BPM = 110;

function tempoFill(bpm: number): number {
  return clamp(REF_BPM / Math.max(1, bpm), 0.6, 1.6);
}

function hitCount(row: boolean[] | undefined): number {
  if (!row) return 0;
  let n = 0;
  for (const b of row) if (b) n++;
  return n;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Onset steps inside one phrase half (relative 0..phraseLen-1). */
function phraseOnsets(
  row: boolean[],
  phraseLen: number,
  phraseIndex: number
): number[] {
  const out: number[] = [];
  const base = phraseIndex * phraseLen;
  for (let i = 0; i < phraseLen; i++) {
    if (row[base + i]) out.push(i);
  }
  return out;
}

/** Jaccard similarity of two onset sets; empty∩empty counts as no idea (0). */
function onsetJaccard(a: number[], b: number[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  const setB = new Set(b);
  let inter = 0;
  for (const x of a) if (setB.has(x)) inter++;
  const union = a.length + b.length - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * How "motif-like" a phrase half is: sparse one-shots and full carpets read
 * weak; a handful of placed hits read like an idea. Used so Identity doesn't
 * reward blank/noise halves even when Jaccard is undefined.
 */
function motifClarity(onsets: number[], phraseLen: number): number {
  const n = onsets.length;
  if (n < 2) return n === 1 ? 0.25 : 0;
  if (n >= phraseLen) return 0.15;
  // Sweet spot ~2–40% of the phrase filled (e.g. 2–6 hits on a 16-step bar).
  const fill = n / phraseLen;
  if (fill >= 0.12 && fill <= 0.45) return 1;
  if (fill < 0.12) return 0.55 + 0.45 * (fill / 0.12);
  if (fill <= 0.7) return 1 - 0.55 * ((fill - 0.45) / 0.25);
  return 0.3;
}

/**
 * Identity (25): role-agnostic phrase analysis. Recurrence rewards the same
 * voice carrying a repeating/varied idea; transfer rewards answering the idea
 * on a different voice; clarity rewards that the idea isn't empty or a carpet.
 * Experimental perc-only motifs can max this — no kick/snare required.
 */
function scoreIdentity(
  pattern: Pattern,
  kit: SoundId[],
  steps: number
): number {
  if (steps < 2 || kit.length === 0) return 0;

  const bars = barsForSteps(steps);
  // Two bars → bar-vs-bar; single bar → first half vs second half.
  const phraseLen =
    bars >= 2
      ? Math.max(1, Math.round(steps / bars))
      : Math.max(1, Math.floor(steps / 2));
  if (phraseLen * 2 > steps) return 0;

  const rows = kit.map((id) => pattern[id] ?? []);
  const phrases = rows.map((row) => [
    phraseOnsets(row, phraseLen, 0),
    phraseOnsets(row, phraseLen, 1),
  ]);

  // ---- Recurrence (13): best same-lane phrase similarity ----
  let bestRecurrence = 0;
  for (const [a, b] of phrases) {
    if (a.length === 0 && b.length === 0) continue;
    const sim = onsetJaccard(a, b);
    // Controlled variation still counts as "the same idea" — soft-floor mid scores.
    const shaped = sim >= 0.35 ? 0.55 + 0.45 * sim : sim;
    const clarity = Math.max(
      motifClarity(a, phraseLen),
      motifClarity(b, phraseLen)
    );
    bestRecurrence = Math.max(bestRecurrence, shaped * clarity);
  }
  const recurrence = 13 * bestRecurrence;

  // ---- Transfer / answer (7): motif moves to another voice across phrases ----
  let bestTransfer = 0;
  for (let i = 0; i < kit.length; i++) {
    for (let j = 0; j < kit.length; j++) {
      if (i === j) continue;
      const a = phrases[i]![0]!;
      const b = phrases[j]![1]!;
      if (a.length === 0 || b.length === 0) continue;
      const sim = onsetJaccard(a, b);
      const clarity = Math.min(
        motifClarity(a, phraseLen),
        motifClarity(b, phraseLen)
      );
      bestTransfer = Math.max(bestTransfer, sim * clarity);
    }
  }
  const transfer = 7 * bestTransfer;

  // ---- Clarity (5): strongest motif half across the kit ----
  let bestClarity = 0;
  for (const [a, b] of phrases) {
    bestClarity = Math.max(
      bestClarity,
      motifClarity(a, phraseLen),
      motifClarity(b, phraseLen)
    );
  }
  const clarityPts = 5 * bestClarity;

  return clamp(recurrence + transfer + clarityPts, 0, 25);
}

/**
 * Vibe (15): a deliberately broad "does it sound good together?" proxy.
 * The server cannot render Web Audio, so this judges arrangement relationships
 * callers can reproduce exactly: balanced voices, solo/layered interplay, and
 * enough phrase contrast to feel alive without becoming a disconnected reset.
 */
function scoreVibe(pattern: Pattern, kit: SoundId[], steps: number): number {
  if (steps < 2 || kit.length === 0) return 0;

  const counts = kit.map((id) => hitCount(pattern[id]));
  const activeCounts = counts.filter((n) => n > 0);
  const total = activeCounts.reduce((sum, n) => sum + n, 0);
  if (total === 0) return 0;

  // Voice balance (5): leave room for a lead voice, but avoid one lane drowning
  // out the entire arrangement. A solo idea still receives partial credit.
  const dominantShare = Math.max(...activeCounts) / total;
  const balance =
    activeCounts.length === 1
      ? 1.5
      : 5 * clamp((0.9 - dominantShare) / 0.45, 0, 1);

  // Interplay (5): reward some impact moments where parts meet, without making
  // every occupied step a pile-up. All-solo patterns retain neutral credit.
  let occupied = 0;
  let layered = 0;
  for (let step = 0; step < steps; step++) {
    let voices = 0;
    for (const id of kit) if (pattern[id]?.[step]) voices++;
    if (voices > 0) occupied++;
    if (voices > 1) layered++;
  }
  const layeredShare = occupied > 0 ? layered / occupied : 0;
  const interplay =
    layeredShare <= 0.2
      ? 2.5 + 12.5 * layeredShare
      : layeredShare <= 0.5
        ? 5
        : 5 * clamp(1 - (layeredShare - 0.5) / 0.5, 0, 1);

  // Phrase contrast (5): exact loops can vibe, but a small change in energy
  // between halves gets the full score; a near-total reset sounds disconnected.
  const split = Math.floor(steps / 2);
  let firstHits = 0;
  let secondHits = 0;
  for (const id of kit) {
    const row = pattern[id] ?? [];
    for (let step = 0; step < steps; step++) {
      if (!row[step]) continue;
      if (step < split) firstHits++;
      else secondHits++;
    }
  }
  const phraseDifference =
    firstHits + secondHits > 0
      ? Math.abs(firstHits - secondHits) / (firstHits + secondHits)
      : 1;
  const contrast =
    phraseDifference <= 0.08
      ? 3.5 + (1.5 * phraseDifference) / 0.08
      : phraseDifference <= 0.35
        ? 5
        : 5 * clamp(1 - (phraseDifference - 0.35) / 0.65, 0, 1);

  return clamp(balance + interplay + contrast, 0, 15);
}

export function qualityScore(
  pattern: Pattern,
  kit: SoundId[],
  steps: number,
  bpm: number
): QualityBreakdown {
  const tempo = tempoFill(bpm);
  const bars = barsForSteps(steps);
  const perBar = Math.max(1, Math.round(steps / bars)); // 16
  const perBeat = Math.max(1, Math.round(perBar / 4)); // one beat (4 at 16 & 32)
  const e = Math.max(1, Math.round(perBeat / 2)); // one eighth
  const eighthSlots = Math.ceil(steps / e);

  const rowOf = (id: SoundId): boolean[] => pattern[id] ?? [];
  const totalHits = kit.reduce((n, id) => n + hitCount(rowOf(id)), 0);

  const zeroComponents: Record<QualityComponentKey, number> = {
    foundation: 0,
    vibe: 0,
    timekeeping: 0,
    groove: 0,
    density: 0,
    coverage: 0,
  };

  // A silent grid is not a beat: short-circuit to zero rather than letting the
  // density band hand out sympathy points.
  if (totalHits === 0) {
    return {
      total: 0,
      components: zeroComponents,
      max: { ...WEIGHTS },
    };
  }

  // ---- Identity (25): recognizable idea — wire key still `foundation` ----
  const identity = scoreIdentity(pattern, kit, steps);

  // ---- Vibe (15): broad arrangement chemistry rather than a fixed template ----
  const vibe = scoreVibe(pattern, kit, steps);

  // ---- Timekeeping (15): someone has to hold the pulse ----
  const tkCandidates = kit.filter((id) =>
    TIMEKEEPER_ROLES.includes(SOUND_ROLE[id])
  );
  const tkLanes = tkCandidates.length > 0 ? tkCandidates : kit;
  let timekeeping = 0;
  for (const id of tkLanes) {
    const row = rowOf(id);
    const hits = hitCount(row);
    if (hits === 0) continue;
    let eighthsHit = 0;
    let offGrid = 0;
    for (let i = 0; i < steps; i++) {
      if (!row[i]) continue;
      if (i % e === 0) eighthsHit++;
      else offGrid++;
    }
    // A deliberate 16th-note carpet (techno-style hats) is legit timekeeping, so
    // a dense lane counts its off-eighth hits as aligned.
    const aligned = hits >= 0.75 * steps ? 1 : (hits - offGrid) / hits;
    const laneScore = 15 * (eighthsHit / eighthSlots) * (0.5 + 0.5 * aligned);
    timekeeping = Math.max(timekeeping, laneScore);
  }

  // ---- Density (15): each lane near its tempo-appropriate busyness ----
  let densityNum = 0;
  let densityDen = 0;
  for (const id of kit) {
    // Expected hits scale with tempo: fewer are ideal fast, more are fine slow.
    const H = ROLE_TARGET_FILL[SOUND_ROLE[id]] * SOUND_DENSITY[id] * steps * tempo;
    const hits = hitCount(rowOf(id));
    const laneDensity = 1 - Math.min(1, Math.abs(hits - H) / Math.max(2, H));
    const w = SOUND_DENSITY[id];
    densityNum += w * laneDensity;
    densityDen += w;
  }
  let density = densityDen > 0 ? 15 * (densityNum / densityDen) : 0;
  // The "too busy" line sits lower at fast tempos, higher at slow ones.
  if (totalHits > 0.6 * tempo * kit.length * steps) density *= 0.3; // wall of sound
  else if (totalHits < kit.length) density *= 0.5; // near-empty grid

  // ---- Coverage (15): every tool you were given should speak ----
  const lanesUsed = kit.filter((id) => hitCount(rowOf(id)) > 0).length;
  const coverage = kit.length > 0 ? 15 * (lanesUsed / kit.length) : 0;

  // ---- Groove (15): intentional off-beat accents on non-pulse voices ----
  // keepTime/ride carpets (straight 8th hats) used to dominate the off-beat
  // ratio and park almost every real beat in the old [0.15, 0.6] plateau, so
  // Groove stuck at 14–15. Pulse lanes keep timekeeping; swing is judged on
  // kicks/snares/perc/melody (and falls back to the full kit if those are silent).
  let noDegenerate = 5;
  for (const id of kit) {
    const role = SOUND_ROLE[id];
    if (role === "keepTime" || role === "ride") continue;
    if (steps > 0 && hitCount(rowOf(id)) === steps) noDegenerate -= 2.5;
  }
  noDegenerate = Math.max(0, noDegenerate);

  const grooveLanes = kit.filter((id) => {
    const role = SOUND_ROLE[id];
    return role !== "keepTime" && role !== "ride";
  });
  const syncLanes = grooveLanes.some((id) => hitCount(rowOf(id)) > 0)
    ? grooveLanes
    : kit;

  let syncopation = 0;
  let syncHits = 0;
  let off = 0;
  for (const id of syncLanes) {
    const row = rowOf(id);
    for (let i = 0; i < steps; i++) {
      if (!row[i]) continue;
      syncHits++;
      if (i % perBeat !== 0) off++;
    }
  }
  if (syncHits > 0) {
    const r = off / syncHits;
    // Sweet spot ~25–60% of groove-voice hits off the quarter (boom-bap /
    // ghost-note territory). Below that is on-grid; above is mush.
    if (r < 0.12) syncopation = 10 * (r / 0.12) * 0.35;
    else if (r < 0.25) syncopation = 3.5 + 6.5 * ((r - 0.12) / 0.13);
    else if (r <= 0.6) syncopation = 10;
    else if (r < 0.85) syncopation = 10 * ((0.85 - r) / 0.25);
  }
  const groove = noDegenerate + syncopation;

  const components: Record<QualityComponentKey, number> = {
    foundation: round1(identity),
    vibe: round1(vibe),
    timekeeping: round1(timekeeping),
    groove: round1(groove),
    density: round1(density),
    coverage: round1(coverage),
  };
  const max = { ...WEIGHTS };

  let earned = Object.values(components).reduce((a, v) => a + v, 0);
  // Wall-of-sound dampener: past the fill pivot the whole score fades, not just
  // the density band (a slammed grid trivially "wins" timekeeping and coverage).
  // The pivot tracks tempo — a dense grid crosses into mush sooner when fast.
  const fillRatio = kit.length > 0 ? totalHits / (kit.length * steps) : 0;
  const fillPivot = clamp(0.6 * tempo, 0.4, 0.85);
  if (fillRatio > fillPivot) earned *= Math.max(0.4, 1 - (fillRatio - fillPivot));
  const achievableMax = Object.values(max).reduce((a, v) => a + v, 0);
  const total =
    achievableMax > 0
      ? clamp(Math.round((100 * earned) / achievableMax), 0, 100)
      : 0;

  return { total, components, max };
}

/**
 * Compare two graded beats: negative if `a` wins, positive if `b` wins, 0 for
 * a dead heat. Tie-break chain: total → Vibe → Identity (`foundation` wire
 * key) → density. The final earlier-submit tie-break lives with the caller (it
 * needs submittedAt).
 */
export function compareQuality(
  a: QualityBreakdown,
  b: QualityBreakdown
): -1 | 0 | 1 {
  if (a.total !== b.total) return a.total > b.total ? -1 : 1;
  if (a.components.vibe !== b.components.vibe) {
    return a.components.vibe > b.components.vibe ? -1 : 1;
  }
  if (a.components.foundation !== b.components.foundation) {
    return a.components.foundation > b.components.foundation ? -1 : 1;
  }
  if (a.components.density !== b.components.density) {
    return a.components.density > b.components.density ? -1 : 1;
  }
  return 0;
}
