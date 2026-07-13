import { useRef } from "react";
import type { CSSProperties, MouseEvent, PointerEvent } from "react";
import type { ShapeKind } from "../types";
import { Shape } from "./Shape";

// Max distance (px) a pointer may travel between down and up and still count as a
// tap. Beyond this the gesture is a scroll/swipe and must not place a shape. ~10px
// matches the platform "touch slop" so a deliberate tap with a little finger
// wobble still registers, but a drag to scroll the grid does not.
const TAP_SLOP = 10;
const TAP_SLOP_SQ = TAP_SLOP * TAP_SLOP;

// A single step cell in the sequencer grid. When "on" it shows the row's shape.
// Clicking toggles the step (handled by parent). The playhead/beat flags are
// cosmetic and driven by the Sequencer's step callback via App.

interface CellProps {
  on: boolean;
  shape: ShapeKind;
  color: string;
  isPlayhead: boolean;
  isBeatStart: boolean;
  readOnly?: boolean;
  onClick?: () => void;
  label?: string;
  /** Used by clear animation to map DOM cells back to sound metadata. */
  soundId?: string;
  step?: number;
  /** Result-screen feedback on player placements: green = correct, red = wrong. */
  feedback?: "correct" | "extra";
}

export function Cell({
  on,
  shape,
  color,
  isPlayhead,
  isBeatStart,
  readOnly,
  onClick,
  label,
  soundId,
  step,
  feedback,
}: CellProps) {
  const cls = [
    "cell",
    on && "cell--on",
    isPlayhead && "cell--playhead",
    isBeatStart && "cell--beat",
    isPlayhead && on && "cell--hit",
    feedback === "correct" && "cell--matched",
    feedback === "extra" && "cell--wrong",
  ]
    .filter(Boolean)
    .join(" ");

  const ariaLabel =
    feedback === "extra"
      ? `${label ?? "Step"} — wrong`
      : feedback === "correct"
        ? `${label ?? "Step"} — matched`
        : label;

  // Drive placement from the pointer event, not the synthesized click. On mobile,
  // fast taps on adjacent cells get coalesced into a double-tap whose synthetic
  // click is misrouted to the previously-tapped cell — silently toggling the shape
  // you just placed back off. Pointer events are dispatched directly to the cell
  // under the finger, so each tap lands where it should. The click handler is kept
  // for keyboard activation only (Enter/Space arrive as a click with detail 0 and
  // no preceding pointer event).
  //
  // Guard against scroll gestures: a swipe to scroll the grid (or page) often
  // starts on a cell and still delivers pointerup here. Record the pointer-down
  // position and only toggle if the finger stayed within TAP_SLOP — otherwise the
  // user was scrolling, not tapping.
  const downPos = useRef<{ x: number; y: number } | null>(null);
  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    downPos.current = { x: e.clientX, y: e.clientY };
  };
  const handlePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (!onClick || e.button !== 0) return;
    const start = downPos.current;
    downPos.current = null;
    if (start) {
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (dx * dx + dy * dy > TAP_SLOP_SQ) return; // moved too far — a swipe
    }
    onClick();
  };
  // Scroll takes over the gesture: the browser fires pointercancel (no pointerup),
  // so just drop the recorded start and place nothing.
  const handlePointerCancel = () => {
    downPos.current = null;
  };
  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (onClick && e.detail === 0) onClick();
  };

  return (
    <button
      type="button"
      className={cls}
      /* Feeds the placement-flash animation (cell-pop) the row's shape color. */
      style={{ "--cell-color": color } as CSSProperties}
      onPointerDown={readOnly ? undefined : handlePointerDown}
      onPointerUp={readOnly ? undefined : handlePointerUp}
      onPointerCancel={readOnly ? undefined : handlePointerCancel}
      onClick={readOnly ? undefined : handleClick}
      disabled={readOnly}
      aria-pressed={on}
      aria-label={ariaLabel}
      tabIndex={readOnly ? -1 : 0}
      data-sound={soundId}
      data-step={step}
    >
      {on && (
        <>
          <Shape className="cell__shape" kind={shape} color={color} />
          {/* Mounted with the shape so they animate once per placement, then
              sit inert at opacity 0. */}
          <span
            className="cell__sparks"
            /* Remount on each playhead hit so spark-fly restarts reliably. */
            key={isPlayhead && on ? "hit" : "rest"}
            aria-hidden="true"
          >
            <i className="cell__spark" />
            <i className="cell__spark" />
            <i className="cell__spark" />
            <i className="cell__spark" />
          </span>
        </>
      )}
    </button>
  );
}
