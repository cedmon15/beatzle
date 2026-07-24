import { useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, RefObject } from "react";
import { createPortal } from "react-dom";
import type { Pattern, SoundId } from "../types";
import type { CellRef } from "../game/patternEdit";
import {
  useGridSelection,
  type Rect,
  type StampMode,
} from "../hooks/useGridSelection";
import { SOUNDS } from "../game/sounds";
import { Shape } from "./Shape";

// Overlay for the desktop marquee tool. Owns the whole interaction (via
// useGridSelection) so a 60fps drag re-renders these few absolutely-positioned
// boxes instead of every cell in the grid above it.
//
// Everything is drawn in .grid content coordinates, so the layer pans with the
// cells for free when the wide 32-step grid scrolls — no scroll bookkeeping.
//
// Deliberately quiet: a rubber band, a frame, a landing preview, and one small
// tag on the frame naming the shortcut. No ruler, no readouts. The guidance is
// that the landing goes accent when the block would fall in time with the beat
// already on the grid, and that a refused paste shakes instead of doing nothing.

/** ⌘ reads as the paste key on a Mac; Ctrl everywhere else. Both are accepted. */
const PASTE_KEY_LABEL =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    ? "⌘V"
    : "Ctrl+V";

interface GridSelectionLayerProps {
  gridRef: RefObject<HTMLElement>;
  sounds: SoundId[];
  pattern: Pattern;
  steps: number;
  slotSpan: number;
  enabled: boolean;
  onStamp: (
    cells: CellRef[],
    dRow: number,
    dStep: number,
    mode: StampMode,
  ) => CellRef[] | void;
  onClearCells?: (cells: CellRef[]) => void;
  /** Ctrl+Z. Returns the selection the undone edit was working on, if any. */
  onUndo?: () => CellRef[] | null | void;
}

const box = (r: Rect): CSSProperties => ({
  left: `${r.x}px`,
  top: `${r.y}px`,
  width: `${r.w}px`,
  height: `${r.h}px`,
});

export function GridSelectionLayer({
  gridRef,
  sounds,
  pattern,
  steps,
  slotSpan,
  enabled,
  onStamp,
  onClearCells,
  onUndo,
}: GridSelectionLayerProps) {
  const view = useGridSelection({
    gridRef,
    sounds,
    pattern,
    steps,
    slotSpan,
    enabled,
    onStamp,
    onClearCells,
    onUndo,
  });

  const { selection, ghost, marquee, dragging, inPhase, pulse } = view;
  const count = selection?.cells.length ?? 0;

  // The shortcut tag rides on <body> in viewport coords, like the band: inside
  // the scrollport it would either be clipped by the wrap (which hides overflow
  // on both axes) or, worse, count as grid content and widen the scroll.
  const frameRef = useRef<HTMLDivElement>(null);
  const [tag, setTag] = useState<{ x: number; y: number; below: boolean } | null>(
    null,
  );
  useLayoutEffect(() => {
    const el = frameRef.current;
    // Hidden mid-drag: the ghost is the thing to read then, not the shortcut.
    if (!el || !selection || dragging) {
      setTag(null);
      return;
    }
    const place = () => {
      const r = el.getBoundingClientRect();
      const wrap = el.closest<HTMLElement>(".grid-wrap");
      const w = wrap?.getBoundingClientRect();
      // A block panned out of the scrollport takes its tag with it rather than
      // leaving it floating over whatever is next to the grid.
      if (w && (r.right < w.left || r.left > w.right)) {
        setTag(null);
        return;
      }
      // Normally sits above the block; flips under it when the block is high
      // enough on screen that the tag would go off the top.
      const below = r.top < 48;
      setTag({ x: r.left + r.width / 2, y: below ? r.bottom : r.top, below });
    };
    place();
    // Capture: the pan that matters is the grid wrap's, not the window's.
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
    // pulse.id remounts the frame to replay its animation, so re-measure then
    // too — otherwise `el` above is a detached node and the next scroll reads
    // an all-zero rect and flings the tag into the corner of the page.
  }, [selection, dragging, pulse?.id]);

  return (
    <>
      {/* The overlay itself is a pointer affordance (keyboard users still have
          every cell as a button), but announce what a drag just selected.
          aria-live rather than role="status" — the screens that host this grid
          already have a status region, and two would be ambiguous. */}
      <span className="sr-only" aria-live="polite">
        {selection
          ? `${count} shape${count === 1 ? "" : "s"} selected. Drag to move them, press Control V to repeat them in time, Delete to clear them, or Control Z to undo.`
          : ""}
      </span>
      {/* The band is drawn on <body> in viewport coords: it can be swept
          anywhere on the page, over anything, and it must not become part of
          the grid's scrollable content. */}
      {marquee &&
        createPortal(
          <div className="grid-select__marquee" style={box(marquee)} />,
          document.body,
        )}
      <div className="grid-select" aria-hidden="true">

      {/* Landing preview: hollow stamps at every destination cell. Goes accent
          when the copy would land in time with what's already placed. */}
      {ghost && (
        <div
          className={`grid-select__ghost${inPhase ? " grid-select__ghost--in-time" : ""}`}
          style={box(ghost.rect)}
        >
          {ghost.stamps.map((stamp) => (
            <span
              key={`${stamp.sound}:${stamp.step}`}
              className="grid-select__stamp"
              style={box({
                x: stamp.rect.x - ghost.rect.x,
                y: stamp.rect.y - ghost.rect.y,
                w: stamp.rect.w,
                h: stamp.rect.h,
              })}
            >
              <Shape
                className="cell__shape"
                kind={SOUNDS[stamp.sound].shape}
                color={`var(${SOUNDS[stamp.sound].colorVar})`}
              />
            </span>
          ))}
        </div>
      )}

      {selection && (
        // Keyed on the pulse id so a frame that lands on fresh shapes, or gets
        // a paste refused, remounts and replays its animation — including on a
        // repeat press. A band drawn by hand has no pulse and sits still.
        <div
          ref={frameRef}
          key={pulse?.id ?? "band"}
          className={`grid-select__frame${
            pulse?.kind === "land" ? " grid-select__frame--fresh" : ""
          }${pulse?.kind === "blocked" ? " grid-select__frame--blocked" : ""}${
            dragging ? " grid-select__frame--source" : ""
          }${dragging && inPhase ? " grid-select__frame--in-time" : ""}`}
          style={box(selection.rect)}
        />
      )}
      </div>
      {/* Shortcut tag. The tool is discovered by dragging a box, so the one
          thing worth naming is the key that isn't a drag. Flashes red with the
          frame when a paste is refused, so the answer to "why did nothing
          happen" is attached to the key that did nothing. */}
      {tag &&
        createPortal(
          <span
            key={pulse?.id ?? "band"}
            className={`grid-select__tag${
              tag.below ? " grid-select__tag--below" : ""
            }${pulse?.kind === "blocked" ? " grid-select__tag--blocked" : ""}`}
            style={{ left: `${tag.x}px`, top: `${tag.y}px` }}
            aria-hidden="true"
          >
            {PASTE_KEY_LABEL}
          </span>,
          document.body,
        )}
    </>
  );
}
