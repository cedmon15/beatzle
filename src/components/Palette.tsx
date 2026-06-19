import type { SoundId } from "../types";
import { SOUNDS } from "../game/sounds";
import { Shape } from "./Shape";
import { audioEngine } from "../audio/AudioEngine";

// Sound picker. Selecting a chip sets the "brush" used when tapping the grid and
// auditions that sound. While the reference beat plays, taps focus that layer
// instead (layer peek — see useGame.isolateLayer).

interface PaletteProps {
  sounds: SoundId[];
  selected: SoundId;
  onSelect: (id: SoundId) => void;
  /** Layer peek — only active while reference beat is playing. */
  targetPlaying?: boolean;
  peekedSounds?: ReadonlySet<SoundId>;
  peeksRemaining?: number;
  isolatedSounds?: ReadonlySet<SoundId>;
  onIsolate?: (id: SoundId) => void;
}

export function Palette({
  sounds,
  selected,
  onSelect,
  targetPlaying = false,
  peekedSounds,
  peeksRemaining = 0,
  isolatedSounds,
  onIsolate,
}: PaletteProps) {
  const peekMode = targetPlaying && onIsolate != null;

  const handleTap = (id: SoundId) => {
    if (peekMode) {
      const unlocked = peekedSounds?.has(id);
      const locked = !unlocked && peeksRemaining <= 0;
      if (locked) return;
      onIsolate(id);
      return;
    }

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
        const unlocked = peekedSounds?.has(id);
        const peekLocked = peekMode && !unlocked && peeksRemaining <= 0;
        const isIsolated = peekMode && (isolatedSounds?.has(id) ?? false);

        const classNames = [
          "chip",
          isIsolated ? "chip--isolated" : "",
          peekMode && unlocked && !isIsolated ? "chip--peeked" : "",
          peekLocked ? "chip--peek-locked" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return (
          <button
            key={id}
            type="button"
            className={classNames}
            onClick={() => handleTap(id)}
            aria-pressed={peekMode ? isIsolated : undefined}
            aria-current={!peekMode && selected === id ? "true" : undefined}
            aria-disabled={peekLocked || undefined}
            title={
              peekLocked
                ? "No layer peeks left"
                : peekMode && !unlocked
                  ? "Tap to focus this layer (uses a peek)"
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
