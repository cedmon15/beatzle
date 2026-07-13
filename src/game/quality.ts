import type { Pattern, Role, SoundId } from "../types.js";
import { SOUND_DENSITY, SOUND_ROLE } from "./generator.js";
import { barsForSteps } from "./grid.js";

// Standalone beat-quality grader for versus matches: scores a pattern on its
// own musical merits (there is no target to match, and no genre — versus is
// genre-free). Everything here is universal groove theory: a kick anchors the
// downbeats, a backbeat lands on 2 & 4, something keeps steady time, hits sit in
// a syncopation sweet spot, the kit gets used, and the busyness stays sane.
//
// Bar-aware: the versus grid is two bars (32 steps), so beat/backbeat positions
// are computed per bar rather than assuming the whole grid is one 4-beat bar.
//
// Deterministic and pure: no RNG, no Date, no genre. The server computes the
// authoritative score once at submit time and stores it in the room, so both
// players always see identical numbers.

export type QualityComponentKey =
  | "foundation"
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
   * Max points achievable per component with this kit. Differs from the raw
   * weights only when the kit lacks a role a sub-score needs (possible in
   * draft mode: no kick-role sound → the kick-anchor and low-end points are
   * excluded rather than auto-lost). total = 100 × Σearned / Σmax.
   */
  max: Record<QualityComponentKey, number>;
}

export const COMPONENT_LABELS: Record<QualityComponentKey, string> = {
  foundation: "Foundation",
  timekeeping: "Timekeeping",
  groove: "Groove",
  density: "Density",
  coverage: "Kit usage",
};

/** One plain-language line per category, shown to players on the result screen. */
export const COMPONENT_HELP: Record<QualityComponentKey, string> = {
  foundation: "A kick on the downbeats and a snare/clap on beats 2 & 4 — the backbone.",
  timekeeping: "Something holds a steady pulse (hats, shaker or ride).",
  groove: "Off-beat accents give it swing — without every row turning to mush.",
  density: "The right number of hits: not too sparse, not a wall of sound.",
  coverage: "You put every sound in your kit to use.",
};

const WEIGHTS: Record<QualityComponentKey, number> = {
  foundation: 30, // kick anchor 12 + backbeat 12 + low-end pulse 6
  timekeeping: 20,
  groove: 20, // no degenerate full rows 10 + syncopation sweet spot 10
  density: 15,
  coverage: 15,
};

const TIMEKEEPER_ROLES: readonly Role[] = ["keepTime", "ride", "accent"];

/**
 * Genre-free expected fill (fraction of steps a role hits) at SOUND_DENSITY 1.
 * Modulated per-sound by SOUND_DENSITY so a busy hat and a sparse shaker in the
 * same role read differently. Only the density band uses this — foundation and
 * timekeeping key off actual beat positions, not a fill target.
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

  // Musical positions, tiled across every bar.
  const downbeats: number[] = [];
  const backbeats: number[] = [];
  const beats: number[] = [];
  for (let bar = 0; bar < bars; bar++) {
    const base = bar * perBar;
    downbeats.push(base);
    for (let k = 0; k < 4; k++) beats.push(base + k * perBeat);
    backbeats.push(base + perBeat, base + 3 * perBeat); // beats 2 & 4
  }

  const rowOf = (id: SoundId): boolean[] => pattern[id] ?? [];
  const lanesOf = (role: Role): SoundId[] =>
    kit.filter((id) => SOUND_ROLE[id] === role);
  const kickLanes = lanesOf("kick");
  const backbeatLanes = lanesOf("backbeat");
  const totalHits = kit.reduce((n, id) => n + hitCount(rowOf(id)), 0);

  const zeroComponents: Record<QualityComponentKey, number> = {
    foundation: 0,
    timekeeping: 0,
    groove: 0,
    density: 0,
    coverage: 0,
  };
  const maxFor = (foundationMax: number): Record<QualityComponentKey, number> => ({
    ...WEIGHTS,
    foundation: foundationMax,
  });

  // A silent grid is not a beat: short-circuit to zero rather than letting the
  // density band hand out sympathy points.
  if (totalHits === 0) {
    return {
      total: 0,
      components: zeroComponents,
      max: maxFor(
        (kickLanes.length > 0 ? 18 : 0) + (backbeatLanes.length > 0 ? 12 : 0)
      ),
    };
  }

  // ---- Foundation (kick anchor 12 + backbeat 12 + low-end 6) ----
  let kickAnchor = 0;
  let lowEnd = 0;
  if (kickLanes.length > 0) {
    const kickAt = (s: number) => kickLanes.some((id) => rowOf(id)[s]);
    const anchored = kickAt(0);
    const kickHits = kickLanes.reduce((n, id) => n + hitCount(rowOf(id)), 0);
    const present = kickHits > 0;
    const barDownbeatsHit = downbeats.filter(kickAt).length;
    // Base credit for anchoring beat 1, plus reward for covering each bar's
    // downbeat so a 2-bar grid isn't carried by the first hit alone.
    kickAnchor = present
      ? (anchored ? 8 : 3) + 4 * (barDownbeatsHit / bars)
      : 0;

    // Groove-band pulse: ~2–5 kicks a bar reads as a pulse; 1 or 6+ is thin/busy.
    const kicksPerBar = kickHits / bars;
    lowEnd =
      kicksPerBar >= 2 && kicksPerBar <= 5
        ? 6
        : kicksPerBar >= 1 && kicksPerBar <= 7
          ? 2.5
          : 0;
  }

  let backbeat = 0;
  if (backbeatLanes.length > 0) {
    const hitAt = (s: number) => backbeatLanes.some((id) => rowOf(id)[s]);
    const landed = backbeats.filter(hitAt).length;
    backbeat = 12 * (landed / backbeats.length);
    // Penalize backbeats parked on downbeat quarters that aren't the figure
    // (the "snare on 1" smell): −2 per stray quarter-note hit, floor 0.
    const strays = beats.filter((s) => !backbeats.includes(s));
    for (const s of strays) if (hitAt(s)) backbeat -= 2;
    backbeat = Math.max(0, backbeat);
  }

  const foundation = kickAnchor + backbeat + lowEnd;
  // Sub-scores a kit without the needed role can't earn are excluded from max.
  const foundationMax =
    (kickLanes.length > 0 ? 18 : 0) + (backbeatLanes.length > 0 ? 12 : 0);

  // ---- Timekeeping (20): someone has to hold the pulse ----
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
    const laneScore = 20 * (eighthsHit / eighthSlots) * (0.5 + 0.5 * aligned);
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

  // ---- Groove (20): no degenerate rows + syncopation sweet spot ----
  let noDegenerate = 10;
  for (const id of kit) {
    if (SOUND_ROLE[id] === "keepTime") continue;
    if (steps > 0 && hitCount(rowOf(id)) === steps) noDegenerate -= 5;
  }
  noDegenerate = Math.max(0, noDegenerate);

  let syncopation = 0;
  if (totalHits > 0) {
    let off = 0;
    for (const id of kit) {
      const row = rowOf(id);
      for (let i = 0; i < steps; i++) if (row[i] && i % perBeat !== 0) off++;
    }
    const r = off / totalHits;
    if (r < 0.15) syncopation = 10 * (r / 0.15);
    else if (r <= 0.6) syncopation = 10;
    else if (r < 0.85) syncopation = 10 * ((0.85 - r) / 0.25);
  }
  const groove = noDegenerate + syncopation;

  const components: Record<QualityComponentKey, number> = {
    foundation: round1(foundation),
    timekeeping: round1(timekeeping),
    groove: round1(groove),
    density: round1(density),
    coverage: round1(coverage),
  };
  const max = maxFor(foundationMax);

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
 * a dead heat. Tie-break chain: total → foundation → density. The final
 * earlier-submit tie-break lives with the caller (it needs submittedAt).
 */
export function compareQuality(
  a: QualityBreakdown,
  b: QualityBreakdown
): -1 | 0 | 1 {
  if (a.total !== b.total) return a.total > b.total ? -1 : 1;
  if (a.components.foundation !== b.components.foundation) {
    return a.components.foundation > b.components.foundation ? -1 : 1;
  }
  if (a.components.density !== b.components.density) {
    return a.components.density > b.components.density ? -1 : 1;
  }
  return 0;
}
