import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { SoundId } from "../types";
import { SOUNDS } from "../game/sounds";
import { Shape } from "./Shape";
import { audioEngine } from "../audio/AudioEngine";
import { noteChipTap, resetKitHintWatch, KIT_HINT_EVENT } from "../game/kitHint";
import { ArrowDownIcon } from "./ArrowDownIcon";

// Sound picker. Multi-sound kits always toggle layer isolation on tap (layer peek —
// see useGame.isolateLayer) and audition the sound. Single-sound kits select the
// placement brush only. Reveal lab passes onGridSounds so chips toggle step-grid
// membership instead of only auditioning.
//
// Chips never place anything: shape and colour are bound to the grid *row*
// (Grid.renderCells), so the only way to lay a note is tapping a cell. New players
// arrive believing otherwise, and act on it two ways — dragging a chip onto the
// grid (caught in handlePointerDown) and using the kit as a brush, picking a chip
// per note (caught by the watcher in kitHint, which fires KIT_HINT_EVENT). Either
// one prints the correction and washes the grid, every row in its own shape's
// colour — the point being made is that row and shape are one thing, so showing
// the whole set at once says it better than singling out the sound they grabbed.

/** Pointer travel that turns a chip press into a drag. Above Cell's TAP_SLOP (10)
 *  so a tap with a little finger wobble is never mistaken for one. */
const DRAG_SLOP = 12;
const DRAG_SLOP_SQ = DRAG_SLOP * DRAG_SLOP;
/** Class dropped on every `.grid__row` — CSS owns whether it animates. */
const ROW_FLASH_CLASS = "grid__row--kit-nudge";
/** Per-row tint, set inline from each lane's own sound (see SOUNDS[id].colorVar). */
const ROW_COLOR_VAR = "--kit-nudge-color";
const ROW_FLASH_MS = 2600;
const NUDGE_MS = 9000;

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

interface ChipDrag {
  id: SoundId;
  pointerId: number;
  x: number;
  y: number;
  moved: boolean;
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

  // Whether the correction line is up.
  const [nudge, setNudge] = useState(false);
  const nudgeTimer = useRef<number | null>(null);
  const flashTimers = useRef<number[]>([]);
  const dragRef = useRef<ChipDrag | null>(null);
  const detachRef = useRef<(() => void) | null>(null);

  const clearNudge = () => {
    if (nudgeTimer.current !== null) window.clearTimeout(nudgeTimer.current);
    nudgeTimer.current = null;
    setNudge(false);
  };

  const clearRowFlash = (row: HTMLElement) => {
    row.classList.remove(ROW_FLASH_CLASS);
    row.style.removeProperty(ROW_COLOR_VAR);
  };

  /**
   * Wash every `.grid__row` in its own sound's colour. Each lane is found straight
   * off the DOM by `data-sound` — the attribute Cell already publishes for the
   * clear animation — so this works on any screen showing a grid with no prop
   * threading. Returns false when no grid is mounted, the signal to stay silent.
   *
   * Every row lights, not just the sound they grabbed: the lesson is that a lane
   * and a shape are the same thing, and the whole grid saying so at once in five
   * different colours makes that point far better than one highlighted row.
   * The stacked / split-16 / versus-wide layouts render two rows per sound; both
   * halves are matched independently, which is what we want.
   */
  const flashRows = (): boolean => {
    const rows = document.querySelectorAll<HTMLElement>(".grid__row");
    let lit = 0;
    rows.forEach((row) => {
      const id = row.querySelector<HTMLElement>(".cell[data-sound]")?.dataset
        .sound as SoundId | undefined;
      const sound = id ? SOUNDS[id] : undefined;
      if (!sound) return;
      row.style.setProperty(ROW_COLOR_VAR, `var(${sound.colorVar})`);
      // Restart the animation when the grid is nudged twice in a row.
      row.classList.remove(ROW_FLASH_CLASS);
      void row.offsetWidth;
      row.classList.add(ROW_FLASH_CLASS);
      lit++;
      flashTimers.current.push(
        window.setTimeout(() => clearRowFlash(row), ROW_FLASH_MS)
      );
    });
    return lit > 0;
  };

  /** The player just acted as though the kit picks the shape — correct the model. */
  const showKitHint = () => {
    if (!flashRows()) return; // no grid on screen; nothing to point at
    if (nudgeTimer.current !== null) window.clearTimeout(nudgeTimer.current);
    setNudge(true);
    nudgeTimer.current = window.setTimeout(() => {
      nudgeTimer.current = null;
      setNudge(false);
    }, NUDGE_MS);
  };
  const showKitHintRef = useRef(showKitHint);
  showKitHintRef.current = showKitHint;

  // "Kit as a brush": pick a chip, place a note, switch chips, place another. The
  // watcher lives in kitHint because only Grid sees the placements; it fires here.
  useEffect(() => {
    if (gridToggleMode) return; // chips really do drive the grid in these modes
    resetKitHintWatch(); // fresh screen, fresh sequence
    const onHint = () => showKitHintRef.current();
    window.addEventListener(KIT_HINT_EVENT, onHint);
    return () => window.removeEventListener(KIT_HINT_EVENT, onHint);
  }, [gridToggleMode]);

  // A mouse press on a button gets no implicit pointer capture, so a drag that
  // leaves the chip only reaches the window — hence window listeners rather than
  // React handlers. Tapping is untouched: onClick never fires when pointerup lands
  // off the button, so a drag can't spend a peek, and a real tap can't travel 12px.
  const handlePointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    id: SoundId
  ) => {
    // In grid-toggle mode (reveal lab / telephone) a chip tap really does add a
    // row, so the correction would be wrong there.
    if (gridToggleMode || e.button !== 0) return;
    detachRef.current?.();
    dragRef.current = {
      id,
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      moved: false,
    };

    const detach = () => {
      dragRef.current = null;
      detachRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
    const onMove = (ev: PointerEvent) => {
      const g = dragRef.current;
      if (!g || ev.pointerId !== g.pointerId || g.moved) return;
      const dx = ev.clientX - g.x;
      const dy = ev.clientY - g.y;
      if (dx * dx + dy * dy > DRAG_SLOP_SQ) g.moved = true;
    };
    const onUp = (ev: PointerEvent) => {
      const g = dragRef.current;
      if (!g || ev.pointerId !== g.pointerId) return;
      detach();
      if (!g.moved) return;
      // Releasing over the grid IS the mistake. Anywhere else is ambiguous
      // (a stray twitch, a drag out to nothing) — stay quiet.
      const over = document.elementFromPoint(ev.clientX, ev.clientY);
      if (over?.closest(".grid-wrap, .grid")) showKitHintRef.current();
    };
    // Scroll took the gesture over. On touch that happens constantly — the kit
    // panel is the last block on the page, so a finger swiping up off a chip is
    // usually just scrolling. Same signal Cell.handlePointerCancel relies on.
    const onCancel = (ev: PointerEvent) => {
      if (dragRef.current?.pointerId !== ev.pointerId) return;
      detach();
    };

    detachRef.current = detach;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };

  useEffect(
    () => () => {
      detachRef.current?.();
      if (nudgeTimer.current !== null) window.clearTimeout(nudgeTimer.current);
      flashTimers.current.forEach((t) => window.clearTimeout(t));
      document
        .querySelectorAll<HTMLElement>(`.${ROW_FLASH_CLASS}`)
        .forEach(clearRowFlash);
    },
    []
  );

  const handleTap = (id: SoundId) => {
    clearNudge();
    if (!gridToggleMode) noteChipTap(id);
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
    <>
      {nudge && (
        <p className="palette-nudge" role="status">
          <strong>The row determines what shape you place!</strong> This{" "}
          <ArrowDownIcon className="palette-nudge__arrow" />{" "}
          {/* Isolation is a challenge-puzzle mechanic; elsewhere chips only audition. */}
          {peekMode
            ? "is just for isolating one sound in the beat."
            : "is just for hearing each sound on its own."}
        </p>
      )}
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
              /* Firefox/Safari will happily start a native drag on the inner svg —
                 the one visual that most says "pick me up". */
              draggable={false}
              onPointerDown={(e) => handlePointerDown(e, id)}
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
    </>
  );
}
