import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { CSSProperties, ReactElement } from "react";
import type { CellResult, Pattern, SoundId } from "../types";
import { cellResultAt } from "../game/scoring";
import { barSlotsFor } from "../game/grid";
import { spanOf } from "../game/generator";
import type { CellRef } from "../game/patternEdit";
import type { StampMode } from "../hooks/useGridSelection";
import { SOUNDS } from "../game/sounds";
import { noteGridPlacement } from "../game/kitHint";
import { Cell } from "./Cell";
import { GridSelectionLayer } from "./GridSelectionLayer";
import { Shape } from "./Shape";

// The step sequencer surface: one row per sound, one column per step. Used both
// as the interactive build grid and as the target preview on the result screen.
//
// Every grid is laid out on the same 16th-note bar: a low-resolution grid (4 or 8
// steps) places its cells at the slots they'd occupy on a full 16-step grid, with
// the in-between slots rendered as empty spacers. So a cell's horizontal position
// always maps to its moment in the bar, and beats line up no matter the step count
// (4 steps -> quarter notes one beat apart, 8 -> eighths, 16 -> sixteenths). The
// 16-slot row stacks as two halves (slots 1–8 then 9–16) when it would overflow.

interface GridProps {
  sounds: SoundId[];
  pattern: Pattern;
  steps: number;
  playhead: number;
  onToggle?: (sound: SoundId, step: number) => void;
  /** Row-label glyph tap — preview that instrument only (no isolation). */
  onSoundPreview?: (sound: SoundId) => void;
  readOnly?: boolean;
  mini?: boolean;
  /** Per-cell scoring from scorePattern; green/red highlights on placed cells only. */
  cellResults?: CellResult[];
  /** Daily hint/result feedback; colors labels without revealing which steps are missed. */
  rowResults?: CellResult[];
  /** Result feedback on phone: stack 8+8 even when the modal lane would fit one row. */
  forceWrap8?: boolean;
  /** Phone build screens: scroll (one row) or stacked (auto 8+8 wrap). Desktop omits this. */
  phoneLayout?: "scroll" | "stacked";
  /** Bumps to replay the horizontal scroll bounce (how-to tour tap-to-place step). */
  scrollHintNonce?: number;
  /** How-to row-label preview: re-apply phone scroll classes when dimming toggles. */
  placementBlocked?: boolean;
  /** Tour tap-to-place step fires its own bounce — skip the load-time duplicate. */
  deferAutoSwipeHint?: boolean;
  /** Result screens keep submitted scroll layout but hide tutorial/playback scroll chrome. */
  hidePhoneScrollChrome?: boolean;
  /**
   * When false, scroll mode stays manual (multiplayer build — players pan themselves).
   * Defaults true so phone/result scroll layouts still track the playhead.
   */
  followPlayhead?: boolean;
  /**
   * Party heat voting: keep the phone-scroll overflow look (large cells) and let
   * the playhead drive scrollLeft, but block user pan (wheel/touch) so the page
   * still scrolls. Adds `grid-wrap--lock-scroll`.
   */
  lockScroll?: boolean;
  /**
   * Build grids only: arm the desktop marquee tool (drag a box to select shapes,
   * then drag the box to move them / Ctrl+V to repeat them). Ignored on touch,
   * on read-only grids, and in the stacked 8+8 layout, where a unit has no
   * single bounding box.
   */
  selectable?: boolean;
  /**
   * Commit a marquee edit: write `cells` at an offset of `dRow` lanes / `dStep`
   * steps. `"move"` (a drag) vacates the originals, `"copy"` (Ctrl+V) keeps
   * them. Returning the cells actually written lets the block keep the selection.
   */
  onStampCells?: (
    cells: CellRef[],
    dRow: number,
    dStep: number,
    mode: StampMode,
  ) => CellRef[] | void;
  /** Delete on a live selection — turns those cells off. */
  onClearCells?: (cells: CellRef[]) => void;
  /**
   * Ctrl+Z — walk back one grid edit. Returns the selection to restore, if the
   * undone edit had one. Armed wherever the grid is editable on a fine pointer,
   * including layouts where the marquee itself can't run.
   */
  onUndo?: () => CellRef[] | null | void;
}

/** Mouse-driven pointer with hover: the marquee is meaningless without one. */
function hasFinePointer(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches
  );
}

const OVERFLOW_THRESHOLD = 28;
const SWIPE_HINT_DISTANCE = 14;
const SWIPE_HINT_DELAY_MS = 600;
const SWIPE_HINT_DURATION_MS = 650;
const SWIPE_HINT_CYCLES = 2;
const SWIPE_HINT_PAUSE_MS = 280;

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function syncScrollEdges(wrap: HTMLElement) {
  const overflow = wrap.scrollWidth - wrap.clientWidth;
  const hasOverflow = overflow > OVERFLOW_THRESHOLD;
  wrap.classList.toggle("grid-wrap--overflow", hasOverflow);
  if (!hasOverflow) {
    wrap.classList.add("grid-wrap--at-start", "grid-wrap--at-end");
    return;
  }
  const atStart = wrap.scrollLeft <= 2;
  const atEnd = wrap.scrollLeft + wrap.clientWidth >= wrap.scrollWidth - 2;
  wrap.classList.toggle("grid-wrap--at-start", atStart);
  wrap.classList.toggle("grid-wrap--at-end", atEnd);
}

/** Normalize wheel deltas to CSS pixels (mice often report line mode). */
function wheelDeltaPx(
  e: WheelEvent,
  axis: "x" | "y",
  wrap: HTMLElement,
): number {
  const raw = axis === "x" ? e.deltaX : e.deltaY;
  if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) return raw * 16;
  if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return raw * (axis === "x" ? wrap.clientWidth : wrap.clientHeight);
  }
  return raw;
}

/** Soft ease with a tiny overshoot — reads as a bounce without a big sweep. */
function easeOutBack(t: number): number {
  const c = 1.4;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function bounceOffset(t: number, distance: number): number {
  if (t <= 0.52) return distance * easeOutBack(t / 0.52);
  return distance * (1 - easeOutCubic((t - 0.52) / 0.48));
}

/** Subtle scroll bounces — moves the native thumb a few times, no extra chrome. */
function runSwipeHint(
  wrap: HTMLElement,
  distance: number,
  maxCycles = SWIPE_HINT_CYCLES,
): () => void {
  let cancelled = false;
  let raf = 0;
  let pauseTimer = 0;
  let cycle = 0;
  const startLeft = wrap.scrollLeft;

  wrap.classList.add("grid-wrap--swipe-hint");

  const finish = () => {
    wrap.scrollLeft = startLeft;
    wrap.classList.remove("grid-wrap--swipe-hint");
    syncScrollEdges(wrap);
  };

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    cancelAnimationFrame(raf);
    window.clearTimeout(pauseTimer);
    wrap.removeEventListener("touchstart", onUserInteract);
    wrap.removeEventListener("pointerdown", onUserInteract);
    finish();
  };

  const onUserInteract = () => cancel();

  wrap.addEventListener("touchstart", onUserInteract, { passive: true });
  wrap.addEventListener("pointerdown", onUserInteract);

  const runCycle = () => {
    if (cancelled) return;
    const start = performance.now();

    const step = (now: number) => {
      if (cancelled) return;
      const t = Math.min(1, (now - start) / SWIPE_HINT_DURATION_MS);
      wrap.scrollLeft = startLeft + bounceOffset(t, distance);
      if (t < 1) {
        raf = requestAnimationFrame(step);
        return;
      }

      cycle += 1;
      if (cycle >= maxCycles || cancelled) {
        cancel();
        return;
      }

      wrap.scrollLeft = startLeft;
      pauseTimer = window.setTimeout(runCycle, SWIPE_HINT_PAUSE_MS);
    };

    raf = requestAnimationFrame(step);
  };

  runCycle();
  return cancel;
}

/** ScrollLeft that parks the playhead ~36% across the cells viewport. */
function targetScrollForPlayheadCell(wrap: HTMLElement, cell: HTMLElement): number {
  const labelW = parseFloat(getComputedStyle(wrap).getPropertyValue("--label-w")) || 36;
  const row = cell.closest(".grid__row");
  const rowGap = row ? parseFloat(getComputedStyle(row).gap) || 12 : 12;
  const wrapRect = wrap.getBoundingClientRect();
  const cellRect = cell.getBoundingClientRect();
  const padL = parseFloat(getComputedStyle(wrap).paddingLeft) || 0;
  const padR = parseFloat(getComputedStyle(wrap).paddingRight) || 0;

  const cellsWidth = wrap.clientWidth - padL - padR - labelW - rowGap;
  if (cellsWidth <= 0) return wrap.scrollLeft;

  const cellCenterInContent =
    wrap.scrollLeft + (cellRect.left - wrapRect.left) + cellRect.width / 2;
  const target =
    cellCenterInContent - padL - labelW - rowGap - cellsWidth * 0.3;
  const maxScroll = wrap.scrollWidth - wrap.clientWidth;
  return Math.max(0, Math.min(target, maxScroll));
}

/** Minimum scrollLeft so the playhead column never clips the cells viewport. */
function minScrollKeepPlayheadVisible(wrap: HTMLElement, cell: HTMLElement): number {
  const labelW = parseFloat(getComputedStyle(wrap).getPropertyValue("--label-w")) || 36;
  const row = cell.closest(".grid__row");
  const rowGap = row ? parseFloat(getComputedStyle(row).gap) || 12 : 12;
  const wrapRect = wrap.getBoundingClientRect();
  const cellRect = cell.getBoundingClientRect();
  const padL = parseFloat(getComputedStyle(wrap).paddingLeft) || 0;
  const padR = parseFloat(getComputedStyle(wrap).paddingRight) || 0;

  const cellsLeft = wrapRect.left + padL + labelW + rowGap;
  const cellsRight = wrapRect.right - padR;
  const margin = 4;
  const maxScroll = wrap.scrollWidth - wrap.clientWidth;

  let scroll = wrap.scrollLeft;
  if (cellRect.right > cellsRight - margin) {
    scroll += cellRect.right - (cellsRight - margin);
  }
  if (cellRect.left < cellsLeft + margin) {
    scroll += cellRect.left - (cellsLeft + margin);
  }

  return Math.max(0, Math.min(scroll, maxScroll));
}

function firstRowPlayhead(wrap: HTMLElement): HTMLElement | null {
  return wrap.querySelector<HTMLElement>(".grid__row .cell--playhead");
}

function isPlayheadInView(wrap: HTMLElement, cell: HTMLElement): boolean {
  const labelW = parseFloat(getComputedStyle(wrap).getPropertyValue("--label-w")) || 36;
  const row = cell.closest(".grid__row");
  const rowGap = row ? parseFloat(getComputedStyle(row).gap) || 12 : 12;
  const wrapRect = wrap.getBoundingClientRect();
  const cellRect = cell.getBoundingClientRect();
  const padL = parseFloat(getComputedStyle(wrap).paddingLeft) || 0;
  const padR = parseFloat(getComputedStyle(wrap).paddingRight) || 0;
  const cellsLeft = wrapRect.left + padL + labelW + rowGap;
  const cellsRight = wrapRect.right - padR;
  const margin = 2;
  return (
    cellRect.right > cellsLeft + margin &&
    cellRect.left < cellsRight - margin
  );
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function measureSlotScrollTargets(wrap: HTMLElement): number[] {
  const row = wrap.querySelector(".grid__row");
  const lanes = row?.querySelectorAll(".grid__cells .grid__lane");
  const slotEls: HTMLElement[] = [];
  lanes?.forEach((lane) => {
    lane.querySelectorAll<HTMLElement>(".cell").forEach((cell) => slotEls.push(cell));
  });
  if (slotEls.length === 0) {
    row?.querySelectorAll<HTMLElement>(".grid__cells .cell").forEach((cell) => slotEls.push(cell));
  }
  return slotEls.map((cell) => targetScrollForPlayheadCell(wrap, cell));
}

function scrollForFractionalSlot(targets: number[], slot: number): number {
  if (targets.length === 0) return 0;
  const clamped = Math.max(0, Math.min(slot, targets.length - 1));
  const i = Math.floor(clamped);
  const f = clamped - i;
  const a = targets[i] ?? 0;
  const b = targets[Math.min(i + 1, targets.length - 1)] ?? a;
  return a + (b - a) * smoothstep(f);
}

function cellsViewportWidth(wrap: HTMLElement): number {
  const labelW = parseFloat(getComputedStyle(wrap).getPropertyValue("--label-w")) || 36;
  const row = wrap.querySelector(".grid__row");
  const rowGap = row ? parseFloat(getComputedStyle(row).gap) || 12 : 12;
  const padL = parseFloat(getComputedStyle(wrap).paddingLeft) || 0;
  const padR = parseFloat(getComputedStyle(wrap).paddingRight) || 0;
  return Math.max(0, wrap.clientWidth - padL - padR - labelW - rowGap);
}

/** RAF playhead pan: fractional lead + keep floor; anticipates loop wrap on last slots. */
function createPlayheadScrollDriver() {
  let wrap: HTMLElement | null = null;
  let raf = 0;
  let engaged = false;
  let lastSlot = -1;
  let lastSlotTime = 0;
  let msPerSlot = 150;
  let slotTargets: number[] = [];
  // Blend back toward slot 0 over the final N slots (not a fixed index — 32-step
  // versus grids would otherwise rewind scroll from slot 8 of 32).
  const WRAP_BLEND_SLOTS = 8;

  const tick = (now: number) => {
    if (!wrap || !engaged) return;

    const cell = firstRowPlayhead(wrap);
    if (!cell) {
      raf = requestAnimationFrame(tick);
      return;
    }

    const keep = minScrollKeepPlayheadVisible(wrap, cell);
    const inView = isPlayheadInView(wrap, cell);
    const wrapBlendStart = Math.max(0, slotTargets.length - WRAP_BLEND_SLOTS);

    let desired = keep;
    if (lastSlot >= 0) {
      const subProgress = Math.min(1, (now - lastSlotTime) / msPerSlot);
      const virtualSlot = lastSlot + subProgress;
      let lead = scrollForFractionalSlot(slotTargets, virtualSlot);

      // Blend toward slot 0 scroll during the last few slots so loop wrap never jumps.
      if (lastSlot >= wrapBlendStart && slotTargets.length > 0) {
        const blendT = smoothstep(
          (lastSlot + subProgress - wrapBlendStart) /
            Math.max(1, slotTargets.length - wrapBlendStart),
        );
        lead = lead + (slotTargets[0] - lead) * blendT;
      }

      desired = Math.max(lead, keep);
    }

    if (!inView) {
      wrap.scrollLeft = keep;
    } else if (
      lastSlot >= wrapBlendStart &&
      slotTargets.length > 0 &&
      desired < wrap.scrollLeft
    ) {
      // Loop rewind: drive scroll directly so we reach slot 0 before the wrap.
      wrap.scrollLeft = desired;
    } else if (prefersReducedMotion()) {
      wrap.scrollLeft = desired;
    } else {
      const diff = desired - wrap.scrollLeft;
      const vw = cellsViewportWidth(wrap);
      const maxStep = Math.max(4, vw * 0.032);
      if (Math.abs(diff) <= maxStep) {
        wrap.scrollLeft = desired;
      } else {
        wrap.scrollLeft += Math.sign(diff) * maxStep;
      }
      if (wrap.scrollLeft < keep) wrap.scrollLeft = keep;
    }

    syncScrollEdges(wrap);
    raf = requestAnimationFrame(tick);
  };

  return {
    follow(nextWrap: HTMLElement, playheadSlot: number, audioSteps: number) {
      const now = performance.now();

      if (!engaged || nextWrap !== wrap) {
        wrap = nextWrap;
        slotTargets = measureSlotScrollTargets(wrap);
      }

      engaged = true;
      msPerSlot = ((60 / 100) * 4) / Math.max(1, audioSteps) * 1000;

      if (playheadSlot !== lastSlot) {
        if (lastSlot >= 0) {
          const dt = now - lastSlotTime;
          if (dt > 50 && dt < 500) msPerSlot = msPerSlot * 0.65 + dt * 0.35;
        }

        lastSlot = playheadSlot;
        lastSlotTime = now;
      }

      if (!raf) raf = requestAnimationFrame(tick);
    },
    stop() {
      engaged = false;
      lastSlot = -1;
      slotTargets = [];
      cancelAnimationFrame(raf);
      raf = 0;
      wrap = null;
    },
  };
}

type PlayheadScrollDriver = ReturnType<typeof createPlayheadScrollDriver>;

// A bar is always one whole note (4 beats) split into `steps` playable cells, so
// the grid's resolution is 1/steps of a whole note: 4 steps -> a 1/4-note grid, 8
// -> 1/8, 16 -> 1/16. Shown as a caption so players know the grid's note value
// changes between puzzles (slow practice levels vs. the busier daily). The ghost
// cells between the playable ones are the finer subdivisions this puzzle skips.
export function gridResolutionLabel(steps: number): string {
  return `1/${Math.max(1, steps)}-note grid`;
}

export function Grid({
  sounds,
  pattern,
  steps,
  playhead,
  onToggle,
  onSoundPreview,
  readOnly,
  mini,
  cellResults,
  rowResults,
  forceWrap8,
  phoneLayout,
  scrollHintNonce = 0,
  placementBlocked = false,
  deferAutoSwipeHint = false,
  hidePhoneScrollChrome = false,
  followPlayhead = true,
  lockScroll = false,
  selectable = false,
  onStampCells,
  onClearCells,
  onUndo,
}: GridProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const swipeHintCancelRef = useRef<(() => void) | null>(null);
  const swipeHintTimerRef = useRef(0);
  const playheadScrollRef = useRef<PlayheadScrollDriver | null>(null);
  const playheadPanningRef = useRef(false);
  // Survives effect cleanup that strips grid-wrap--scroll — tour pans must not
  // be wiped when placementBlocked / deferAutoSwipeHint re-run this layout effect.
  const scrollModeArmedRef = useRef(false);
  if (!playheadScrollRef.current) {
    playheadScrollRef.current = createPlayheadScrollDriver();
  }
  // Spread onto the 16-slot bar when the step count divides it evenly; otherwise
  // fall back to the raw step count (no spreading) so odd grids still render.
  const barSlots = mini ? steps : barSlotsFor(steps);
  const slotSpan = barSlots / steps; // 1 (16-step), 2 (8-step), 4 (4-step)
  const splitLanes = !mini && barSlots >= 16;
  // A "wide" grid spans more than one 16-slot bar (the 32-step versus grid): it
  // overflows even on desktop, so its scroll/stacked modes need to scroll rather
  // than clip, and stacked splits into 16-step bars (barSlots/2) not 8+8.
  const wide = !mini && barSlots > 16;
  const [isWrapped, setIsWrapped] = useState(false);
  const [finePointer, setFinePointer] = useState(hasFinePointer);
  // Versus multi-cell hover: which span group (`${id}:${onset}`) the mouse is
  // over, so every tile in that hold can light its shared capsule. null = none.
  const [hoverSpan, setHoverSpan] = useState<string | null>(null);

  // Probe unwrapped width on resize; when a 16-step row would scroll, render two
  // stacked halves (all instruments × 8 steps each). Phone scroll mode keeps one row.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    const wrap = grid?.closest<HTMLElement>(".grid-wrap");
    if (!grid || !wrap) return;

    const clearScrollClasses = () => {
      wrap.classList.remove(
        "grid-wrap--scroll",
        "grid-wrap--phone-scroll",
        "grid-wrap--lock-scroll",
        "grid-wrap--overflow",
        "grid-wrap--at-start",
        "grid-wrap--at-end",
      );
    };

    if (!splitLanes) {
      grid.classList.remove("grid--wrap-8");
      clearScrollClasses();
      wrap.scrollLeft = 0;
      setIsWrapped(false);
      scrollModeArmedRef.current = false;
      return;
    }

    if (forceWrap8) {
      flushSync(() => setIsWrapped(true));
      grid.classList.add("grid--wrap-8");
      clearScrollClasses();
      wrap.scrollLeft = 0;
      scrollModeArmedRef.current = false;
      return;
    }

    // Phone scroll mode: single row, large cells, horizontal overflow. lockScroll
    // keeps that overflow look but clips the row so the page can still scroll.
    if (phoneLayout === "scroll") {
      const dismissSwipeHint = () => {
        window.clearTimeout(swipeHintTimerRef.current);
        swipeHintCancelRef.current?.();
        swipeHintCancelRef.current = null;
      };

      const scheduleSwipeHint = () => {
        dismissSwipeHint();
        if (prefersReducedMotion()) return;

        const overflow = wrap.scrollWidth - wrap.clientWidth;
        if (overflow <= OVERFLOW_THRESHOLD || wrap.scrollLeft > 2) return;

        swipeHintTimerRef.current = window.setTimeout(() => {
          const distance = Math.min(SWIPE_HINT_DISTANCE, overflow * 0.06);
          swipeHintCancelRef.current = runSwipeHint(wrap, distance);
        }, SWIPE_HINT_DELAY_MS);
      };

      // Only reset scroll when first entering scroll mode — effect re-runs from
      // tour placement gates must not wipe a pan that brought a column into view.
      const enteringScroll = !scrollModeArmedRef.current;
      scrollModeArmedRef.current = true;
      flushSync(() => setIsWrapped(false));
      grid.classList.remove("grid--wrap-8");
      wrap.classList.add("grid-wrap--scroll", "grid-wrap--phone-scroll");
      wrap.classList.toggle("grid-wrap--lock-scroll", lockScroll);
      if (enteringScroll) wrap.scrollLeft = 0;
      // Always mark overflow — playhead follow + versus-result right-fades need the class.
      // hidePhoneScrollChrome only suppresses swipe-hint / scroll-edge chrome updates.
      syncScrollEdges(wrap);
      // Locked voting rows stay clipped at scrollLeft 0 — no bounce hint.
      if (!lockScroll && !hidePhoneScrollChrome && !deferAutoSwipeHint) {
        scheduleSwipeHint();
      }

      const onScroll = () => {
        // Always track edges — result/versus right-fade masks clear on at-end.
        // hidePhoneScrollChrome only suppresses the swipe-hint bounce, not this.
        syncScrollEdges(wrap);
      };
      // Wheel pan lives in a separate effect (maps vertical → horizontal); touch /
      // pointer still cancel the load-time swipe hint here.
      const onUserSwipe = () => dismissSwipeHint();

      if (!lockScroll) {
        wrap.addEventListener("scroll", onScroll, { passive: true });
        wrap.addEventListener("touchstart", onUserSwipe, { passive: true });
        wrap.addEventListener("touchmove", onUserSwipe, { passive: true });
        wrap.addEventListener("pointerdown", onUserSwipe);
      }
      const ro = new ResizeObserver(() => {
        syncScrollEdges(wrap);
      });
      ro.observe(wrap);
      return () => {
        dismissSwipeHint();
        if (!lockScroll) {
          wrap.removeEventListener("scroll", onScroll);
          wrap.removeEventListener("touchstart", onUserSwipe);
          wrap.removeEventListener("touchmove", onUserSwipe);
          wrap.removeEventListener("pointerdown", onUserSwipe);
        }
        ro.disconnect();
        clearScrollClasses();
        wrap.classList.remove("grid-wrap--swipe-hint");
      };
    }

    // Auto-wrap: phone stacked preference or desktop/tablet default.
    scrollModeArmedRef.current = false;
    const sync = () => {
      grid.classList.remove("grid--wrap-8");
      clearScrollClasses();
      // Measure the single-row layout before deciding to stack two halves.
      flushSync(() => setIsWrapped(false));

      const overflow = wrap.scrollWidth - wrap.clientWidth;
      const shouldWrap = overflow > OVERFLOW_THRESHOLD;

      flushSync(() => setIsWrapped(shouldWrap));
      if (shouldWrap) {
        grid.classList.add("grid--wrap-8");
      }

      wrap.scrollLeft = 0;
    };

    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [
    splitLanes,
    sounds.length,
    forceWrap8,
    phoneLayout,
    lockScroll,
    placementBlocked,
    deferAutoSwipeHint,
    hidePhoneScrollChrome,
  ]);

  // Hardware mice lack easy sideways scroll — while the pointer is over a
  // horizontally overflowing step grid, map vertical wheel to scrollLeft
  // (trackpad deltaX still wins when it's the dominant axis). Feature: versus
  // / phone-scroll desktop pan without shift-key or trackpad.
  // lockScroll: block user pan only — playhead follow still drives scrollLeft.
  useEffect(() => {
    const grid = gridRef.current;
    const wrap = grid?.closest<HTMLElement>(".grid-wrap");
    if (!wrap) return;

    if (lockScroll) {
      // Kill native trackpad/shift-wheel horizontal pans so page scroll wins;
      // leave vertical alone (overflow-y is hidden, so it chains to the page).
      const onWheel = (e: WheelEvent) => {
        const maxScroll = wrap.scrollWidth - wrap.clientWidth;
        if (maxScroll <= OVERFLOW_THRESHOLD) return;
        const dx = wheelDeltaPx(e, "x", wrap);
        const dy = wheelDeltaPx(e, "y", wrap);
        if (Math.abs(dx) > Math.abs(dy) && dx !== 0) e.preventDefault();
      };
      wrap.addEventListener("wheel", onWheel, { passive: false });
      return () => wrap.removeEventListener("wheel", onWheel);
    }

    // While a pan is live the gesture belongs to the grid, edge or no edge (see
    // the latch below). Long enough to bridge the gaps between mouse-wheel
    // clicks and to ride out trackpad momentum; short enough that a deliberate
    // second scroll a moment later still gets the page.
    const LATCH_MS = 1000;
    let latchUntil = 0;

    const onWheel = (e: WheelEvent) => {
      const maxScroll = wrap.scrollWidth - wrap.clientWidth;
      if (maxScroll <= OVERFLOW_THRESHOLD) return;

      const dx = wheelDeltaPx(e, "x", wrap);
      const dy = wheelDeltaPx(e, "y", wrap);
      // Any wheel activity ends the load-time bounce hint.
      swipeHintCancelRef.current?.();
      swipeHintCancelRef.current = null;

      // Trackpad sideways / shift+wheel already report a dominant deltaX, and the
      // browser scrolls this overflow row horizontally on its own — natively, with
      // momentum and 1:1 tracking. Leave those alone (don't preventDefault, don't
      // re-drive scrollLeft) so the feel matches plain native horizontal scroll.
      // (overscroll-behavior-x: contain on the wrap keeps those from chaining.)
      // We only step in for a vertical wheel (mouse / vertical trackpad, no
      // sideways axis) to translate it into a horizontal pan.
      if (Math.abs(dx) > Math.abs(dy)) return;
      if (dy === 0) return;

      const now = performance.now();
      const panning = now < latchUntil;
      const next = Math.max(0, Math.min(maxScroll, wrap.scrollLeft + dy));

      if (next === wrap.scrollLeft) {
        // Out of grid in this direction. Handing the wheel straight to the page
        // here meant a pan that ran to the end threw the whole page down mid-
        // flick. So the gesture stays latched to the grid: keep swallowing until
        // the wheel goes quiet, then the next scroll is free to move the page.
        // A gesture that STARTS at the edge was never a pan, so it passes
        // through immediately and the page scrolls as usual.
        if (panning) {
          e.preventDefault();
          latchUntil = now + LATCH_MS;
        }
        return;
      }

      e.preventDefault();
      latchUntil = now + LATCH_MS;
      // Assign directly for an instant 1:1 pan. scroll-behavior is auto on this
      // wrap, so the pan never eases (smooth turned every wheel tick into a laggy,
      // catch-up animation — the "super unresponsive" feel).
      wrap.scrollLeft = next;
    };

    wrap.addEventListener("wheel", onWheel, { passive: false });
    return () => wrap.removeEventListener("wheel", onWheel);
  }, [phoneLayout, isWrapped, forceWrap8, lockScroll, steps, sounds.length, wide]);

  // How-to tour tap-to-place: two bounces then stop; any touch on the grid cancels.
  useLayoutEffect(() => {
    if (!scrollHintNonce) return;
    const grid = gridRef.current;
    const wrap = grid?.closest<HTMLElement>(".grid-wrap");
    if (
      !grid ||
      !wrap ||
      phoneLayout !== "scroll" ||
      hidePhoneScrollChrome ||
      prefersReducedMotion()
    ) {
      return;
    }

    const overflow = wrap.scrollWidth - wrap.clientWidth;
    if (overflow <= OVERFLOW_THRESHOLD) return;

    window.clearTimeout(swipeHintTimerRef.current);
    swipeHintCancelRef.current?.();
    const distance = Math.min(SWIPE_HINT_DISTANCE, overflow * 0.06);
    swipeHintCancelRef.current = runSwipeHint(wrap, distance);
  }, [scrollHintNonce, phoneLayout, hidePhoneScrollChrome]);

  // Phone scroll mode: smoothly pan with the playhead while the player's beat plays.
  useLayoutEffect(() => {
    const driver = playheadScrollRef.current;
    if (!driver) return;

    if (
      !followPlayhead ||
      phoneLayout !== "scroll" ||
      !splitLanes ||
      isWrapped ||
      playhead < 0
    ) {
      playheadPanningRef.current = false;
      driver.stop();
      return;
    }

    const grid = gridRef.current;
    const wrap = grid?.closest<HTMLElement>(".grid-wrap");
    // Geometric overflow (not only the class) so result screens with
    // hidePhoneScrollChrome still follow once the 32-step row is wider than the wrap.
    const overflows =
      !!wrap && wrap.scrollWidth - wrap.clientWidth > OVERFLOW_THRESHOLD;
    if (!grid || !wrap || !overflows) {
      driver.stop();
      return;
    }

    // Playback takes over from the load-time bounce hint.
    swipeHintCancelRef.current?.();
    swipeHintCancelRef.current = null;
    wrap.classList.add("grid-wrap--playhead-pan");

    // Re-anchor once at play start (far-cell taps can focus-scroll the row).
    if (!playheadPanningRef.current) {
      playheadPanningRef.current = true;
      const cell = firstRowPlayhead(wrap);
      if (cell) {
        wrap.scrollLeft = targetScrollForPlayheadCell(wrap, cell);
        syncScrollEdges(wrap);
      }
    }

    driver.follow(wrap, playhead, steps);

    return () => {
      wrap.classList.remove("grid-wrap--playhead-pan");
    };
  }, [playhead, phoneLayout, splitLanes, isWrapped, steps, followPlayhead]);

  useLayoutEffect(() => () => playheadScrollRef.current?.stop(), []);

  // Plugging in a mouse (or a tablet leaving desktop mode) arms/disarms the marquee.
  useEffect(() => {
    if (!selectable) return;
    const mq = window.matchMedia("(hover: hover) and (pointer: fine)");
    const sync = () => setFinePointer(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [selectable]);

  // The row is sized in slots, not steps. When stacked 8+8, the visible half is
  // half the bar (8 slots) so cells fit; otherwise the full bar's worth of slots.
  // phoneLayout === "scroll" wins over stale isWrapped so how-to never flashes 8+8.
  const showWrappedHalves = splitLanes && isWrapped && phoneLayout !== "scroll";
  const rowSteps = showWrappedHalves ? barSlots / 2 : barSlots;
  // Desktop pointer on an editable grid: enough for Ctrl+Z, which cares about
  // edits, not geometry.
  const canEdit =
    selectable && finePointer && !readOnly && !mini && !!onToggle && !!onStampCells;
  // Marquee select + stamp additionally needs one flat row per sound. The
  // stacked 8+8 layout is excluded because a selected block that straddles both
  // halves has no single on-screen bounding box.
  const canSelect = canEdit && !showWrappedHalves;
  const laneVars = {
    "--steps": barSlots,
    "--row-steps": rowSteps,
  } as CSSProperties;

  const renderCells = (id: SoundId, row: boolean[], start: number, end: number) => {
    const sound = SOUNDS[id];
    const color = `var(${sound.colorVar})`;
    // Multi-cell span sounds (Roll/Riser/…) keep one cell per step; onset shows
    // the glyph and mid/end solid-fill the hold. Only on 1:1 slot grids where
    // these versus sounds appear; low-res spread grids fall back to span 1.
    const span = slotSpan === 1 ? spanOf(id) : 1;
    const cells: ReactElement[] = [];
    for (let slot = start; slot < end; slot++) {
      // Empty slot between spread cells: a non-interactive placeholder that holds
      // the column so real cells land on their 16th-note positions. The playhead
      // is a display-slot index (0..barSlots-1) advancing one slot at a time, so it
      // sweeps across the ghost slots too — one cell lit at a moment.
      if (slot % slotSpan !== 0) {
        cells.push(
          <div
            key={`gap-${slot}`}
            className={`cell cell--spacer${playhead === slot ? " cell--playhead" : ""}`}
            aria-hidden="true"
          />
        );
        continue;
      }
      const step = slot / slotSpan;
      const isBeatStart = slot % 4 === 0;

      if (span > 1) {
        // Snap any column in the span block to its onset bit (pattern stores one
        // true at the start). Mid tiles are visual only — clicks still toggle onset.
        const onset = Math.floor(step / span) * span;
        const offset = step - onset;
        const noteOn = !!row[onset];
        const spanPart =
          offset === 0 ? "start" : offset === span - 1 ? "end" : "mid";
        // Playhead lights only the active column (same chrome as single-cell
        // keys) — not the whole hold. Span capsule stays for duration read.
        const raw = cellResults
          ? cellResultAt(cellResults, sounds, steps, id, onset)
          : undefined;
        const feedback =
          noteOn && raw === "correct"
            ? "correct"
            : noteOn && raw === "extra"
              ? "extra"
              : undefined;
        // Every tile of one hold shares this key so hovering any of them lights
        // the single onset capsule that spans the group.
        const spanKey = `${id}:${onset}`;
        cells.push(
          <Cell
            key={step}
            on={noteOn}
            shape={sound.shape}
            color={color}
            isPlayhead={playhead === slot}
            isBeatStart={isBeatStart}
            readOnly={readOnly}
            onClick={() => onToggle?.(id, onset)}
            label={
              offset === 0
                ? `${sound.label} step ${onset + 1}`
                : `${sound.label} step ${onset + 1} (hold)`
            }
            soundId={id}
            // Clear-fall / launch look up onsets; all span tiles share the onset step.
            step={onset}
            feedback={feedback}
            // Span footprint always marked (empty + filled) so the hold length
            // reads before the player places a note.
            spanPart={spanPart}
            spanLength={span}
            // Only the onset draws the capsule, so only it needs the lit class;
            // any tile in the group reports hover to set/clear hoverSpan.
            spanHovered={spanPart === "start" && hoverSpan === spanKey}
            onHover={(entering) =>
              setHoverSpan(entering ? spanKey : (prev) => (prev === spanKey ? null : prev))
            }
          />
        );
        continue;
      }

      const raw = cellResults
        ? cellResultAt(cellResults, sounds, steps, id, step)
        : undefined;
      // Result screen: only color cells the player filled — no ghost target hits.
      const feedback =
        raw === "correct" ? "correct" : raw === "extra" ? "extra" : undefined;
      cells.push(
        <Cell
          key={step}
          on={!!row[step]}
          shape={sound.shape}
          color={color}
          isPlayhead={playhead === slot}
          isBeatStart={isBeatStart}
          readOnly={readOnly}
          onClick={() => {
            // Feeds the "is this player using the kit as a brush?" watcher in
            // kitHint. Only notes are counted, not removals — and only here, the
            // one place every screen's cell taps pass through.
            if (onToggle && !row[step]) noteGridPlacement();
            onToggle?.(id, step);
          }}
          label={`${sound.label} step ${step + 1}`}
          soundId={id}
          step={step}
          feedback={feedback}
        />
      );
    }
    return cells;
  };

  const renderLabel = (id: SoundId) => {
    const sound = SOUNDS[id];
    const color = `var(${sound.colorVar})`;
    // A daily lane is exact only when it has neither missed nor extra hits.
    // Empty matches count because the player correctly left those steps blank.
    const rowCorrect = rowResults
      ? Array.from({ length: steps }, (_, step) =>
          cellResultAt(rowResults, sounds, steps, id, step),
        ).every((result) => result === "correct" || result === "emptyMatch")
      : undefined;
    const rowClass =
      rowCorrect === undefined
        ? ""
        : rowCorrect
          ? " grid__label--correct"
          : " grid__label--incorrect";
    const rowStatus =
      rowCorrect === undefined
        ? ""
        : rowCorrect
          ? " All steps correct."
          : " This row still needs changes.";
    const previewLabel = rowStatus
      ? `Hear ${sound.label}.${rowStatus}`
      : `Hear ${sound.label}`;
    const staticLabel = rowStatus ? `${sound.label}.${rowStatus}` : sound.label;
    const glyph = (
      <Shape className="cell__shape" kind={sound.shape} color={color} />
    );
    if (onSoundPreview) {
      return (
        <button
          type="button"
          className={`grid__label grid__label--btn${rowClass}`}
          data-tour="grid-label"
          data-row-result={
            rowCorrect === undefined ? undefined : rowCorrect ? "correct" : "incorrect"
          }
          onClick={() => onSoundPreview(id)}
          aria-label={previewLabel}
          title={previewLabel}
        >
          <span className="grid__label-glyph" aria-hidden="true">
            {glyph}
          </span>
          <span className="grid__label-text">{sound.label}</span>
        </button>
      );
    }
    return (
      <div
        className={`grid__label${rowClass}`}
        data-row-result={
          rowCorrect === undefined ? undefined : rowCorrect ? "correct" : "incorrect"
        }
        aria-label={staticLabel}
      >
        <span className="glyph">{glyph}</span>
        <span className="grid__label-text">{sound.label}</span>
      </div>
    );
  };

  const renderSoundRow = (id: SoundId, start: number, end: number) => {
    const row = pattern[id] ?? [];
    return (
      <div className="grid__row" key={start === 0 ? id : `${id}-high`}>
        {/* Square backing hides cells through the label's rounded corners in scroll mode. */}
        <div className="grid__label-backdrop">{renderLabel(id)}</div>
        <div className="grid__cells">{renderCells(id, row, start, end)}</div>
      </div>
    );
  };

  return (
    <div
      ref={gridRef}
      className={`grid${mini ? " grid--mini" : ""}${splitLanes ? " grid--split-16" : ""}${wide ? " grid--wide" : ""}${canSelect ? " grid--selectable" : ""}`}
      style={mini ? undefined : laneVars}
    >
      {/* Mounted on canEdit, not canSelect: the marquee stays disarmed in the
          stacked layout but Ctrl+Z keeps working there. */}
      {canEdit && onStampCells && (
        <GridSelectionLayer
          gridRef={gridRef}
          sounds={sounds}
          pattern={pattern}
          steps={steps}
          slotSpan={slotSpan}
          enabled={canSelect}
          onStamp={onStampCells}
          onClearCells={onClearCells}
          onUndo={onUndo}
        />
      )}
      {showWrappedHalves ? (
        <>
          <div className="grid__half">
            {sounds.map((id) => renderSoundRow(id, 0, barSlots / 2))}
          </div>
          <div className="grid__half">
            {sounds.map((id) => renderSoundRow(id, barSlots / 2, barSlots))}
          </div>
        </>
      ) : (
        // Flat row (no grid__lane wrappers) — scroll mode and desktop unwrapped.
        // Lane+display:contents used to collapse two halves; on some mobile
        // browsers that failed open and painted as stacked strips.
        sounds.map((id) => {
          const row = pattern[id] ?? [];
          return (
            <div className="grid__row" key={id}>
              {/* The backing becomes sticky with the label; fit layouts use display:contents. */}
              <div className="grid__label-backdrop">{renderLabel(id)}</div>
              <div
                className="grid__cells"
                style={
                  mini ? ({ "--steps": barSlots } as CSSProperties) : undefined
                }
              >
                {renderCells(id, row, 0, barSlots)}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
