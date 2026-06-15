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
  return (
    <div className={`grid${mini ? " grid--mini" : ""}`}>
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
              {sound.label}
            </div>
            <div className="grid__cells">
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
