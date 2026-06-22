import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { CSSProperties } from "react";
import type { CellResult, Pattern, SoundId } from "../types";
import { cellResultAt } from "../game/scoring";
import { barSlotsFor } from "../game/grid";
import { SOUNDS } from "../game/sounds";
import { Cell } from "./Cell";
import { Shape } from "./Shape";

// The step sequencer surface: one row per sound, one column per step. Used both
// as the interactive build grid and as the target preview on the result screen.
//
// Every grid is laid out on the same 16th-note bar: a low-resolution grid (4 or 8
// steps) places its cells at the slots they'd occupy on a full 16-step grid, with
// the in-between slots rendered as empty spacers. So a cell's horizontal position
// always maps to its moment in the bar, and beats line up no matter the step count
// (4 steps -> quarter notes one beat apart, 8 -> eighths, 16 -> sixteenths). The
// 16-slot row stacks as two halves (slots 1–8 then 9–16) when it would overflow.

interface GridProps {
  sounds: SoundId[];
  pattern: Pattern;
  steps: number;
  playhead: number;
  onToggle?: (sound: SoundId, step: number) => void;
  /** Row-label glyph tap — preview that instrument only (no isolation). */
  onSoundPreview?: (sound: SoundId) => void;
  readOnly?: boolean;
  mini?: boolean;
  /** Per-cell scoring from scorePattern; green/red highlights on placed cells only. */
  cellResults?: CellResult[];
  /** Result feedback on phone: stack 8+8 even when the modal lane would fit one row. */
  forceWrap8?: boolean;
}

const OVERFLOW_THRESHOLD = 28;

// A bar is always one whole note (4 beats) split into `steps` playable cells, so
// the grid's resolution is 1/steps of a whole note: 4 steps -> a 1/4-note grid, 8
// -> 1/8, 16 -> 1/16. Shown as a caption so players know the grid's note value
// changes between puzzles (slow practice levels vs. the busier daily). The ghost
// cells between the playable ones are the finer subdivisions this puzzle skips.
export function gridResolutionLabel(steps: number): string {
  return `1/${Math.max(1, steps)}-note grid`;
}

export function Grid({
  sounds,
  pattern,
  steps,
  playhead,
  onToggle,
  onSoundPreview,
  readOnly,
  mini,
  cellResults,
  forceWrap8,
}: GridProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  // Spread onto the 16-slot bar when the step count divides it evenly; otherwise
  // fall back to the raw step count (no spreading) so odd grids still render.
  const barSlots = mini ? steps : barSlotsFor(steps);
  const slotSpan = barSlots / steps; // 1 (16-step), 2 (8-step), 4 (4-step)
  const splitLanes = !mini && barSlots >= 16;
  const [isWrapped, setIsWrapped] = useState(false);

  // Probe unwrapped width on resize; when a 16-step row would scroll, render two
  // stacked halves (all instruments × 8 steps each). Wide viewports stay one row.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    const wrap = grid?.closest<HTMLElement>(".grid-wrap");
    if (!grid || !wrap) return;

    if (!splitLanes) {
      grid.classList.remove("grid--wrap-8");
      wrap.classList.remove("grid-wrap--scroll");
      wrap.scrollLeft = 0;
      setIsWrapped(false);
      return;
    }

    if (forceWrap8) {
      flushSync(() => setIsWrapped(true));
      grid.classList.add("grid--wrap-8");
      wrap.classList.remove("grid-wrap--scroll");
      wrap.scrollLeft = 0;
      return;
    }

    const sync = () => {
      grid.classList.remove("grid--wrap-8");
      // Measure the single-row layout before deciding to stack two halves.
      flushSync(() => setIsWrapped(false));

      const overflow = wrap.scrollWidth - wrap.clientWidth;
      const shouldWrap = overflow > OVERFLOW_THRESHOLD;

      flushSync(() => setIsWrapped(shouldWrap));
      if (shouldWrap) {
        grid.classList.add("grid--wrap-8");
      }

      wrap.classList.remove("grid-wrap--scroll");
      wrap.scrollLeft = 0;
    };

    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [splitLanes, sounds.length, forceWrap8]);

  // The row is sized in slots, not steps. When stacked 8+8, the visible half is
  // half the bar (8 slots) so cells fit; otherwise the full bar's worth of slots.
  const rowSteps = splitLanes && isWrapped ? barSlots / 2 : barSlots;
  const laneVars = {
    "--steps": barSlots,
    "--row-steps": rowSteps,
  } as CSSProperties;

  const renderCells = (id: SoundId, row: boolean[], start: number, end: number) =>
    Array.from({ length: end - start }).map((_, j) => {
      const slot = start + j;
      // Empty slot between spread cells: a non-interactive placeholder that holds
      // the column so real cells land on their 16th-note positions. The playhead
      // is a display-slot index (0..barSlots-1) advancing one slot at a time, so it
      // sweeps across the ghost slots too — one cell lit at a moment.
      if (slot % slotSpan !== 0) {
        return (
          <div
            key={`gap-${slot}`}
            className={`cell cell--spacer${playhead === slot ? " cell--playhead" : ""}`}
            aria-hidden="true"
          />
        );
      }
      const step = slot / slotSpan;
      const sound = SOUNDS[id];
      const color = `var(${sound.colorVar})`;
      // Flag the four downbeats (slots 0/4/8/12) — reserved for optional styling.
      const isBeatStart = slot % 4 === 0;
      const raw = cellResults
        ? cellResultAt(cellResults, sounds, steps, id, step)
        : undefined;
      // Result screen: only color cells the player filled — no ghost target hits.
      const feedback =
        raw === "correct" ? "correct" : raw === "extra" ? "extra" : undefined;
      return (
        <Cell
          key={step}
          on={!!row[step]}
          shape={sound.shape}
          color={color}
          isPlayhead={playhead === slot}
          isBeatStart={isBeatStart}
          readOnly={readOnly}
          onClick={() => onToggle?.(id, step)}
          label={`${sound.label} step ${step + 1}`}
          soundId={id}
          step={step}
          feedback={feedback}
        />
      );
    });

  const renderLabel = (id: SoundId) => {
    const sound = SOUNDS[id];
    const color = `var(${sound.colorVar})`;
    const glyph = (
      <Shape className="cell__shape" kind={sound.shape} color={color} />
    );
    if (onSoundPreview) {
      return (
        <button
          type="button"
          className="grid__label grid__label--btn"
          data-tour="grid-label"
          onClick={() => onSoundPreview(id)}
          aria-label={`Hear ${sound.label}`}
          title={`Hear ${sound.label}`}
        >
          <span className="grid__label-glyph" aria-hidden="true">
            {glyph}
          </span>
          <span className="grid__label-text">{sound.label}</span>
        </button>
      );
    }
    return (
      <div className="grid__label" aria-label={sound.label}>
        <span className="glyph">{glyph}</span>
        <span className="grid__label-text">{sound.label}</span>
      </div>
    );
  };

  const renderSoundRow = (id: SoundId, start: number, end: number) => {
    const row = pattern[id] ?? [];
    return (
      <div className="grid__row" key={start === 0 ? id : `${id}-high`}>
        {renderLabel(id)}
        <div className="grid__cells">{renderCells(id, row, start, end)}</div>
      </div>
    );
  };

  return (
    <div
      ref={gridRef}
      className={`grid${mini ? " grid--mini" : ""}${splitLanes ? " grid--split-16" : ""}`}
      style={mini ? undefined : laneVars}
    >
      {splitLanes && isWrapped ? (
        <>
          <div className="grid__half">
            {sounds.map((id) => renderSoundRow(id, 0, barSlots / 2))}
          </div>
          <div className="grid__half">
            {sounds.map((id) => renderSoundRow(id, barSlots / 2, barSlots))}
          </div>
        </>
      ) : (
        sounds.map((id) => {
          const row = pattern[id] ?? [];
          return (
            <div className="grid__row" key={id}>
              {renderLabel(id)}
              <div
                className={`grid__cells${splitLanes ? " grid__cells--split" : ""}`}
                style={mini ? ({ "--steps": barSlots } as CSSProperties) : undefined}
              >
                {splitLanes ? (
                  <>
                    <div className="grid__lane">
                      {renderCells(id, row, 0, barSlots / 2)}
                    </div>
                    <div className="grid__lane">
                      {renderCells(id, row, barSlots / 2, barSlots)}
                    </div>
                  </>
                ) : (
                  renderCells(id, row, 0, barSlots)
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
