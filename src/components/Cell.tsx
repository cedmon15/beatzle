import type { CSSProperties, MouseEvent, PointerEvent } from "react";
import type { ShapeKind } from "../types";
import { Shape } from "./Shape";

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
  const handlePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (!onClick || e.button !== 0) return;
    onClick();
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
      onPointerUp={readOnly ? undefined : handlePointerUp}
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
