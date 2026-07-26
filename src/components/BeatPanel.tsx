import type { Pattern, SoundId } from "../types";
import {
  COMPONENT_HELP,
  COMPONENT_LABELS,
  type QualityBreakdown,
  type QualityComponentKey,
} from "../game/quality";
import { SLOTS_PER_BAR } from "../game/grid";
import { useCountUp } from "../hooks/useCountUp";
import { Grid } from "./Grid";

// Shared anatomy of a "here is a finished beat" panel: the auto-judge score
// hero, its category bars, the legend, and the 32-step grid in its scroll frame.
// Lifted out of VersusResult so the 1v1 result, the party heats, and the party
// champion all render from one implementation — the class names are unchanged,
// so every tuned rule under .versus-result__grid* still applies.

export const COMPONENT_ORDER: QualityComponentKey[] = [
  "foundation",
  "vibe",
  "timekeeping",
  "groove",
  "density",
  "coverage",
];

/** Keys with a non-zero max for this kit (draft can exclude whole categories). */
export function activeComponents(
  breakdown: QualityBreakdown,
): QualityComponentKey[] {
  return COMPONENT_ORDER.filter((key) => breakdown.max[key] > 0);
}

export function BreakdownBars({
  breakdown,
  /** How many leading categories are filled; Infinity = all (settled / vote skip). */
  revealedCount,
}: {
  breakdown: QualityBreakdown;
  revealedCount: number;
}) {
  const active = activeComponents(breakdown);
  return (
    <div className="versus-breakdown">
      {active.map((key, i) => {
        const max = breakdown.max[key];
        const value = breakdown.components[key];
        const shown = i < revealedCount;
        const pct = shown ? Math.round((value / max) * 100) : 0;
        return (
          <div
            className={`versus-breakdown__row${shown ? " versus-breakdown__row--in" : ""}`}
            key={key}
          >
            <span
              className="versus-breakdown__label"
              title={COMPONENT_HELP[key]}
            >
              {COMPONENT_LABELS[key]}
            </span>
            <span className="versus-breakdown__bar" aria-hidden="true">
              <i style={{ width: `${pct}%` }} />
            </span>
            <span className="versus-breakdown__value">
              {shown ? `${Math.round(value)}/${max}` : "—"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Collapsible legend explaining what each auto-judge category rewards.
 *  Lobby can pass a player-facing summary; results keep the shorter default. */
export function ScoringLegend({
  summary = "How the auto-judge scores",
}: {
  summary?: string;
} = {}) {
  return (
    <details className="panel versus-legend">
      <summary className="versus-legend__summary">{summary}</summary>
      <dl className="versus-legend__list">
        {COMPONENT_ORDER.map((key) => (
          <div className="versus-legend__item" key={key}>
            <dt>{COMPONENT_LABELS[key]}</dt>
            <dd>{COMPONENT_HELP[key]}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** Algo score hero — useCountUp handles reduced-motion (snaps to total + onDone).
 *  `animate={false}` shows the final total immediately (versus post-drumroll). */
export function AlgoScore({
  total,
  delay,
  onDone,
  animate = true,
}: {
  total: number;
  delay: number;
  onDone?: () => void;
  /** When false, skip count-up — totals were already dramatized by ScoreDrumroll. */
  animate?: boolean;
}) {
  const counted = useCountUp(total, { duration: 700, delay, onDone });
  const shown = animate ? counted : total;
  return (
    <div className="versus-result__score score-readout">
      <b>{shown}</b>
      <span>/100</span>
    </div>
  );
}

/**
 * A submitted beat's grid.
 *
 * A two-bar (32-step) beat is always shown as the horizontal scroll view, never
 * the 16+16 stack, on every viewport — one continuous row. The frame wraps the
 * scroll container so a non-scrolling beige strip (frame ::before) can cover the
 * gutter left of the sticky row labels — external to overflow:auto, so scrolled
 * cells can't peek. Span capsules are sized from the real cell box (see
 * .cell--span-start::before) so they stay aligned regardless of cell width.
 *
 * A one-bar beat (telephone) needs none of that: it fits without scrolling, and
 * forcing scroll mode on it pushed the row labels under the frame's beige strip
 * and left dead space where the second bar would have been. Passing no
 * phoneLayout lets Grid lay it out normally, labels and all.
 */
export function BeatGrid({
  kit,
  pattern,
  steps,
  playhead,
}: {
  kit: SoundId[];
  pattern: Pattern;
  steps: number;
  playhead: number;
}) {
  const scrolls = steps > SLOTS_PER_BAR;
  return (
    <div className="versus-result__grid-frame">
      <div className="grid-wrap versus-result__grid">
        <Grid
          sounds={kit}
          pattern={pattern}
          steps={steps}
          playhead={playhead}
          readOnly
          phoneLayout={scrolls ? "scroll" : undefined}
          // Results should track the playhead across the 32-step row.
          followPlayhead={scrolls}
          // Passive mirror — no swipe hint / edge-fade chrome.
          hidePhoneScrollChrome
        />
      </div>
    </div>
  );
}
