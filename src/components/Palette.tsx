import type { SoundId } from "../types";
import { SOUNDS } from "../game/sounds";
import { Shape } from "./Shape";
import { audioEngine } from "../audio/AudioEngine";

// Sound picker. Selecting a chip sets the "brush" used when tapping the grid and
// auditions that sound so players associate the shape with what they hear.

interface PaletteProps {
  sounds: SoundId[];
  selected: SoundId;
  onSelect: (id: SoundId) => void;
}

export function Palette({ sounds, selected, onSelect }: PaletteProps) {
  const handleSelect = (id: SoundId) => {
    onSelect(id);
    void audioEngine.resume().then(() =>
      audioEngine.trigger(id, audioEngine.currentTime + 0.01)
    );
  };

  return (
    <div className="palette">
      {sounds.map((id) => {
        const s = SOUNDS[id];
        const color = `var(${s.colorVar})`;
        return (
          <button
            key={id}
            type="button"
            className={`chip${selected === id ? " chip--active" : ""}`}
            onClick={() => handleSelect(id)}
            aria-pressed={selected === id}
          >
            <span className="chip__swatch">
              <Shape kind={s.shape} color={color} />
            </span>
            {s.label}
          </button>
        );
      })}
    </div>
  );
}
