import type { SoundId } from "../types";
import { SOUNDS } from "../game/sounds";
import { Shape } from "./Shape";
import { audioEngine } from "../audio/AudioEngine";

// Sound picker. Multi-sound kits always toggle layer isolation on tap (layer peek —
// see useGame.isolateLayer) and audition the sound. Single-sound kits select the
// placement brush only. Reveal lab passes onGridSounds so chips toggle step-grid
// membership instead of only auditioning.

interface PaletteProps {
  sounds: SoundId[];
  selected: SoundId;
  onSelect: (id: SoundId) => void;
  peekedSounds?: ReadonlySet<SoundId>;
  isolatedSounds?: ReadonlySet<SoundId>;
  canArmMore?: boolean;
  onIsolate?: (id: SoundId) => void;
  /**
   * Reveal lab: chips already on the step grid. Tap still goes through onSelect
   * (caller toggles membership); we just paint the armed state + skip the
   * automatic preview so remove doesn't re-trigger the voice.
   */
  onGridSounds?: ReadonlySet<SoundId>;
}

export function Palette({
  sounds,
  selected,
  onSelect,
  peekedSounds,
  isolatedSounds,
  canArmMore = true,
  onIsolate,
  onGridSounds,
}: PaletteProps) {
  const peekMode = onIsolate != null;
  const gridToggleMode = onGridSounds != null;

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
    // Reveal-lab toggle owns its own preview (only on add); skip the default.
    if (!gridToggleMode) void audioEngine.preview(id);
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
        const onGrid = onGridSounds?.has(id) ?? false;

        const classNames = [
          "chip",
          isIsolated ? "chip--isolated" : "",
          peekMode && spent && !isIsolated ? "chip--peeked" : "",
          armLocked ? "chip--peek-locked" : "",
          onGrid ? "chip--armed" : "",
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
            aria-pressed={
              peekMode ? isIsolated : gridToggleMode ? onGrid : undefined
            }
            aria-current={selected === id ? "true" : undefined}
            aria-disabled={armLocked || undefined}
            title={
              armLocked
                ? "No more layers can be focused"
                : peekMode && !spent && !armed
                  ? "Tap to focus this layer (uses a peek on play)"
                  : gridToggleMode
                    ? onGrid
                      ? "Tap to remove from the step grid"
                      : "Tap to add to the step grid"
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
