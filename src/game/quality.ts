import type { Genre, Pattern, Role, SoundId } from "../types.js";
import { SOUND_DENSITY, SOUND_ROLE, roleExpectation } from "./generator.js";

// Standalone beat-quality grader for versus matches: scores a pattern on its
// own musical merits (there is no target to match). The genre knowledge comes
// from roleExpectation() — a per-step hit-probability grid sampled from the
// same placeRole rules that drive generation — so the grader never duplicates
// genre rules and can't drift from them.
//
// Deterministic and pure: no RNG, no Date. The server computes the
// authoritative score once at submit time and stores it in the room, so both
// players always see identical numbers.

export type QualityComponentKey =
  | "foundation"
  | "genreFit"
  | "timekeeping"
  | "density"
  | "coverage"
  | "variety";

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
  genreFit: "Genre feel",
  timekeeping: "Timekeeping",
  density: "Density",
  coverage: "Kit usage",
  variety: "Groove",
};

const WEIGHTS: Record<QualityComponentKey, number> = {
  foundation: 25, // kick anchor 10 + backbeat 10 + low-end pulse 5
  genreFit: 25,
  timekeeping: 15,
  density: 15,
  coverage: 10,
  variety: 10, // no degenerate full rows 5 + syncopation sweet spot 5
};

const FOUR_ON_FLOOR: readonly Genre[] = ["house", "techno", "disco"];
const HALF_TIME: readonly Genre[] = ["trap", "drill"];
const TIMEKEEPER_ROLES: readonly Role[] = ["keepTime", "ride", "accent"];

/** Strong-expectation threshold: cells placeRole hits (nearly) always. */
const STRONG_CELL = 0.9;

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
  genre: Genre,
  kit: SoundId[],
  steps: number
): QualityBreakdown {
  const b = Math.max(1, Math.round(steps / 4)); // one beat
  const e = Math.max(1, Math.round(b / 2)); // one eighth
  const eighthSlots = Math.ceil(steps / e);

  const rowOf = (id: SoundId): boolean[] => pattern[id] ?? [];
  const lanesOf = (role: Role): SoundId[] =>
    kit.filter((id) => SOUND_ROLE[id] === role);
  const kickLanes = lanesOf("kick");
  const backbeatLanes = lanesOf("backbeat");
  const totalHits = kit.reduce((n, id) => n + hitCount(rowOf(id)), 0);

  const zeroComponents: Record<QualityComponentKey, number> = {
    foundation: 0,
    genreFit: 0,
    timekeeping: 0,
    density: 0,
    coverage: 0,
    variety: 0,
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
        (kickLanes.length > 0 ? 15 : 0) + (backbeatLanes.length > 0 ? 10 : 0)
      ),
    };
  }

  // ---- Foundation (kick anchor 10 + backbeat 10 + low-end 5) ----
  let kickAnchor = 0;
  let lowEnd = 0;
  if (kickLanes.length > 0) {
    const anchored = kickLanes.some((id) => rowOf(id)[0]);
    const present = kickLanes.some((id) => hitCount(rowOf(id)) > 0);
    kickAnchor = anchored ? 10 : present ? 4 : 0;

    const kickHits = kickLanes.reduce((n, id) => n + hitCount(rowOf(id)), 0);
    if (FOUR_ON_FLOOR.includes(genre)) {
      // Four-on-the-floor: credit each strong beat the kick lands on.
      const beats = [0, b, b * 2, b * 3].filter((s) =>
        kickLanes.some((id) => rowOf(id)[s])
      );
      lowEnd = 5 * (beats.length / 4);
    } else {
      // Groove band: 2–5 kick hits reads as a pulse, 1 or 6–7 is thin/busy.
      lowEnd = kickHits >= 2 && kickHits <= 5 ? 5 : kickHits >= 1 && kickHits <= 7 ? 2 : 0;
    }
  }

  let backbeat = 0;
  if (backbeatLanes.length > 0) {
    const expected = HALF_TIME.includes(genre) ? [b * 2] : [b, b * 3];
    const hitAt = (s: number) => backbeatLanes.some((id) => rowOf(id)[s]);
    const landed = expected.filter(hitAt).length;
    backbeat = 10 * (landed / expected.length);
    // Penalize backbeats parked on downbeat quarters that aren't the figure
    // (the "snare on 1" smell): −2 per stray quarter-note hit, floor 0.
    const quarters = [0, b, b * 2, b * 3].filter((s) => !expected.includes(s));
    for (const s of quarters) if (hitAt(s)) backbeat -= 2;
    backbeat = Math.max(0, backbeat);
  }

  const foundation = kickAnchor + backbeat + lowEnd;
  // Sub-scores a kit without the needed role can't earn are excluded from max.
  const foundationMax =
    (kickLanes.length > 0 ? 15 : 0) + (backbeatLanes.length > 0 ? 10 : 0);

  // ---- Genre fit (25): hits land where placeRole would put them ----
  let fitSum = 0;
  let fitLanes = 0;
  for (const id of kit) {
    const row = rowOf(id);
    const hits = hitCount(row);
    if (hits === 0) continue;
    const E = roleExpectation(id, genre, steps);
    const maxE = Math.max(...E);
    if (maxE <= 0) continue;
    let eSum = 0;
    for (let i = 0; i < steps; i++) if (row[i]) eSum += E[i];
    const precision = eSum / hits / maxE;
    const strong: number[] = [];
    for (let i = 0; i < steps; i++) if (E[i] >= STRONG_CELL) strong.push(i);
    const laneFit =
      strong.length > 0
        ? 0.5 * precision +
          0.5 * (strong.filter((i) => row[i]).length / strong.length)
        : precision;
    fitSum += clamp(laneFit, 0, 1);
    fitLanes++;
  }
  const genreFit = fitLanes > 0 ? 25 * (fitSum / fitLanes) : 0;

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
    // A deliberate 16th-note carpet (techno hats) is legit timekeeping, so a
    // dense lane counts its off-eighth hits as aligned.
    const aligned = hits >= 12 ? 1 : (hits - offGrid) / hits;
    const laneScore = 15 * (eighthsHit / eighthSlots) * (0.5 + 0.5 * aligned);
    timekeeping = Math.max(timekeeping, laneScore);
  }

  // ---- Density (15): each lane near its expected busyness ----
  let densityNum = 0;
  let densityDen = 0;
  for (const id of kit) {
    const E = roleExpectation(id, genre, steps);
    const H = E.reduce((a, v) => a + v, 0);
    const hits = hitCount(rowOf(id));
    const laneDensity = 1 - Math.min(1, Math.abs(hits - H) / Math.max(2, H));
    const w = SOUND_DENSITY[id];
    densityNum += w * laneDensity;
    densityDen += w;
  }
  let density = densityDen > 0 ? 15 * (densityNum / densityDen) : 0;
  if (totalHits > 0.6 * kit.length * steps) density *= 0.3; // wall of sound
  else if (totalHits < kit.length) density *= 0.5; // near-empty grid

  // ---- Coverage (10): every tool you were given should speak ----
  const lanesUsed = kit.filter((id) => hitCount(rowOf(id)) > 0).length;
  const coverage = kit.length > 0 ? 10 * (lanesUsed / kit.length) : 0;

  // ---- Variety (10): no degenerate rows + syncopation sweet spot ----
  let noDegenerate = 5;
  for (const id of kit) {
    if (SOUND_ROLE[id] === "keepTime") continue;
    if (steps > 0 && hitCount(rowOf(id)) === steps) noDegenerate -= 2.5;
  }
  noDegenerate = Math.max(0, noDegenerate);

  let syncopation = 0;
  if (totalHits > 0) {
    let off = 0;
    for (const id of kit) {
      const row = rowOf(id);
      for (let i = 0; i < steps; i++) if (row[i] && i % b !== 0) off++;
    }
    const r = off / totalHits;
    if (r < 0.15) syncopation = 5 * (r / 0.15);
    else if (r <= 0.6) syncopation = 5;
    else if (r < 0.85) syncopation = 5 * ((0.85 - r) / 0.25);
  }
  const variety = noDegenerate + syncopation;

  const components: Record<QualityComponentKey, number> = {
    foundation: round1(foundation),
    genreFit: round1(genreFit),
    timekeeping: round1(timekeeping),
    density: round1(density),
    coverage: round1(coverage),
    variety: round1(variety),
  };
  const max = maxFor(foundationMax);

  let earned = Object.values(components).reduce((a, v) => a + v, 0);
  // Wall-of-sound dampener: past 60% fill the whole score fades, not just the
  // density band (a slammed grid trivially "wins" timekeeping and coverage).
  const fillRatio = kit.length > 0 ? totalHits / (kit.length * steps) : 0;
  if (fillRatio > 0.6) earned *= Math.max(0.4, 1 - (fillRatio - 0.6));
  const achievableMax = Object.values(max).reduce((a, v) => a + v, 0);
  const total =
    achievableMax > 0
      ? clamp(Math.round((100 * earned) / achievableMax), 0, 100)
      : 0;

  return { total, components, max };
}

/**
 * Compare two graded beats: negative if `a` wins, positive if `b` wins, 0 for
 * a dead heat. Tie-break chain: total → genre fit → density. The final
 * earlier-submit tie-break lives with the caller (it needs submittedAt).
 */
export function compareQuality(
  a: QualityBreakdown,
  b: QualityBreakdown
): -1 | 0 | 1 {
  if (a.total !== b.total) return a.total > b.total ? -1 : 1;
  if (a.components.genreFit !== b.components.genreFit) {
    return a.components.genreFit > b.components.genreFit ? -1 : 1;
  }
  if (a.components.density !== b.components.density) {
    return a.components.density > b.components.density ? -1 : 1;
  }
  return 0;
}
