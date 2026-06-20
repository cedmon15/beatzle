import type { CellResult, ShapeKind } from "../types";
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
  /** Result-screen feedback: green for matched hits, red for missed beats. */
  feedback?: CellResult;
  /** Show the target shape inside an empty missed cell so the gap is obvious. */
  ghostShape?: boolean;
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
  ghostShape,
}: CellProps) {
  const cls = [
    "cell",
    on && "cell--on",
    isPlayhead && "cell--playhead",
    isBeatStart && "cell--beat",
    isPlayhead && on && "cell--hit",
    feedback === "correct" && "cell--matched",
    feedback === "missed" && "cell--missed",
  ]
    .filter(Boolean)
    .join(" ");

  const ariaLabel =
    feedback === "missed"
      ? `${label ?? "Step"} — missed`
      : feedback === "correct"
        ? `${label ?? "Step"} — matched`
        : label;

  return (
    <button
      type="button"
      className={cls}
      onClick={readOnly ? undefined : onClick}
      disabled={readOnly}
      aria-pressed={on}
      aria-label={ariaLabel}
      tabIndex={readOnly ? -1 : 0}
      data-sound={soundId}
      data-step={step}
    >
      {on && <Shape className="cell__shape" kind={shape} color={color} />}
      {ghostShape && !on && (
        <Shape className="cell__shape cell__shape--ghost" kind={shape} color="var(--bad)" />
      )}
    </button>
  );
}
