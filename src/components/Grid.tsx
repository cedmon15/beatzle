import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { CSSProperties, ReactElement } from "react";
import type { CellResult, Pattern, SoundId } from "../types";
import { cellResultAt } from "../game/scoring";
import { barSlotsFor } from "../game/grid";
import { spanOf } from "../game/generator";
import { SOUNDS } from "../game/sounds";
import { Cell } from "./Cell";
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

    // Phone scroll mode: single row, horizontal scroll, sticky labels.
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
      if (enteringScroll) wrap.scrollLeft = 0;
      // Always mark overflow — playhead follow + versus-result right-fades need the class.
      // hidePhoneScrollChrome only suppresses swipe-hint / scroll-edge chrome updates.
      syncScrollEdges(wrap);
      // Tour tap-to-place (step 4) schedules its own bounce — avoid a double jiggle.
      if (!hidePhoneScrollChrome && !deferAutoSwipeHint) {
        scheduleSwipeHint();
      }

      const onScroll = () => {
        // Skip at-start/at-end toggles when chrome is hidden so SP ResultModal keeps
        // its right-only fade (the phone-scroll left fade would dissolve sticky labels).
        if (!hidePhoneScrollChrome) syncScrollEdges(wrap);
      };
      // Wheel pan lives in a separate effect (maps vertical → horizontal); touch /
      // pointer still cancel the load-time swipe hint here.
      const onUserSwipe = () => dismissSwipeHint();

      wrap.addEventListener("scroll", onScroll, { passive: true });
      wrap.addEventListener("touchstart", onUserSwipe, { passive: true });
      wrap.addEventListener("touchmove", onUserSwipe, { passive: true });
      wrap.addEventListener("pointerdown", onUserSwipe);
      const ro = new ResizeObserver(() => {
        syncScrollEdges(wrap);
      });
      ro.observe(wrap);
      return () => {
        dismissSwipeHint();
        wrap.removeEventListener("scroll", onScroll);
        wrap.removeEventListener("touchstart", onUserSwipe);
        wrap.removeEventListener("touchmove", onUserSwipe);
        wrap.removeEventListener("pointerdown", onUserSwipe);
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
    placementBlocked,
    deferAutoSwipeHint,
    hidePhoneScrollChrome,
  ]);

  // Hardware mice lack easy sideways scroll — while the pointer is over a
  // horizontally overflowing step grid, map vertical wheel to scrollLeft
  // (trackpad deltaX still wins when it's the dominant axis). Feature: versus
  // / phone-scroll desktop pan without shift-key or trackpad.
  useEffect(() => {
    const grid = gridRef.current;
    const wrap = grid?.closest<HTMLElement>(".grid-wrap");
    if (!wrap) return;

    const onWheel = (e: WheelEvent) => {
      const maxScroll = wrap.scrollWidth - wrap.clientWidth;
      if (maxScroll <= OVERFLOW_THRESHOLD) return;

      const dx = wheelDeltaPx(e, "x", wrap);
      const dy = wheelDeltaPx(e, "y", wrap);
      // Dominant axis: trackpad sideways uses deltaX; mouse wheel / vertical
      // trackpad swipe uses deltaY → horizontal pan. Shift+wheel is already
      // "horizontal intent" on mice (overflow-y is hidden, so we apply it).
      const delta = Math.abs(dx) > Math.abs(dy) ? dx : dy;
      if (delta === 0) return;

      const next = Math.max(0, Math.min(maxScroll, wrap.scrollLeft + delta));
      // At an edge in that direction — don't trap the page scroll.
      if (next === wrap.scrollLeft) return;

      e.preventDefault();
      swipeHintCancelRef.current?.();
      swipeHintCancelRef.current = null;
      // Instant: CSS scroll-behavior:smooth would ease every wheel tick.
      wrap.scrollTo({ left: next, behavior: "auto" });
    };

    wrap.addEventListener("wheel", onWheel, { passive: false });
    return () => wrap.removeEventListener("wheel", onWheel);
  }, [phoneLayout, isWrapped, forceWrap8, steps, sounds.length, wide]);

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

  // The row is sized in slots, not steps. When stacked 8+8, the visible half is
  // half the bar (8 slots) so cells fit; otherwise the full bar's worth of slots.
  // phoneLayout === "scroll" wins over stale isWrapped so how-to never flashes 8+8.
  const showWrappedHalves = splitLanes && isWrapped && phoneLayout !== "scroll";
  const rowSteps = showWrappedHalves ? barSlots / 2 : barSlots;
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
          onClick={() => onToggle?.(id, step)}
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
      className={`grid${mini ? " grid--mini" : ""}${splitLanes ? " grid--split-16" : ""}${wide ? " grid--wide" : ""}`}
      style={mini ? undefined : laneVars}
    >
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
