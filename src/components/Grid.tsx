import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { CSSProperties } from "react";
import type { CellResult, Pattern, SoundId } from "../types";
import { cellResultAt } from "../game/scoring";
import { SOUNDS } from "../game/sounds";
import { Cell } from "./Cell";
import { Shape } from "./Shape";

// The step sequencer surface: one row per sound, one column per step. Used both
// as the interactive build grid and (with readOnly + mini) as the target preview
// on the result screen. Beat separators are added every 4 steps on larger grids
// to help players read the rhythm. Sixteen-step grids stack as two halves (steps
// 1–8 then 9–16, each with every instrument row) when the lane would overflow.

interface GridProps {
  sounds: SoundId[];
  pattern: Pattern;
  steps: number;
  playhead: number;
  onToggle?: (sound: SoundId, step: number) => void;
  readOnly?: boolean;
  mini?: boolean;
  /** Per-cell scoring from scorePattern; green/red highlights on placed cells only. */
  cellResults?: CellResult[];
  /** Result feedback on phone: stack 8+8 even when the modal lane would fit one row. */
  forceWrap8?: boolean;
}

const OVERFLOW_THRESHOLD = 28;

export function Grid({
  sounds,
  pattern,
  steps,
  playhead,
  onToggle,
  readOnly,
  mini,
  cellResults,
  forceWrap8,
}: GridProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const splitLanes = !mini && steps >= 16;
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

  // When stacked 8+8, inline vars must match the visible half (8 steps) — the
  // full-bar --beat-extra for 16 steps would undersize cells and leave a gap.
  const rowSteps = splitLanes && isWrapped ? 8 : steps;
  const laneVars = {
    "--steps": steps,
    "--row-steps": rowSteps,
    "--beat-extra":
      rowSteps >= 8 ? `${Math.floor((rowSteps - 1) / 4) * 9}px` : "0px",
  } as CSSProperties;

  const renderCells = (
    id: SoundId,
    row: boolean[],
    start: number,
    end: number,
    inWrappedHalf = false,
  ) =>
    Array.from({ length: end - start }).map((_, j) => {
      const i = start + j;
      const sound = SOUNDS[id];
      const color = `var(${sound.colorVar})`;
      // Beat margin every 4 steps; skip at the first cell of a wrapped half so
      // steps 1–8 and 9–16 columns line up (half divider replaces bar-3 margin).
      const isBeatStart =
        steps >= 8 &&
        i > 0 &&
        i % 4 === 0 &&
        !(inWrappedHalf && start > 0 && i === start);
      const raw = cellResults
        ? cellResultAt(cellResults, sounds, steps, id, i)
        : undefined;
      // Result screen: only color cells the player filled — no ghost target hits.
      const feedback =
        raw === "correct" ? "correct" : raw === "extra" ? "extra" : undefined;
      return (
        <Cell
          key={i}
          on={!!row[i]}
          shape={sound.shape}
          color={color}
          isPlayhead={playhead === i}
          isBeatStart={isBeatStart}
          readOnly={readOnly}
          onClick={() => onToggle?.(id, i)}
          label={`${sound.label} step ${i + 1}`}
          soundId={id}
          step={i}
          feedback={feedback}
        />
      );
    });

  const renderSoundRow = (id: SoundId, start: number, end: number) => {
    const sound = SOUNDS[id];
    const row = pattern[id] ?? [];
    const color = `var(${sound.colorVar})`;
    return (
      <div className="grid__row" key={start === 0 ? id : `${id}-high`}>
        <div className="grid__label" aria-label={sound.label}>
          <span className="glyph">
            <Shape kind={sound.shape} color={color} />
          </span>
          <span className="grid__label-text">{sound.label}</span>
        </div>
        <div className="grid__cells">{renderCells(id, row, start, end, true)}</div>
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
            {sounds.map((id) => renderSoundRow(id, 0, 8))}
          </div>
          <div className="grid__half">
            {sounds.map((id) => renderSoundRow(id, 8, steps))}
          </div>
        </>
      ) : (
        sounds.map((id) => {
          const sound = SOUNDS[id];
          const row = pattern[id] ?? [];
          const color = `var(${sound.colorVar})`;
          return (
            <div className="grid__row" key={id}>
              <div className="grid__label" aria-label={sound.label}>
                <span className="glyph">
                  <Shape kind={sound.shape} color={color} />
                </span>
                <span className="grid__label-text">{sound.label}</span>
              </div>
              <div
                className={`grid__cells${splitLanes ? " grid__cells--split" : ""}`}
                style={mini ? ({ "--steps": steps } as CSSProperties) : undefined}
              >
                {splitLanes ? (
                  <>
                    <div className="grid__lane">{renderCells(id, row, 0, 8)}</div>
                    <div className="grid__lane">{renderCells(id, row, 8, steps)}</div>
                  </>
                ) : (
                  renderCells(id, row, 0, steps)
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
