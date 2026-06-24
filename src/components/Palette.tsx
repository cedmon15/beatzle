import type { SoundId } from "../types";
import { SOUNDS } from "../game/sounds";
import { Shape } from "./Shape";
import { audioEngine } from "../audio/AudioEngine";

// Sound picker. Multi-sound kits always toggle layer isolation on tap (layer peek —
// see useGame.isolateLayer) and audition the sound. Single-sound kits select the
// placement brush only.

interface PaletteProps {
  sounds: SoundId[];
  selected: SoundId;
  onSelect: (id: SoundId) => void;
  peekedSounds?: ReadonlySet<SoundId>;
  isolatedSounds?: ReadonlySet<SoundId>;
  canArmMore?: boolean;
  onIsolate?: (id: SoundId) => void;
}

export function Palette({
  sounds,
  selected,
  onSelect,
  peekedSounds,
  isolatedSounds,
  canArmMore = true,
  onIsolate,
}: PaletteProps) {
  const peekMode = onIsolate != null;

  const handleTap = (id: SoundId) => {
    if (peekMode) {
      const spent = peekedSounds?.has(id);
      const armed = isolatedSounds?.has(id);
      const armLocked = !spent && !armed && !canArmMore;
      if (armLocked) return;
      onIsolate(id);
      onSelect(id);
      void audioEngine.preview(id);
      return;
    }

    onSelect(id);
    void audioEngine.preview(id);
  };

  return (
    <div className="palette">
      {sounds.map((id) => {
        const s = SOUNDS[id];
        const color = `var(${s.colorVar})`;
        const spent = peekedSounds?.has(id);
        const armed = isolatedSounds?.has(id);
        const armLocked = peekMode && !spent && !armed && !canArmMore;
        const isIsolated = peekMode && armed;

        const classNames = [
          "chip",
          isIsolated ? "chip--isolated" : "",
          peekMode && spent && !isIsolated ? "chip--peeked" : "",
          armLocked ? "chip--peek-locked" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <button
            key={id}
            type="button"
            className={classNames}
            data-sound={id}
            onClick={() => handleTap(id)}
            aria-pressed={peekMode ? isIsolated : undefined}
            aria-current={selected === id ? "true" : undefined}
            aria-disabled={armLocked || undefined}
            title={
              armLocked
                ? "No more layers can be focused"
                : peekMode && !spent && !armed
                  ? "Tap to focus this layer (uses a peek on play)"
                  : undefined
            }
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
