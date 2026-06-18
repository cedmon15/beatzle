import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import type { Pattern, SoundId } from "../types";
import { SOUNDS } from "../game/sounds";
import { Cell } from "./Cell";
import { Shape } from "./Shape";

// The step sequencer surface: one row per sound, one column per step. Used both
// as the interactive build grid and (with readOnly + mini) as the target preview
// on the result screen. Beat separators are added every 4 steps on larger grids
// to help players read the rhythm.

interface GridProps {
  sounds: SoundId[];
  pattern: Pattern;
  steps: number;
  playhead: number;
  onToggle?: (sound: SoundId, step: number) => void;
  readOnly?: boolean;
  mini?: boolean;
}

export function Grid({
  sounds,
  pattern,
  steps,
  playhead,
  onToggle,
  readOnly,
  mini,
}: GridProps) {
  const gridRef = useRef<HTMLDivElement>(null);

  // Toggle sticky row labels on the enclosing .grid-wrap (Puzzle/Sandbox) only when
  // the lane truly overflows. No scroll fade — it painted over step cells on mobile.
  useEffect(() => {
    const wrap = gridRef.current?.closest<HTMLElement>(".grid-wrap");
    if (!wrap) return;
    delete wrap.dataset.gridScrollReady;
    const sync = () => {
      const overflow = wrap.scrollWidth - wrap.clientWidth;
      const needsScroll = overflow > 28;
      wrap.classList.toggle("grid-wrap--scroll", needsScroll);
      if (wrap.dataset.gridScrollReady !== "1") {
        wrap.scrollLeft = 0;
        wrap.dataset.gridScrollReady = "1";
      } else if (!needsScroll) {
        wrap.scrollLeft = 0;
      }
    };
    sync();
    wrap.addEventListener("scroll", sync, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(wrap);
    return () => {
      wrap.removeEventListener("scroll", sync);
      ro.disconnect();
    };
  }, [steps, sounds.length]);

  const laneVars = {
    "--steps": steps,
    /* Beat-start cells add 9px left margin; size the lane to fit. */
    "--beat-extra": steps >= 8 ? `${Math.floor((steps - 1) / 4) * 9}px` : "0px",
  } as CSSProperties;

  return (
    <div
      ref={gridRef}
      className={`grid${mini ? " grid--mini" : ""}`}
      style={mini ? undefined : laneVars}
    >
      {sounds.map((id) => {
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
              className="grid__cells"
              style={mini ? ({ "--steps": steps } as CSSProperties) : undefined}
            >
              {Array.from({ length: steps }).map((_, i) => (
                <Cell
                  key={i}
                  on={!!row[i]}
                  shape={sound.shape}
                  color={color}
                  isPlayhead={playhead === i}
                  isBeatStart={steps >= 8 && i > 0 && i % 4 === 0}
                  readOnly={readOnly}
                  onClick={() => onToggle?.(id, i)}
                  label={`${sound.label} step ${i + 1}`}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
