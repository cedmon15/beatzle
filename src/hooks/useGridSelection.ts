import { useCallback, useEffect, useRef, useState } from "react";
import type { Pattern, SoundId } from "../types";
import { spanOf } from "../game/generator";
import { SLOTS_PER_BAR } from "../game/grid";
import { phaseInterval, repeatOffset, type CellRef } from "../game/patternEdit";

// Desktop marquee tool for the step grid: drag a box to select the shapes inside
// it, then work the whole block as one unit.
//
//   drag the box  → MOVE the block (pick it up, put it down)
//   Ctrl+V        → repeat it one in-time slot on (never overlapping itself)
//   Ctrl+Z        → take the last edit back
//   Delete        → clear the block
//
// Dragging used to copy, back when it was the only way to repeat a figure — so
// "place the punch on 1, 5, 9, 13" was one click plus three drags, each leaving
// its original behind. Ctrl+V does that job in three keypresses now, which frees
// a drag to mean the thing people actually reach for it to do: slide the shapes
// you already placed somewhere else, with nothing left behind to tidy up.
//
// The block stays selected wherever it lands, so moves, pastes and undos all
// chain without re-drawing a band.
//
// All geometry is measured from the real cell rects and stored in .grid-relative
// content coordinates, so it survives horizontal panning mid-drag (the wide
// 32-step versus grid scrolls, and edge auto-scroll pans it deliberately).
//
// This hook lives in the overlay component, not in Grid, so a 60fps drag
// re-renders a handful of absolutely-positioned boxes instead of every cell.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A drag relocates the block; Ctrl+V leaves the original and repeats it. */
export type StampMode = "move" | "copy";

/** One landing preview tile: where a copied shape would go. */
export interface GhostStamp {
  sound: SoundId;
  step: number;
  rect: Rect;
}

export interface SelectionView {
  /** A marquee or stamp drag is in flight. */
  dragging: boolean;
  /**
   * The rubber band, in VIEWPORT coordinates — it can be drawn anywhere on the
   * page, so it renders in a fixed-position portal on <body> rather than inside
   * the grid. (Drawing it inside the scrollport would also let it grow the very
   * content that edge auto-scroll measures.) Everything else here is in .grid
   * content coordinates.
   */
  marquee: Rect | null;
  selection: { rect: Rect; cells: CellRef[] } | null;
  ghost: { rect: Rect; stamps: GhostStamp[] } | null;
  /**
   * The copy would land in time with the rhythm already on the grid (see
   * phaseInterval). This is the only feedback the overlay gives about placement:
   * it either lights up or it doesn't.
   */
  inPhase: boolean;
  /**
   * The last thing that happened to this selection, and a nonce that changes
   * every time it happens again. The overlay re-keys the frame on the nonce so
   * the animation replays on a repeat press:
   *   "land"    — it jumped onto freshly written shapes (a drop, Ctrl+V, undo),
   *               so the frame pops the way placing a shape does.
   *   "blocked" — a Ctrl+V was refused, so the frame shakes and flashes red.
   * A band drawn by hand leaves this null and sits still.
   */
  pulse: { kind: "land" | "blocked"; id: number } | null;
}

const EMPTY_VIEW: SelectionView = {
  dragging: false,
  marquee: null,
  selection: null,
  ghost: null,
  inPhase: false,
  pulse: null,
};

/** Pointer travel before a press becomes a drag. Below this a cell still toggles. */
const DRAG_SLOP = 6;
/** Distance from the wrap edge where a drag starts panning the grid. */
const EDGE_ZONE = 56;
const EDGE_MAX_SPEED = 18;
/** Display slots per beat. Every grid lays out on a 16-slot, 4-beat bar. */
const SLOTS_PER_BEAT = SLOTS_PER_BAR / 4;

interface Band {
  start: number;
  end: number;
}

interface Probe {
  rows: Band[];
  slots: Band[];
  cells: Map<string, Rect>;
  body: Rect;
}

const cellKey = (sound: SoundId, step: number) => `${sound}:${step}`;

function bandIndex(bands: Band[], v: number): number {
  if (bands.length === 0) return -1;
  if (v < bands[0].start) return 0;
  for (let i = 0; i < bands.length; i++) {
    if (v <= bands[i].end) return i;
  }
  return bands.length - 1;
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
  );
}

function unionRect(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Off the grid the page still belongs to its own controls — a press on any of
 * these keeps it, so the tempo slider still drags and every button still clicks.
 * Inside the grid this test is skipped: cells and row labels are buttons too.
 */
const PAGE_CONTROLS =
  "a, button, input, select, textarea, label, summary, [role='button'], [role='slider'], [role='dialog'], [aria-modal='true'], [contenteditable='true']";

interface Gesture {
  pointerId: number;
  kind: "pending-marquee" | "pending-stamp" | "marquee" | "stamp";
  /** Press point in content coords (marquee anchor). */
  originX: number;
  originY: number;
  /** Press point in viewport coords (drag-slop test). */
  clientX: number;
  clientY: number;
  /** Cell under the press — the grab handle for a stamp drag. */
  anchorRow: number;
  anchorStep: number;
}

interface Options {
  gridRef: React.RefObject<HTMLElement>;
  sounds: SoundId[];
  pattern: Pattern;
  steps: number;
  /** Display slots per playable step: 1 (16/32-step), 2 (8-step), 4 (4-step). */
  slotSpan: number;
  enabled: boolean;
  /**
   * Write `cells` at the offset. `"move"` (a drag) vacates the originals;
   * `"copy"` (Ctrl+V) leaves them. Returns the cells actually written.
   */
  onStamp: (
    cells: CellRef[],
    dRow: number,
    dStep: number,
    mode: StampMode,
  ) => CellRef[] | void;
  onClearCells?: (cells: CellRef[]) => void;
  /** Ctrl+Z. Returns the selection to restore (the undone edit's source), if any. */
  onUndo?: () => CellRef[] | null | void;
}

export function useGridSelection({
  gridRef,
  sounds,
  pattern,
  steps,
  slotSpan,
  enabled,
  onStamp,
  onClearCells,
  onUndo,
}: Options): SelectionView {
  const [view, setView] = useState<SelectionView>(EMPTY_VIEW);
  const viewRef = useRef(view);
  viewRef.current = view;

  const probeRef = useRef<Probe | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const patternRef = useRef(pattern);
  patternRef.current = pattern;
  const soundsRef = useRef(sounds);
  soundsRef.current = sounds;
  const onStampRef = useRef(onStamp);
  onStampRef.current = onStamp;
  const onUndoRef = useRef(onUndo);
  onUndoRef.current = onUndo;
  // Ctrl+Z is armed whenever the layer is mounted, but a restored selection is
  // only painted where the marquee itself works (never in the stacked 8+8
  // layout, where a block has no single on-screen box).
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  // Monotonic id so a repeated land/refusal re-fires its animation.
  const pulseRef = useRef(0);

  // Last viewport position, so edge auto-scroll can re-derive the drag target
  // every frame while the content pans under a stationary pointer.
  const lastClientRef = useRef({ x: 0, y: 0 });
  const edgeRafRef = useRef(0);
  // The element the gesture is bound to (the scrollport, so a drag can start
  // anywhere in the grid area — padding, gutter, empty columns).
  const hostRef = useRef<HTMLElement | null>(null);
  // How far the wrap could scroll when the gesture began. Frozen for the whole
  // drag: the overlay boxes are absolutely positioned *inside* the scrollport, so
  // a live scrollWidth would grow as the marquee grows and edge auto-scroll would
  // chase its own tail off the end of the grid forever.
  const maxScrollRef = useRef(0);
  // Step interval that keeps a copy in time with what's already placed; measured
  // once per stamp drag from the selection + pattern.
  const periodRef = useRef<number | null>(null);
  // The band in content coords. `view.marquee` is the viewport copy used to
  // paint it; hit-testing has to happen against the grid, which scrolls.
  const marqueeContentRef = useRef<Rect | null>(null);
  // The offset the live stamp drag would apply. Kept here (not derived from the
  // ghost on drop) because out-of-range and span-quantized stamps drop or shift
  // tiles — the ghost's first tile is not a reliable witness of the delta.
  const stampDeltaRef = useRef({ dRow: 0, dStep: 0 });

  /** Measure every cell once per gesture, in coordinates that ignore scroll. */
  const buildProbe = useCallback((): Probe | null => {
    const grid = gridRef.current;
    if (!grid) return null;
    const gridRect = grid.getBoundingClientRect();
    const rowEls = grid.querySelectorAll<HTMLElement>(":scope > .grid__row");
    if (rowEls.length === 0) return null;

    const rows: Band[] = [];
    const slots: Band[] = [];
    const cells = new Map<string, Rect>();

    rowEls.forEach((rowEl, rowIndex) => {
      const cellsEl = rowEl.querySelector<HTMLElement>(".grid__cells");
      if (!cellsEl) return;
      const cellsRect = cellsEl.getBoundingClientRect();
      rows.push({
        start: cellsRect.top - gridRect.top,
        end: cellsRect.bottom - gridRect.top,
      });

      Array.from(cellsEl.children).forEach((node) => {
        const el = node as HTMLElement;
        const r = el.getBoundingClientRect();
        const rect: Rect = {
          x: r.left - gridRect.left,
          y: r.top - gridRect.top,
          w: r.width,
          h: r.height,
        };
        if (rowIndex === 0) {
          slots.push({ start: rect.x, end: rect.x + rect.w });
        }
        const sound = el.dataset.sound as SoundId | undefined;
        const step = el.dataset.step;
        // Every tile of a multi-cell hold reports its ONSET in data-step, so
        // first-wins keeps the onset column's rect (last-wins would anchor the
        // note at the far end of its hold and break every hit test).
        if (sound && step !== undefined) {
          const k = cellKey(sound, Number(step));
          if (!cells.has(k)) cells.set(k, rect);
        }
      });
    });

    if (rows.length === 0 || slots.length === 0) return null;
    const body: Rect = {
      x: slots[0].start,
      y: rows[0].start,
      w: slots[slots.length - 1].end - slots[0].start,
      h: rows[rows.length - 1].end - rows[0].start,
    };
    return { rows, slots, cells, body };
  }, [gridRef]);

  const ensureProbe = useCallback((): Probe | null => {
    if (!probeRef.current) probeRef.current = buildProbe();
    return probeRef.current;
  }, [buildProbe]);

  /** Content coords for a viewport point (grid moves as the wrap scrolls). */
  const toContent = useCallback(
    (clientX: number, clientY: number) => {
      const grid = gridRef.current;
      if (!grid) return null;
      const r = grid.getBoundingClientRect();
      return { x: clientX - r.left, y: clientY - r.top };
    },
    [gridRef],
  );

  const clearSelection = useCallback(() => {
    setView((prev) => (prev.selection ? { ...prev, selection: null } : prev));
  }, []);

  // ---------- selection maths ----------

  /**
   * A note's full on-screen footprint. Multi-cell sounds (Roll/Keys/…) store one
   * onset but occupy N columns, and every tile of the hold shares the onset's
   * data-step — so the width comes from the slot bands, not a second cell lookup.
   * Those sounds only ever render on 1:1 slot grids, hence slot index == step.
   */
  const noteRect = useCallback(
    (probe: Probe, sound: SoundId, step: number): Rect | null => {
      const base = probe.cells.get(cellKey(sound, step));
      if (!base) return null;
      const span = slotSpan === 1 ? spanOf(sound) : 1;
      if (span === 1) return base;
      const last = probe.slots[step + span - 1];
      return last ? { ...base, w: last.end - base.x } : base;
    },
    [slotSpan],
  );

  /** Placed shapes whose visual footprint overlaps the marquee box. */
  const cellsInRect = useCallback(
    (probe: Probe, box: Rect): CellRef[] => {
      const found: CellRef[] = [];
      const pat = patternRef.current;
      for (const sound of soundsRef.current) {
        const row = pat[sound];
        if (!row) continue;
        const span = slotSpan === 1 ? spanOf(sound) : 1;
        for (let step = 0; step < steps; step++) {
          if (!row[step]) continue;
          // Only onsets are real notes; a stray bit mid-hold isn't rendered.
          if (span > 1 && step % span !== 0) continue;
          const rect = noteRect(probe, sound, step);
          if (rect && rectsOverlap(rect, box)) found.push({ sound, step });
        }
      }
      return found;
    },
    [noteRect, slotSpan, steps],
  );

  const rectForCells = useCallback(
    (probe: Probe, cells: CellRef[]): Rect | null =>
      unionRect(
        cells
          .map((c) => noteRect(probe, c.sound, c.step))
          .filter((r): r is Rect => r !== null),
      ),
    [noteRect],
  );

  /** Landing preview — mirrors stampCells' lane/range/span rules exactly. */
  const ghostFor = useCallback(
    (probe: Probe, cells: CellRef[], dRow: number, dStep: number) => {
      const list = soundsRef.current;
      const stamps: GhostStamp[] = [];
      const seen = new Set<string>();
      for (const cell of cells) {
        const srcRow = list.indexOf(cell.sound);
        if (srcRow < 0) continue;
        const dest = list[srcRow + dRow];
        if (!dest) continue;
        const span = spanOf(dest);
        const raw = cell.step + dStep;
        const step = span > 1 ? Math.floor(raw / span) * span : raw;
        if (step < 0 || step >= steps) continue;
        const k = cellKey(dest, step);
        if (seen.has(k)) continue;
        const rect = noteRect(probe, dest, step);
        if (!rect) continue;
        seen.add(k);
        stamps.push({ sound: dest, step, rect });
      }
      const rect = unionRect(stamps.map((s) => s.rect));
      return rect ? { rect, stamps } : null;
    },
    [noteRect, steps],
  );

  /**
   * Pan the wrap the minimum needed to put `rect` on screen. A drag can't land
   * out of sight (the pointer is there, and edge auto-scroll has been panning
   * the whole time), but a keyboard action can: on the wide 32-step grid Ctrl+V
   * happily walks a block into bar 2, which is off the right of the scrollport
   * — shapes you only discover when Clear rains them in from off-screen.
   */
  const revealRect = useCallback(
    (rect: Rect) => {
      const grid = gridRef.current;
      const wrap = grid?.closest<HTMLElement>(".grid-wrap");
      if (!grid || !wrap) return;
      const max = wrap.scrollWidth - wrap.clientWidth;
      if (max <= 0) return;
      // Overlay rects are relative to .grid; scrollLeft is relative to the
      // wrap's content box. Convert once rather than assume they share an origin.
      const offset =
        grid.getBoundingClientRect().left -
        wrap.getBoundingClientRect().left +
        wrap.scrollLeft;
      const x0 = offset + rect.x;
      const x1 = x0 + rect.w;
      // Row labels are sticky over the left of the scrollport — clearing them
      // matters, not merely being inside the box.
      const labelW =
        grid
          .querySelector<HTMLElement>(".grid__label-backdrop")
          ?.getBoundingClientRect().width ?? 0;
      const pad = 12;
      const viewStart = wrap.scrollLeft + labelW + pad;
      const viewEnd = wrap.scrollLeft + wrap.clientWidth - pad;
      let next = wrap.scrollLeft;
      if (x1 > viewEnd) next += x1 - viewEnd;
      else if (x0 < viewStart) next -= viewStart - x0;
      next = Math.max(0, Math.min(max, next));
      if (next !== wrap.scrollLeft) wrap.scrollLeft = next;
    },
    [gridRef],
  );

  /**
   * Move the selection onto freshly written shapes and mark it fresh. Called
   * with whatever a write actually put down — where a drop or a Ctrl+V landed,
   * or the block an undo brought back — so the frame always sits on real cells
   * and the next drag/paste chains from there.
   *
   * The probe holds cell *geometry*, which doesn't depend on the pattern, so
   * this can measure the landing before React has re-rendered the grid.
   */
  const adoptCells = useCallback(
    (cells: CellRef[] | null | void) => {
      if (!enabledRef.current || !cells || cells.length === 0) return false;
      const probe = ensureProbe();
      if (!probe) return false;
      const rect = rectForCells(probe, cells);
      if (!rect) return false;
      revealRect(rect);
      setView({
        ...EMPTY_VIEW,
        selection: { rect, cells },
        pulse: { kind: "land", id: ++pulseRef.current },
      });
      return true;
    },
    [ensureProbe, rectForCells, revealRect],
  );

  /**
   * Say no, visibly. A refused Ctrl+V is otherwise indistinguishable from a
   * dead keyboard — the block shakes and flashes red instead of nothing at all.
   */
  const refuse = useCallback(() => {
    setView((prev) =>
      prev.selection
        ? { ...prev, pulse: { kind: "blocked", id: ++pulseRef.current } }
        : prev,
    );
  }, []);

  /**
   * Ctrl+V: drop another copy one in-time slot to the right — the phase the
   * drag ghost lights up for, raised far enough that the *whole* block clears
   * the selection box (odd multi-row marquees used to get a period shorter than
   * their span and land on top of themselves). No phase → one-block gap.
   * A copy that would run off the end is refused rather than truncated.
   */
  const repeatSelection = useCallback(() => {
    const sel = viewRef.current.selection;
    if (!sel) return;
    const offset = repeatOffset(
      patternRef.current,
      soundsRef.current,
      steps,
      sel.cells,
      Math.max(1, Math.round(SLOTS_PER_BEAT / slotSpan)),
    );
    if (!offset) return refuse();
    // Mirror stampCells' lane rules before committing to anything: every shape
    // has to fit, and the quantized landing has to actually be somewhere else
    // (a period shorter than a span lane's stride collapses back onto itself).
    let moved = false;
    for (const c of sel.cells) {
      const span = spanOf(c.sound);
      const raw = c.step + offset;
      const step = span > 1 ? Math.floor(raw / span) * span : raw;
      if (step >= steps) return refuse();
      if (step !== c.step) moved = true;
    }
    if (!moved) return refuse();
    if (!adoptCells(onStampRef.current(sel.cells, 0, offset, "copy"))) refuse();
  }, [adoptCells, refuse, slotSpan, steps]);

  // ---------- edge auto-scroll ----------

  const stopEdgeScroll = useCallback(() => {
    cancelAnimationFrame(edgeRafRef.current);
    edgeRafRef.current = 0;
  }, []);

  // ---------- the gesture ----------

  // One live handler identity for the whole gesture; refs keep it stable so the
  // window listeners never need re-binding mid-drag.
  const handleMoveRef = useRef<(x: number, y: number) => void>(() => {});

  const runGesture = useCallback(
    (clientX: number, clientY: number) => {
      const g = gestureRef.current;
      const probe = probeRef.current;
      if (!g || !probe) return;
      const pt = toContent(clientX, clientY);
      if (!pt) return;

      if (g.kind === "marquee") {
        const box: Rect = {
          x: Math.min(g.originX, pt.x),
          y: Math.min(g.originY, pt.y),
          w: Math.abs(pt.x - g.originX),
          h: Math.abs(pt.y - g.originY),
        };
        marqueeContentRef.current = box;
        // The anchor is held in content coords, so a band whose origin is over
        // the grid slides with it while edge auto-scroll pans.
        const grid = gridRef.current;
        const r = grid?.getBoundingClientRect();
        setView((prev) => ({
          ...prev,
          dragging: true,
          marquee: r
            ? { x: box.x + r.left, y: box.y + r.top, w: box.w, h: box.h }
            : null,
          ghost: null,
          inPhase: false,
        }));
        return;
      }

      if (g.kind !== "stamp") return;
      const sel = viewRef.current.selection;
      if (!sel) return;

      const row = bandIndex(probe.rows, pt.y);
      const slot = bandIndex(probe.slots, pt.x);
      const step = Math.min(steps - 1, Math.max(0, Math.floor(slot / slotSpan)));
      const dRow = row - g.anchorRow;
      const dStep = step - g.anchorStep;
      const ghost = ghostFor(probe, sel.cells, dRow, dStep);
      stampDeltaRef.current = { dRow, dStep };

      // Multiples count too: a block dropped two of its own lengths away is still
      // on the same grid of time as one dropped exactly one length away.
      const period = periodRef.current;
      const inPhase =
        !!ghost && !!period && dStep !== 0 && Math.abs(dStep) % period === 0;

      setView((prev) => ({
        ...prev,
        dragging: true,
        marquee: null,
        ghost,
        inPhase,
      }));
    },
    [ghostFor, gridRef, slotSpan, steps, toContent],
  );
  handleMoveRef.current = runGesture;

  /** Pan the wrap when a drag reaches its edge, so wide grids need no manual scroll. */
  const tickEdgeScroll = useCallback(() => {
    const grid = gridRef.current;
    const wrap = grid?.closest<HTMLElement>(".grid-wrap");
    const g = gestureRef.current;
    if (!wrap || !g || (g.kind !== "marquee" && g.kind !== "stamp")) {
      edgeRafRef.current = 0;
      return;
    }
    const max = maxScrollRef.current;
    if (max > 8) {
      const r = wrap.getBoundingClientRect();
      const { x } = lastClientRef.current;
      let delta = 0;
      if (x < r.left + EDGE_ZONE) {
        delta = -EDGE_MAX_SPEED * Math.min(1, (r.left + EDGE_ZONE - x) / EDGE_ZONE);
      } else if (x > r.right - EDGE_ZONE) {
        delta = EDGE_MAX_SPEED * Math.min(1, (x - (r.right - EDGE_ZONE)) / EDGE_ZONE);
      }
      if (delta !== 0) {
        const next = Math.max(0, Math.min(max, wrap.scrollLeft + delta));
        if (next !== wrap.scrollLeft) {
          wrap.scrollLeft = next;
          // Content moved under a stationary pointer — re-derive from the same
          // viewport point so the marquee/ghost keeps tracking.
          handleMoveRef.current(lastClientRef.current.x, lastClientRef.current.y);
        }
      }
    }
    edgeRafRef.current = requestAnimationFrame(tickEdgeScroll);
  }, [gridRef]);

  const endGesture = useCallback(
    (commit: boolean) => {
      const g = gestureRef.current;
      const band = marqueeContentRef.current;
      gestureRef.current = null;
      marqueeContentRef.current = null;
      stopEdgeScroll();
      document.body.classList.remove("is-grid-selecting");
      if (!g) return;

      const host = hostRef.current;
      if (host?.hasPointerCapture?.(g.pointerId)) {
        host.releasePointerCapture(g.pointerId);
      }

      const probe = probeRef.current;

      if (g.kind === "marquee" && commit && probe) {
        const cells = band ? cellsInRect(probe, band) : [];
        const rect = rectForCells(probe, cells);
        setView({
          ...EMPTY_VIEW,
          selection: rect && cells.length > 0 ? { rect, cells } : null,
        });
        return;
      }

      if (g.kind === "stamp" && commit) {
        const sel = viewRef.current.selection;
        const ghost = viewRef.current.ghost;
        const { dRow, dStep } = stampDeltaRef.current;
        if (sel && ghost && ghost.stamps.length > 0 && (dRow !== 0 || dStep !== 0)) {
          // A drag relocates the block, and the block stays selected where it
          // lands — the frame sits under the pointer on the shapes just moved,
          // ready for another drag, a Ctrl+V, or Delete with no re-banding.
          if (adoptCells(onStampRef.current(sel.cells, dRow, dStep, "move"))) {
            return;
          }
        }
      }

      // Everything else — a cancelled stamp, a sub-threshold press, a click on
      // bare page — dismisses. Identity-checked because every click on the page
      // reaches here, and most have nothing to clear.
      setView((prev) => (prev === EMPTY_VIEW ? prev : EMPTY_VIEW));
    },
    [adoptCells, cellsInRect, rectForCells, stopEdgeScroll],
  );

  // ---------- pointer wiring ----------

  useEffect(() => {
    if (!enabled) {
      setView(EMPTY_VIEW);
      probeRef.current = null;
      return;
    }
    const grid = gridRef.current;
    if (!grid) return;
    // The scrollport is what auto-scroll pans and what pointer capture binds to.
    const host = grid.closest<HTMLElement>(".grid-wrap") ?? grid;
    hostRef.current = host;

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType !== "mouse") return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      // Page scrollbars report on the document; dragging one is not a marquee.
      const doc = document.documentElement;
      if (e.clientX > doc.clientWidth || e.clientY > doc.clientHeight) return;

      const onFrame = !!target.closest(".grid-select__frame");
      // Anywhere on the page starts a band — off the grid too, so there is never
      // a thing you have to aim at first. Only the page's own controls are
      // exempt; inside the grid nothing is (cells and row labels are buttons).
      if (!onFrame && !host.contains(target) && target.closest(PAGE_CONTROLS)) {
        return;
      }

      const probe = ensureProbe();
      if (!probe) return;
      const pt = toContent(e.clientX, e.clientY);
      if (!pt) return;
      maxScrollRef.current = host.scrollWidth - host.clientWidth;

      const row = bandIndex(probe.rows, pt.y);
      const slot = bandIndex(probe.slots, pt.x);
      gestureRef.current = {
        pointerId: e.pointerId,
        kind: onFrame ? "pending-stamp" : "pending-marquee",
        originX: pt.x,
        originY: pt.y,
        clientX: e.clientX,
        clientY: e.clientY,
        anchorRow: row,
        anchorStep: Math.min(steps - 1, Math.max(0, Math.floor(slot / slotSpan))),
      };
      lastClientRef.current = { x: e.clientX, y: e.clientY };
    };

    const onPointerMove = (e: PointerEvent) => {
      const g = gestureRef.current;
      if (!g || e.pointerId !== g.pointerId) return;
      lastClientRef.current = { x: e.clientX, y: e.clientY };

      if (g.kind === "pending-marquee" || g.kind === "pending-stamp") {
        const dx = e.clientX - g.clientX;
        const dy = e.clientY - g.clientY;
        if (dx * dx + dy * dy < DRAG_SLOP * DRAG_SLOP) return;
        // Crossing the threshold captures the pointer to the grid, which also
        // steals the pending pointerup from the cell under the press — so a drag
        // that starts on a placed shape never toggles it off.
        g.kind = g.kind === "pending-stamp" ? "stamp" : "marquee";
        if (g.kind === "marquee") {
          clearSelection();
        } else {
          const sel = viewRef.current.selection;
          periodRef.current = sel
            ? phaseInterval(
                patternRef.current,
                soundsRef.current,
                steps,
                sel.cells,
                Math.max(1, Math.round(SLOTS_PER_BEAT / slotSpan)),
              )
            : null;
        }
        try {
          host.setPointerCapture(g.pointerId);
        } catch {
          /* pointer already gone — window listeners still finish the gesture */
        }
        document.body.classList.add("is-grid-selecting");
        if (!edgeRafRef.current) {
          edgeRafRef.current = requestAnimationFrame(tickEdgeScroll);
        }
      }
      handleMoveRef.current(e.clientX, e.clientY);
    };

    const onPointerUp = (e: PointerEvent) => {
      const g = gestureRef.current;
      if (!g || e.pointerId !== g.pointerId) return;
      endGesture(true);
    };

    const onPointerCancel = (e: PointerEvent) => {
      const g = gestureRef.current;
      if (!g || e.pointerId !== g.pointerId) return;
      endGesture(false);
    };

    // A drag would otherwise paint a text selection across the row labels.
    const onSelectStart = (e: Event) => {
      const g = gestureRef.current;
      if (g && (g.kind === "marquee" || g.kind === "stamp")) e.preventDefault();
    };

    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    document.addEventListener("selectstart", onSelectStart);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      document.removeEventListener("selectstart", onSelectStart);
      stopEdgeScroll();
      document.body.classList.remove("is-grid-selecting");
    };
  }, [
    clearSelection,
    enabled,
    endGesture,
    ensureProbe,
    gridRef,
    slotSpan,
    steps,
    stopEdgeScroll,
    tickEdgeScroll,
    toContent,
  ]);

  // Keys that act on a live selection: Escape drops it, Delete clears the
  // shapes, Ctrl+V repeats it in time.
  useEffect(() => {
    if (!enabled || !view.selection) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape") {
        clearSelection();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        repeatSelection();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        onClearCells?.(view.selection!.cells);
        clearSelection();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clearSelection, enabled, onClearCells, repeatSelection, view.selection]);

  // Ctrl+Z walks back one grid edit — any edit on the screen, not only marquee
  // ones. Deliberately separate from the effect above: undo needs no selection,
  // and it stays live in layouts where the marquee itself is disarmed.
  useEffect(() => {
    if (!onUndo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== "z") return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      e.preventDefault();
      // Whatever the undone edit was selecting comes back selected with it, so
      // an accidental drop is one keypress from being tried again.
      adoptCells(onUndoRef.current?.());
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [adoptCells, onUndo]);

  // Geometry moves with the panel, the kit, or the step count: drop the probe and
  // any selection rather than painting a frame at a stale position. Keyed by the
  // kit's contents, not the array identity — call sites rebuild that array freely.
  const kitKey = sounds.join(",");
  useEffect(() => {
    probeRef.current = null;
    setView(EMPTY_VIEW);
  }, [kitKey, steps, slotSpan, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const grid = gridRef.current;
    const wrap = grid?.closest<HTMLElement>(".grid-wrap");
    if (!wrap) return;
    const ro = new ResizeObserver(() => {
      if (gestureRef.current) return; // never yank geometry mid-drag
      probeRef.current = null;
      setView(EMPTY_VIEW);
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [enabled, gridRef]);

  // Clear/Generate/opponent-driven pattern swaps can empty the selected cells.
  useEffect(() => {
    const sel = viewRef.current.selection;
    if (!sel) return;
    const alive = sel.cells.filter((c) => pattern[c.sound]?.[c.step]);
    if (alive.length === sel.cells.length) return;
    setView((prev) => {
      if (!prev.selection) return prev;
      const probe = probeRef.current;
      const rect = probe ? rectForCells(probe, alive) : null;
      return alive.length === 0 || !rect
        ? { ...prev, selection: null }
        : { ...prev, selection: { rect, cells: alive } };
    });
  }, [pattern, rectForCells]);

  return view;
}
