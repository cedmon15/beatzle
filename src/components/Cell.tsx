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

/** Position inside a multi-cell span group (only set when that note is on). */
export type SpanPart = "start" | "mid" | "end";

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
  /**
   * Multi-cell span role (Riser/Roll/etc.). Always set for span lanes (empty or
   * filled) so the footprint groups before placement. When on, every tile in the
   * hold shows the shape (span-4 → 4 stamps). Pattern storage stays one onset bit.
   */
  spanPart?: SpanPart;
  /** Column count for the onset capsule (`--span-n`). */
  spanLength?: number;
  /**
   * Versus multi-cell hover: true while the mouse is over ANY cell in this span
   * group. Set only on the onset cell so its capsule ::before (which visually
   * covers the whole hold) can light up. Grid owns the hovered-group state.
   */
  spanHovered?: boolean;
  /** Mouse enter/leave for a span cell — reports group hover up to Grid. */
  onHover?: (entering: boolean) => void;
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
  spanPart,
  spanLength,
  spanHovered,
  onHover,
}: CellProps) {
  // Span holds stamp a shape in every occupied column (item 8 multi-cell notes).
  const showGlyph = on;
  // Stamp/sparks on whichever column the playhead is crossing.
  const hitFx = isPlayhead && showGlyph;
  // Onset playhead chrome lives on an inner face — lifting the start button
  // (transform) would stack its overflowing capsule over mid/end stamps.
  const spanOnsetPlayhead = spanPart === "start" && isPlayhead;

  const cls = [
    "cell",
    on && "cell--on",
    isPlayhead && "cell--playhead",
    isBeatStart && "cell--beat",
    hitFx && "cell--hit",
    feedback === "correct" && "cell--matched",
    feedback === "extra" && "cell--wrong",
    spanPart && `cell--span-${spanPart}`,
    spanPart && on && "cell--span-on",
    spanHovered && "cell--span-hover",
  ]
    .filter(Boolean)
    .join(" ");

  // --span-n sizes the start-cell capsule across N on-grid columns.
  const style = {
    "--cell-color": color,
    ...(spanPart === "start" && spanLength
      ? { "--span-n": String(spanLength) }
      : null),
  } as CSSProperties;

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
  // Versus span hover feedback: report only real mouse hovers so touch taps
  // (which also emit pointerenter) never leave the capsule stuck highlighted.
  const handlePointerEnter = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === "mouse") onHover?.(true);
  };
  const handlePointerLeave = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === "mouse") onHover?.(false);
  };

  return (
    <button
      type="button"
      className={cls}
      /* --cell-color / --span-n feed the span capsule on onset cells. */
      style={style}
      onPointerDown={readOnly ? undefined : handlePointerDown}
      onPointerUp={readOnly ? undefined : handlePointerUp}
      onPointerCancel={readOnly ? undefined : handlePointerCancel}
      onPointerEnter={readOnly || !onHover ? undefined : handlePointerEnter}
      onPointerLeave={readOnly || !onHover ? undefined : handlePointerLeave}
      onClick={readOnly ? undefined : handleClick}
      disabled={readOnly}
      aria-pressed={on}
      aria-label={ariaLabel}
      tabIndex={readOnly ? -1 : 0}
      data-sound={soundId}
      data-step={step}
    >
      {/* Span onset: playhead plate above ::before without elevating the capsule. */}
      {spanOnsetPlayhead && (
        <span className="cell__playhead-face" aria-hidden="true" />
      )}
      {showGlyph && (
        <>
          <Shape className="cell__shape" kind={shape} color={color} />
          {/* Mounted with the shape so they animate once per placement, then
              sit inert at opacity 0. */}
          <span
            className="cell__sparks"
            /* Remount on each playhead hit so spark-fly restarts reliably. Keyed on
               hitFx (not a rising-edge counter) on purpose: the remount when the
               playhead *leaves* re-fires the base .cell__spark animation, giving a
               second burst a step later. That trailing burst is the look — keep it. */
            key={hitFx ? "hit" : "rest"}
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
