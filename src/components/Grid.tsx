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

  // Toggle the right-edge scroll fade on the enclosing .grid-wrap (rendered by
  // Puzzle/Sandbox) only while the lane actually overflows and isn't scrolled to
  // the end. The result-preview (mini) grid has no .grid-wrap, so this no-ops.
  useEffect(() => {
    const wrap = gridRef.current?.closest<HTMLElement>(".grid-wrap");
    if (!wrap) return;
    const sync = () => {
      const overflow = wrap.scrollWidth - wrap.clientWidth;
      const atEnd = wrap.scrollLeft >= overflow - 1;
      wrap.classList.toggle("grid-wrap--scroll", overflow > 1 && !atEnd);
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

  return (
    <div ref={gridRef} className={`grid${mini ? " grid--mini" : ""}`}>
      {sounds.map((id) => {
        const sound = SOUNDS[id];
        const row = pattern[id] ?? [];
        const color = `var(${sound.colorVar})`;
        return (
          <div className="grid__row" key={id}>
            <div className="grid__label">
              <span className="glyph">
                <Shape kind={sound.shape} color={color} />
              </span>
              <span className="grid__label-text">{sound.label}</span>
            </div>
            {/* --steps lets the CSS size cells to fill the width on small grids
                (4/8 steps) yet keep a tappable min, scrolling only when needed. */}
            <div
              className="grid__cells"
              style={{ "--steps": steps } as CSSProperties}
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
