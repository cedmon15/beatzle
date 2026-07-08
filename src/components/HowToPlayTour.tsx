import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { PlaySource } from "../hooks/useGame";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { noteSoundHintClickOut } from "../game/firstVisit";
import type { SoundId } from "../types";

// Interactive tour for Daily/Practice puzzle screens. Dims the page, brightens
// the active control in-place, and auto-advances when the player performs each
// action (play → stop on transport steps; preview/grid steps use Next).

export type TourTarget =
  | "stage"
  | "play-target"
  | "play-player"
  | "check"
  | "palette"
  | "grid"
  | "grid-labels"
  | "grid-body"
  | "loop"
  // The grid column where two target sounds stack — spotlit on the level-2
  // isolation lesson. Resolved from the live `overlapStep`, not a data-tour tag.
  | "overlap-column"
  // First-column cells at step 0 — loop-repeat orange flash lesson on level 2.
  | "loop-anchor-column";

interface TourStep {
  target: TourTarget;
  title: string;
  body: ReactNode;
  bodyPlaying?: ReactNode;
  /** Step 1 uses a centered callout with no in-page target highlight. */
  centered?: boolean;
  /** Continue/Got it/Next — no auto-advance from game actions. */
  manualAdvance?: boolean;
  /** Play steps wait for this source, then for stop (source === null). */
  waitForPlaySource?: "target" | "player";
  /** Play steps: show Next (not auto-advance on stop); Next unlocks after first play. */
  advanceOnNextAfterPlay?: "target" | "player";
  /** Copy after the player has heard at least one pass (idle, advanceOnNextAfterPlay). */
  bodyAfterPlay?: ReactNode;
  /** Gate the step: the player must place this many shapes before the target
   *  control unlocks (until then the grid is highlighted and the control inert). */
  requirePlacements?: number;
  /** Gate the step (level-1 coaching): the submit stays locked behind the scrim
   *  until the player's grid exactly matches the target. While locked, the grid
   *  and both play buttons are lit so they can compare and fix it first. */
  requireMatch?: boolean;
  /** View-only grid spotlight: keep the step grid lit but ignore cell taps
   *  (phone stacked-view explainer before "Tap to place"). */
  blockGridPlacement?: boolean;
  /** Pin the bounce arrow to the primary target even when the callout overlaps
   *  (level-2 loop-marker lesson — layout shifts when Play becomes Stop). */
  pinArrow?: boolean;
  /** Level-2 loop lesson: advance once the player turns loop on. */
  waitForLoopOn?: boolean;
  /** Auto-advance once the player isolates a layer during target playback. */
  waitForLayerPeek?: boolean;
  /** Layer-peek gate: only this kit shape is spotlit and tappable until armed. */
  requireIsolateSound?: SoundId;
  /** Extra elements to spotlight alongside the primary target (not measured for callout placement). */
  alsoHighlight?: TourTarget[];
  /** Shown on the layer-peek step once a layer is armed but playback hasn't started. */
  bodyArmed?: ReactNode;
  /** Shown on the final layer-peek step after the player hears a focused layer. */
  bodyDone?: ReactNode;
}

const BASE_TOUR_STEPS: TourStep[] = [
  {
    target: "stage",
    title: "Your goal",
    centered: true,
    manualAdvance: true,
    body: (
      <>
        You&apos;re recreating a hidden beat. Listen carefully, then match the
        pattern on the step grid.
      </>
    ),
  },
  {
    target: "play-target",
    title: "Hear the beat",
    waitForPlaySource: "target",
    body: (
      <>
        Press <strong>Play the beat</strong> to listen to what you&apos;re
        copying.
      </>
    ),
    bodyPlaying: (
      <>
        Nice — now press <strong>Stop</strong> when you&apos;re ready to build.
      </>
    ),
  },
  {
    target: "grid-labels",
    title: "Hear each sound",
    manualAdvance: true,
    body: (
      <>
        Tap a <strong>row label</strong> on the step grid to preview that
        instrument. Each row is one sound in the beat.
      </>
    ),
  },
  {
    target: "grid-body",
    title: "Tap to place",
    manualAdvance: true,
    body: (
      <>
        Tap cells on the <strong>Step grid</strong> to place or remove shapes.
        Each row is one sound; each column is one moment in time.
      </>
    ),
  },
  {
    target: "play-player",
    title: "Hear yours",
    waitForPlaySource: "player",
    requirePlacements: 3,
    alsoHighlight: ["grid-body"],
    body: (
      <>
        Press <strong>Play yours</strong> to compare your version.
      </>
    ),
    bodyPlaying: (
      <>
        Press <strong>Stop</strong> when you&apos;re done listening.
      </>
    ),
  },
  {
    target: "check",
    title: "Score it",
    manualAdvance: true,
    body: (
      <>
        When you have at least one shape placed, press <strong>Check it</strong>{" "}
        to see your match %.
      </>
    ),
  },
];

/** Optional final step teaching the layer-peek mechanic (multi-sound kits only). */
function layerPeekStep(): TourStep {
  return {
    target: "palette",
    title: "Focus a layer",
    waitForLayerPeek: true,
    body: (
      <>
        Stuck? Tap a shape in <strong>Your kit</strong> to focus that shape — it
        lights up. Then press <strong>Play the beat</strong> to hear it solo.
        Peeks are only used when you play with a shape focused.
      </>
    ),
    bodyArmed: (
      <>
        Layer focused — now press <strong>Play the beat</strong> to hear just
        that instrument.
      </>
    ),
    bodyDone: (
      <>
        Nice — you heard one layer on its own. Press <strong>Got it</strong> when
        you&apos;re ready.
      </>
    ),
  };
}

// Guided tutorial, level 1: the basics, on a single-sound 4-step grid. Includes
// the "we start you slow, the grid unlocks finer steps later" idea (req 4).
const GUIDED_L1_STEPS: TourStep[] = [
  {
    target: "stage",
    title: "Welcome",
    centered: true,
    manualAdvance: true,
    body: (
      <>
        Let&apos;s learn by playing. You&apos;re recreating a hidden beat — listen,
        then match it on the step grid.
      </>
    ),
  },
  {
    target: "play-target",
    title: "Hear the beat",
    waitForPlaySource: "target",
    // L1 coaching: hear the beat as many times as they want, then Next (gated on first play).
    advanceOnNextAfterPlay: "target",
    body: (
      <>
        Press <strong>Play the beat</strong> to hear what you&apos;re copying — it
        plays the bar once.
      </>
    ),
    bodyPlaying: (
      <>
        Wait for it to finish, or press <strong>Stop</strong> to cut it short.
      </>
    ),
    bodyAfterPlay: (
      <>
        Press <strong>Next</strong> when you&apos;re ready — or play the beat again.
      </>
    ),
  },
  {
    target: "grid-labels",
    title: "Hear the sound",
    manualAdvance: true,
    body: (
      <>
        Tap the <strong>row label</strong> on the step grid to hear that
        shape. Each row is one sound in the beat.
      </>
    ),
  },
  {
    target: "grid-body",
    title: "Tap to place",
    manualAdvance: true,
    body: (
      <>
        Tap cells on the <strong>Step grid</strong> to drop or remove a shape.
        Each column is one moment in time. Place some shapes to get started!
      </>
    ),
  },
  {
    target: "grid",
    title: "We start you slow",
    manualAdvance: true,
    body: (
      <>
        We&apos;ll start with <strong>slower, more spaced-out notes</strong> to
        practice — faster ones unlock as you go.
      </>
    ),
  },
  {
    target: "play-player",
    title: "Hear yours",
    waitForPlaySource: "player",
    requirePlacements: 2,
    alsoHighlight: ["grid-body"],
    body: (
      <>
        Press <strong>Play yours</strong> to compare your version with the beat —
        it'll play one time.
      </>
    ),
    bodyPlaying: (
      <>
        Wait for it to finish, or press <strong>Stop</strong> to cut it short.
      </>
    ),
  },
  {
    // Level-1 hand-holding: the submit (Check) stays locked behind the scrim
    // until the player's grid exactly matches the target. While locked the grid
    // and both play buttons are lit so they can A/B compare and fill the gaps.
    // Once it matches, the spotlight moves to Check, which bridges into level 2.
    target: "check",
    title: "Match it",
    requireMatch: true,
    body: (
      <>
        That&apos;s the beat! Press <strong>Check it</strong> to lock in your
        perfect match, then <strong>Next ▸</strong> for level 2.
      </>
    ),
  },
];

/** Level-2 guided flow segments — intro ends with free build; isolation runs post-submit. */
export type GuidedSegment = "l2-intro" | "l2-isolation";

/** Post-submit isolation lesson copy depends on how the player did on their first try. */
export type IsolationVariant = "missed" | "perfectNoPeek" | "perfectWithPeek";

// Guided tutorial, level 2 intro: two sounds + loop, then free build before isolation.
const GUIDED_L2_INTRO_STEPS: TourStep[] = [
  {
    target: "stage",
    title: "Two sounds now",
    centered: true,
    manualAdvance: true,
    body: (
      <>
        Your kit has <strong>two</strong> shapes now: Boom and Crack. Same idea —
        but you have to pick the layers apart.
      </>
    ),
  },
  {
    target: "loop",
    title: "Loop it",
    waitForLoopOn: true,
    body: (
      <>
        Level 1 played each pass once. Tap <strong>Loop</strong> to turn it on —
        the beat will repeat while you work.
      </>
    ),
  },
  {
    target: "loop-anchor-column",
    title: "Looping the beat",
    waitForPlaySource: "target",
    // Level-2 loop-marker lesson: hear the beat once before advancing.
    advanceOnNextAfterPlay: "target",
    alsoHighlight: ["play-target"],
    blockGridPlacement: true,
    // Arrow must stay on the first column while the player hears the loop marker.
    pinArrow: true,
    body: (
      <>
        Press <strong>Play the beat</strong> and watch the <strong>first column</strong>{" "}
        flash <strong>orange</strong> each time the beat starts over.
      </>
    ),
    bodyPlaying: (
      <>
        The orange flash marks when and where the beat restarts. Press <strong>Stop</strong> when
        you&apos;re done listening.
      </>
    ),
    bodyAfterPlay: (
      <>
        Press <strong>Next</strong> when you&apos;re ready — or play again to watch the
        marker.
      </>
    ),
  },
  {
    target: "stage",
    title: "Your turn",
    centered: true,
    manualAdvance: true,
    body: (
      <>
        Listen on loop, place shapes on the grid, then press{" "}
        <strong>Check it</strong> when you think you&apos;ve got it.
      </>
    ),
  },
];

/** Interactive isolation step — shared across post-submit variants. */
function guidedL2IsolationStep(): TourStep {
  return {
    target: "palette",
    title: "Isolate a layer",
    waitForLayerPeek: true,
    // Level-2 coaching: the overlap lesson always starts by focusing Boom.
    requireIsolateSound: "bass",
    body: (
      <>
        Tap <strong>Boom</strong> in <strong>Your kit</strong> to focus that layer,
        then press <strong>Play the beat</strong> to hear it on its own.
      </>
    ),
    bodyArmed: (
      <>
        Layer focused — now press <strong>Play the beat</strong> to hear just
        that instrument.
      </>
    ),
    bodyDone: (
      <>
        You&apos;re currently hearing <strong>only the Booms</strong> in the target beat. try counting
        how many booms you hear in one loop of the beat.
      </>
    ),
  };
}

/** Preamble copy for the post-submit isolation lesson (variant-specific). */
function guidedL2IsolationPreamble(variant: IsolationVariant): TourStep {
  const bodies: Record<IsolationVariant, ReactNode> = {
    missed: (
      <>
        Not quite — when Boom and Crack land on the <strong>same step</strong>,
        it&apos;s easy to miss one. Try <strong>focusing a layer</strong> to hear
        each sound separately.
      </>
    ),
    perfectNoPeek: (
      <>
        Perfect match! Here&apos;s a pro tip for tougher beats: you can{" "}
        <strong>focus a layer</strong> to hear one shape at a time while the beat
        plays.
      </>
    ),
    perfectWithPeek: (
      <>
        You nailed it — and you already figured out layer focus. Let&apos;s walk
        through what that does so you can use it on harder levels.
      </>
    ),
  };
  return {
    target: "stage",
    title: variant === "missed" ? "Catch what you missed" : "Focus a layer",
    centered: true,
    manualAdvance: true,
    body: bodies[variant],
  };
}

function guidedL2IsolationSteps(variant: IsolationVariant): TourStep[] {
  return [guidedL2IsolationPreamble(variant), guidedL2IsolationStep()];
}

/** Phone-only explainer: 16-step grids stack 8+8; playhead sweeps top row then bottom. */
const MOBILE_STACKED_VIEW_STEP: TourStep = {
  target: "grid-body",
  title: "Stacked view",
  manualAdvance: true,
  // Grid is spotlit for context but placement unlocks on the next step.
  blockGridPlacement: true,
  body: (
    <>
      A full bar splits into <strong>two rows</strong>. When you press <strong>Play</strong>, you hear the top row first, then the bottom.
    </>
  ),
};

/** Insert the stacked-view lesson at step 4 (after row-label preview, before tap-to-place). */
function injectMobileStackedStep(steps: TourStep[]): TourStep[] {
  return [...steps.slice(0, 3), MOBILE_STACKED_VIEW_STEP, ...steps.slice(3)];
}

interface TourStepOptions {
  guided: boolean;
  level: number;
  canPeek: boolean;
  isMobile: boolean;
  guidedSegment?: GuidedSegment;
  isolationVariant?: IsolationVariant;
}

function getTourSteps({
  guided,
  level,
  canPeek,
  isMobile,
  guidedSegment,
  isolationVariant = "missed",
}: TourStepOptions): TourStep[] {
  if (guided) {
    if (level <= 1) {
      const base = GUIDED_L1_STEPS;
      return isMobile ? injectMobileStackedStep(base) : base;
    }
    if (guidedSegment === "l2-isolation") {
      return guidedL2IsolationSteps(isolationVariant);
    }
    return GUIDED_L2_INTRO_STEPS;
  }
  // Non-guided (daily "Try isolating a layer →" link): in-place tour on the puzzle screen.
  const base = isMobile ? injectMobileStackedStep(BASE_TOUR_STEPS) : BASE_TOUR_STEPS;
  return canPeek
    ? [...base, layerPeekStep()]
    : base.filter((s) => !s.waitForLayerPeek);
}

const TARGET_PAD = 4;
const CALLOUT_GAP = 16;
const CALLOUT_W = 440;
const TOUR_TARGET_CLASS = "tour-target--active";

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

type ArrowDir = "up" | "down" | "left" | "right";

interface ArrowSpec {
  dir: ArrowDir;
  /** Fixed viewport position of the arrow's top-left corner. */
  top: number;
  left: number;
}

interface CalloutPlacement {
  top: number;
  left: number;
  maxWidth: number;
  /** Decorative arrow pinned to the highlighted control, pointing at it. */
  arrow: ArrowSpec | null;
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(n, max));
}

const ARROW_SIZE = 40;
/** Must match `.tour-arrow` width/height in the phone breakpoint (global.css). */
const ARROW_SIZE_COMPACT = 28;
const ARROW_NUDGE = 2; // tip almost touches the control

/** Pin an arrow next to the target control, on the side facing the callout, so it
 *  always points at the button to press regardless of where the callout docks.
 *  Returns null only when the callout overlaps the target (e.g. the oversized grid). */
function deriveArrow(
  top: number,
  left: number,
  cw: number,
  calloutH: number,
  rect: TargetRect,
  vw: number,
  vh: number,
  arrowSize = ARROW_SIZE
): ArrowSpec | null {
  const callout = { top, left, bottom: top + calloutH, right: left + cw };
  const tTop = rect.top;
  const tBottom = rect.top + rect.height;
  const tLeft = rect.left;
  const tRight = rect.left + rect.width;
  const tCx = rect.left + rect.width / 2;
  const tCy = rect.top + rect.height / 2;
  const half = arrowSize / 2;
  const m = 8;
  const clampX = (x: number) => clamp(x, m, vw - arrowSize - m);
  const clampY = (y: number) => clamp(y, m, vh - arrowSize - m);

  // Callout below the target → arrow sits just under the target, pointing up at it.
  if (callout.top >= tBottom) {
    return { dir: "up", top: clampY(tBottom + ARROW_NUDGE), left: clampX(tCx - half) };
  }
  // Callout above → arrow sits just over the target, pointing down.
  if (callout.bottom <= tTop) {
    return { dir: "down", top: clampY(tTop - arrowSize - ARROW_NUDGE), left: clampX(tCx - half) };
  }
  // Callout to the right → arrow sits just left of the target, pointing right.
  if (callout.left >= tRight) {
    return { dir: "right", top: clampY(tCy - half), left: clampX(tLeft - arrowSize - ARROW_NUDGE) };
  }
  // Callout to the left → arrow sits just right of the target, pointing left.
  if (callout.right <= tLeft) {
    return { dir: "left", top: clampY(tCy - half), left: clampX(tRight + ARROW_NUDGE) };
  }
  return null;
}

/** Fallback arrow when placeCallout overlap logic would hide it — keeps the loop-marker
 *  column pointed at while Play/Stop text reflows during the level-2 beat-1 lesson. */
function fallbackArrow(
  rect: TargetRect,
  vw: number,
  vh: number,
  arrowSize = ARROW_SIZE
): ArrowSpec {
  const half = arrowSize / 2;
  const m = 8;
  const tCx = rect.left + rect.width / 2;
  const tBottom = rect.top + rect.height;
  const clampX = (x: number) => clamp(x, m, vw - arrowSize - m);
  const clampY = (y: number) => clamp(y, m, vh - arrowSize - m);
  return {
    dir: "up",
    top: clampY(tBottom + ARROW_NUDGE),
    left: clampX(tCx - half),
  };
}

interface PlaceCalloutOpts {
  /** Phone layout: narrower card, tighter margins (matches .tour-callout--compact CSS). */
  compact?: boolean;
  /** Pin under the status bar — used when transport must stay tappable (Match it gate). */
  forceTop?: boolean;
  /** Keep the bounce arrow on the target when overlap logic would drop it. */
  pinArrow?: boolean;
}

/** Pick a callout position that stays clear of the highlighted target. */
function placeCallout(
  rect: TargetRect | null,
  calloutH: number,
  vw: number,
  vh: number,
  centered: boolean,
  opts: PlaceCalloutOpts = {}
): CalloutPlacement {
  const compact = opts.compact ?? false;
  const margin = compact ? 8 : 16;
  const gap = compact ? 10 : CALLOUT_GAP;
  const safeBottom = margin + 8;
  const arrowSize = compact ? ARROW_SIZE_COMPACT : ARROW_SIZE;
  const cw = compact
    ? Math.min(300, vw - margin * 2)
    : Math.min(CALLOUT_W, vw - margin * 2);

  if (opts.forceTop) {
    return {
      top: margin,
      left: clamp((vw - cw) / 2, margin, vw - cw - margin),
      maxWidth: cw,
      arrow: null,
    };
  }

  if (centered || !rect) {
    return {
      top: clamp((vh - calloutH) / 2, margin, vh - calloutH - safeBottom),
      left: (vw - cw) / 2,
      maxWidth: cw,
      arrow: null,
    };
  }

  const hole = {
    top: rect.top,
    left: rect.left,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
  };

  const overlapsHole = (top: number, left: number) => {
    const pad = gap;
    const r = { top, left, bottom: top + calloutH, right: left + cw };
    return !(
      r.bottom < hole.top - pad ||
      r.top > hole.bottom + pad ||
      r.right < hole.left - pad ||
      r.left > hole.right + pad
    );
  };

  const candidates: { top: number; left: number; score: number }[] = [];
  const centerLeft = clamp(hole.left + rect.width / 2 - cw / 2, margin, vw - cw - margin);

  const belowTop = hole.bottom + gap;
  if (belowTop + calloutH <= vh - safeBottom) {
    candidates.push({
      top: belowTop,
      left: centerLeft,
      score: 1000 + (vh - belowTop - calloutH),
    });
  }

  const aboveTop = hole.top - gap - calloutH;
  if (aboveTop >= margin) {
    candidates.push({
      top: aboveTop,
      left: centerLeft,
      score: 900 + aboveTop,
    });
  }

  // Side placement when target spans most of the width (palette / grid on phone).
  const sideTop = clamp(hole.top, margin, vh - calloutH - safeBottom);
  if (hole.left > cw + margin * 2) {
    candidates.push({
      top: sideTop,
      left: margin,
      score: 500,
    });
  }
  if (vw - hole.right > cw + margin * 2) {
    candidates.push({
      top: sideTop,
      left: vw - cw - margin,
      score: 500,
    });
  }

  // Top dock — good when the target sits in the lower half (grid / kit on phone).
  candidates.push({
    top: margin,
    left: (vw - cw) / 2,
    score: compact ? 980 : 450,
  });

  // Bottom dock — last resort for cramped layouts.
  candidates.push({
    top: vh - calloutH - safeBottom,
    left: (vw - cw) / 2,
    score: 100,
  });

  const valid = candidates.filter((c) => !overlapsHole(c.top, c.left));
  if (valid.length) {
    const pick = valid.sort((a, b) => b.score - a.score)[0];
    const arrow =
      deriveArrow(pick.top, pick.left, cw, calloutH, rect, vw, vh, arrowSize) ??
      (opts.pinArrow ? fallbackArrow(rect, vw, vh, arrowSize) : null);
    return {
      top: pick.top,
      left: pick.left,
      maxWidth: cw,
      arrow,
    };
  }

  // Nothing fits fully clear (tall callout on a short viewport). Pick the candidate
  // that covers the target the LEAST so the controls the player must reach stay
  // tappable — pinning blindly to the top can bury an upper-middle grid.
  const overlapWith = (top: number, left: number) => {
    const ix = Math.max(
      0,
      Math.min(left + cw, hole.right) - Math.max(left, hole.left)
    );
    const iy = Math.max(
      0,
      Math.min(top + calloutH, hole.bottom) - Math.max(top, hole.top)
    );
    return ix * iy;
  };
  const least = [...candidates].sort((a, b) => {
    const oa = overlapWith(a.top, a.left);
    const ob = overlapWith(b.top, b.left);
    return oa - ob || b.score - a.score;
  })[0];
  const arrow =
    deriveArrow(least.top, least.left, cw, calloutH, rect, vw, vh, arrowSize) ??
    (opts.pinArrow ? fallbackArrow(rect, vw, vh, arrowSize) : null);
  return {
    top: least.top,
    left: least.left,
    maxWidth: cw,
    arrow,
  };
}

function measureTarget(
  target: TourTarget,
  overlapStep = -1,
  requiredIsolateSound?: SoundId
): TargetRect | null {
  const els = resolveTourElements(target, overlapStep, requiredIsolateSound);
  if (els.length === 0) return null;
  if (els.length === 1) {
    const r = els[0].getBoundingClientRect();
    return {
      top: r.top - TARGET_PAD,
      left: r.left - TARGET_PAD,
      width: r.width + TARGET_PAD * 2,
      height: r.height + TARGET_PAD * 2,
    };
  }
  let top = Infinity;
  let left = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    top = Math.min(top, r.top);
    left = Math.min(left, r.left);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  return {
    top: top - TARGET_PAD,
    left: left - TARGET_PAD,
    width: right - left + TARGET_PAD * 2,
    height: bottom - top + TARGET_PAD * 2,
  };
}

/** Bounding box of every spotlit control — keeps the callout off also-highlighted buttons. */
function measureTargetUnion(
  targets: TourTarget[],
  overlapStep = -1,
  requiredIsolateSound?: SoundId
): TargetRect | null {
  let top = Infinity;
  let left = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const target of targets) {
    const rect = measureTarget(target, overlapStep, requiredIsolateSound);
    if (!rect) continue;
    top = Math.min(top, rect.top);
    left = Math.min(left, rect.left);
    right = Math.max(right, rect.left + rect.width);
    bottom = Math.max(bottom, rect.top + rect.height);
  }
  if (!Number.isFinite(top)) return null;
  return { top, left, width: right - left, height: bottom - top };
}

/** Map a tour target to the DOM node(s) to spotlight and measure. */
function resolveTourElements(
  target: TourTarget,
  overlapStep = -1,
  requiredIsolateSound?: SoundId
): Element[] {
  if (target === "grid-labels") {
    return [...document.querySelectorAll('[data-tour="grid-label"]')];
  }
  if (target === "overlap-column") {
    // The cells (both rows) sitting on the step where two sounds stack.
    if (overlapStep < 0) return [];
    return [...document.querySelectorAll(`[data-step="${overlapStep}"]`)];
  }
  if (target === "loop-anchor-column") {
    // Beat-1 column — both sound rows at step 0 for the loop-marker lesson.
    return [...document.querySelectorAll('[data-step="0"]')];
  }
  if (target === "palette" && requiredIsolateSound) {
    const chip = document.querySelector(
      `[data-tour="palette"] [data-sound="${requiredIsolateSound}"]`
    );
    return chip ? [chip] : [];
  }
  const el = document.querySelector(`[data-tour="${target}"]`);
  return el ? [el] : [];
}

function clearTargetHighlights() {
  document.querySelectorAll(`.${TOUR_TARGET_CLASS}`).forEach((el) => {
    el.classList.remove(TOUR_TARGET_CLASS);
  });
}

/** Imperative spotlight — React-owned nodes (grid labels, cells) drop the class on re-render. */
function syncTargetHighlights(
  open: boolean,
  centered: boolean,
  targets: TourTarget[],
  overlapStep: number,
  requiredIsolateSound?: SoundId
) {
  clearTargetHighlights();
  if (!open || centered) return;
  const els = targets.flatMap((t) =>
    resolveTourElements(t, overlapStep, requiredIsolateSound)
  );
  els.forEach((el) => el.classList.add(TOUR_TARGET_CLASS));
}

const ARROW_ROT: Record<ArrowDir, string> = {
  right: "rotate(0deg)",
  down: "rotate(90deg)",
  left: "rotate(180deg)",
  up: "rotate(-90deg)",
};

/** Chunky Bauhaus block-arrow that bounces toward the highlighted control. */
function TourArrow({ dir, top, left }: { dir: ArrowDir; top: number; left: number }) {
  const style: CSSProperties = {
    ["--arrow-rot" as string]: ARROW_ROT[dir],
    top,
    left,
  };

  return (
    <div className="tour-arrow" style={style} aria-hidden="true">
      <svg viewBox="0 0 52 52" role="presentation">
        {/* Block arrow pointing right; hard offset ink shadow behind the fill. */}
        <g transform="translate(3 3)" fill="var(--ink)" stroke="var(--ink)">
          <path
            d="M4 18 H26 V10 L44 24 L26 38 V30 H4 Z"
            strokeWidth={6}
            strokeLinejoin="round"
          />
        </g>
        <path
          d="M4 18 H26 V10 L44 24 L26 38 V30 H4 Z"
          fill="var(--accent)"
          stroke="var(--ink)"
          strokeWidth={6}
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

interface HowToPlayTourProps {
  open: boolean;
  onClose: () => void;
  source: PlaySource;
  isolatedSounds: ReadonlySet<SoundId>;
  /** Live count of shapes placed on the grid — gates the "Hear yours" step. */
  placedCount: number;
  /** Live diff vs the target — drives the level-1 "Match it" submit gate. */
  missingCount?: number;
  extraCount?: number;
  /** When false (e.g. level 1), the focus step is omitted so the tour cannot stall. */
  canPeek: boolean;
  /** Guided practice tutorial (launched from "How to play"): level-scripted steps. */
  guided?: boolean;
  /** Current practice level — selects the level-1 vs level-2 guided step set. */
  level?: number;
  /** Grid step where two target sounds stack, for the level-2 isolation spotlight (-1 = none). */
  overlapStep?: number;
  /** Open directly on the final "Focus a layer" step (used by the daily feedback link). */
  startAtFocusStep?: boolean;
  /** Level-2 guided segment — intro (pre-build) vs isolation (post-submit). */
  guidedSegment?: GuidedSegment;
  /** Drives post-submit isolation preamble copy on level 2. */
  isolationVariant?: IsolationVariant;
  /** Fired when a level-2 guided segment finishes via Got it (not early dismiss). */
  onGuidedSegmentComplete?: (segment: GuidedSegment) => void;
  onStopPlayback: () => void;
  /** Cosmetic grid column index — grid re-renders clobber imperative tour classes. */
  playhead: number;
  /** Loop toggle state — drives the level-2 "Loop it" interactive step. */
  loopPlayback: boolean;
  /** True while the active step spotlights the grid but must not accept placements. */
  onGridPlacementBlocked?: (blocked: boolean) => void;
  /** Echo of Puzzle's placement-block flag — grid cells re-render disabled and drop
   *  imperative tour classes; re-sync spotlights once this flips. */
  gridPlacementBlocked?: boolean;
}

type PlayPhase = "idle" | "playing";

export function HowToPlayTour({
  open,
  onClose,
  source,
  isolatedSounds,
  placedCount,
  missingCount = 0,
  extraCount = 0,
  canPeek,
  guided = false,
  level = 1,
  overlapStep = -1,
  startAtFocusStep,
  guidedSegment,
  isolationVariant = "missed",
  onGuidedSegmentComplete,
  onStopPlayback,
  playhead,
  loopPlayback,
  onGridPlacementBlocked,
  gridPlacementBlocked = false,
}: HowToPlayTourProps) {
  const [step, setStep] = useState(0);
  const [playPhase, setPlayPhase] = useState<PlayPhase>("idle");
  /** advanceOnNextAfterPlay steps: Next stays disabled until the first play tap. */
  const [hasPlayedOnStep, setHasPlayedOnStep] = useState(false);
  const calloutRef = useRef<HTMLDivElement>(null);
  const prevOpen = useRef(false);
  const [calloutStyle, setCalloutStyle] = useState<{
    top: number;
    left: number;
    maxWidth: number;
    arrow: ArrowSpec | null;
  }>({ top: 0, left: 16, maxWidth: 440, arrow: null });

  const isMobile = useMobileLayout();
  const steps = useMemo(
    () =>
      getTourSteps({
        guided,
        level,
        canPeek,
        isMobile,
        guidedSegment,
        isolationVariant,
      }),
    [guided, level, canPeek, isMobile, guidedSegment, isolationVariant]
  );

  const current = steps[step] ?? steps[0];
  const isFirst = step === 0;
  const isLast = step === steps.length - 1;

  // Placement gate: until enough shapes are down, keep the player on the grid and
  // leave the step's real control (Play yours) inert behind the scrim.
  const placementsNeeded = current.requirePlacements ?? 0;
  const placementsLocked = placedCount < placementsNeeded;

  // Match gate (level-1 "Match it"): hold the submit behind the scrim until the
  // grid matches the target exactly; keep the grid + both play buttons lit so the
  // player can compare and fix it first.
  const matchesTarget = missingCount === 0 && extraCount === 0;
  const matchLocked = Boolean(current.requireMatch) && !matchesTarget;
  const requiredIsolateSound = current.requireIsolateSound;
  const layerPeekArmed = current.requireIsolateSound
    ? isolatedSounds.has(current.requireIsolateSound)
    : isolatedSounds.size > 0;

  // Stacked-view / loop-marker steps: block grid taps. useLayoutEffect so Puzzle
  // flips readOnly before paint — otherwise cells disable one frame later and strip
  // imperative tour spotlights (Beat 1 again column on phone).
  useLayoutEffect(() => {
    onGridPlacementBlocked?.(open && Boolean(current.blockGridPlacement));
  }, [open, step, current.blockGridPlacement, onGridPlacementBlocked]);

  // Layer peek: palette to arm, then transport to play with the filter active.
  const effectiveTarget: TourTarget = useMemo(() => {
    if (placementsLocked) return "grid-body";
    if (matchLocked) return "grid-body";
    if (current.waitForLayerPeek) {
      if (layerPeekArmed && source !== "target") return "play-target";
      return "palette";
    }
    return current.target;
  }, [
    placementsLocked,
    matchLocked,
    current.waitForLayerPeek,
    current.target,
    source,
    layerPeekArmed,
  ]);

  // While gated, spotlight only the grid (don't also-light the inert control). On
  // the match gate, also light both play buttons so they can A/B compare freely.
  // Memoized so the highlight effect doesn't thrash on every grid edit.
  const effectiveAlsoHighlight: TourTarget[] | undefined = useMemo(() => {
    if (placementsLocked) return undefined;
    if (matchLocked) return ["play-target", "play-player"];
    return current.alsoHighlight;
  }, [placementsLocked, matchLocked, current.alsoHighlight]);

  // Callout placement must clear every lit control, not just the primary target
  // (e.g. Match it on phone also spotlights Play the beat + Play yours).
  const spotlightTargets = useMemo(() => {
    const seen = new Set<TourTarget>();
    const list: TourTarget[] = [];
    for (const t of [effectiveTarget, ...(effectiveAlsoHighlight ?? [])]) {
      if (seen.has(t)) continue;
      seen.add(t);
      list.push(t);
    }
    return list;
  }, [effectiveTarget, effectiveAlsoHighlight]);

  // Recompute callout + arrow placement only — never scrolls, so it can run on
  // every scroll/resize without fighting the player's own scrolling.
  const reposition = useCallback(() => {
    const centered = Boolean(current.centered);
    // Match-it gate also spotlights both play buttons — measure the full lit
    // region so "above the grid" doesn't park on top of transport on phone.
    const rect = centered
      ? null
      : matchLocked
        ? measureTargetUnion(spotlightTargets, overlapStep, requiredIsolateSound) ??
          measureTarget(effectiveTarget, overlapStep, requiredIsolateSound)
        : measureTarget(effectiveTarget, overlapStep, requiredIsolateSound);

    if (!calloutRef.current) return;
    const calloutEl = calloutRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ch = calloutEl.offsetHeight || (isMobile ? 130 : 180);
    setCalloutStyle(
      placeCallout(rect, ch, vw, vh, centered, {
        compact: isMobile,
        forceTop: isMobile && matchLocked,
        pinArrow: current.pinArrow,
      })
    );
  }, [
    current.centered,
    current.pinArrow,
    effectiveTarget,
    matchLocked,
    spotlightTargets,
    overlapStep,
    requiredIsolateSound,
    isMobile,
  ]);

  // Bring the highlighted control into view once when a step begins (not on every
  // scroll) so the player can then scroll freely without being yanked back.
  const scrollTargetIntoView = useCallback(() => {
    if (current.centered) return;
    const els = resolveTourElements(effectiveTarget, overlapStep, requiredIsolateSound);
    els[0]?.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, [current.centered, effectiveTarget, overlapStep, requiredIsolateSound]);

  // Reset tour state and silence audio on open (not on every render while open).
  useEffect(() => {
    if (open && !prevOpen.current) {
      onStopPlayback();
      setStep(startAtFocusStep && canPeek ? steps.length - 1 : 0);
      setPlayPhase("idle");
      setHasPlayedOnStep(false);
    }
    prevOpen.current = open;
  }, [open, onStopPlayback, startAtFocusStep, canPeek, steps.length]);

  // Reset play phase (and play gate) when entering a play step.
  useEffect(() => {
    if (!open || !current.waitForPlaySource) return;
    setPlayPhase("idle");
    setHasPlayedOnStep(false);
  }, [open, step, current.waitForPlaySource]);

  // Dual-phase play steps: play → stop → advance (unless advanceOnNextAfterPlay).
  // Reset playPhase on advance so stale "playing" cannot skip the next play step.
  useEffect(() => {
    if (!open || !current.waitForPlaySource) return;
    if (source === current.waitForPlaySource) {
      setPlayPhase("playing");
      if (current.advanceOnNextAfterPlay === current.waitForPlaySource) {
        setHasPlayedOnStep(true);
      }
    } else if (playPhase === "playing" && source === null) {
      setPlayPhase("idle");
      if (!current.advanceOnNextAfterPlay) {
        setStep((s) => Math.min(s + 1, steps.length - 1));
      }
    }
  }, [
    open,
    source,
    current.waitForPlaySource,
    current.advanceOnNextAfterPlay,
    playPhase,
    steps.length,
  ]);

  // Level-2 loop lesson: advance when loop flips off→on during this step.
  const prevLoopPlayback = useRef(loopPlayback);
  useEffect(() => {
    if (!open || !current.waitForLoopOn) {
      prevLoopPlayback.current = loopPlayback;
      return;
    }
    if (loopPlayback && !prevLoopPlayback.current) {
      setStep((s) => Math.min(s + 1, steps.length - 1));
    }
    prevLoopPlayback.current = loopPlayback;
  }, [open, step, current.waitForLoopOn, loopPlayback, steps.length]);

  // Leaving a play step must clear playPhase so later play steps start clean.
  useEffect(() => {
    if (!open || current.waitForPlaySource || current.waitForLayerPeek || current.waitForLoopOn) return;
    setPlayPhase("idle");
  }, [open, step, current.waitForPlaySource, current.waitForLayerPeek]);

  const spotlightTourTargets = useMemo(
    () => [effectiveTarget, ...(effectiveAlsoHighlight ?? [])],
    [effectiveTarget, effectiveAlsoHighlight]
  );

  const syncHighlights = useCallback(() => {
    syncTargetHighlights(
      open,
      Boolean(current.centered),
      spotlightTourTargets,
      overlapStep,
      requiredIsolateSound
    );
  }, [
    open,
    current.centered,
    spotlightTourTargets,
    overlapStep,
    requiredIsolateSound,
  ]);

  // Brighten the live target element(s) in-place (no cutout overlay box).
  // Grid cells and transport buttons own their React `className`, so each re-render
  // strips classes we add here — re-sync when playhead/source tick during playback.
  useLayoutEffect(() => {
    syncHighlights();
    return clearTargetHighlights;
  }, [syncHighlights, source, playhead, step, gridPlacementBlocked]);

  useEffect(() => {
    if (open) return;
    clearTargetHighlights();
  }, [open]);

  // Scroll the target into view only when the step (or its target) changes — never
  // on scroll or while placing shapes, so the player can scroll freely.
  useLayoutEffect(() => {
    if (!open) return;
    scrollTargetIntoView();
  }, [open, step, scrollTargetIntoView]);

  // Keep the callout + arrow glued to the target on scroll/resize/placement, but
  // without moving the page.
  useLayoutEffect(() => {
    if (!open) return;
    reposition();
    const onReposition = () => {
      reposition();
      // Phone 8+8 wrap toggles after step start — Grid re-renders and drops our class.
      requestAnimationFrame(() => syncHighlights());
    };
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    const ro = new ResizeObserver(onReposition);
    for (const target of spotlightTargets) {
      for (const el of resolveTourElements(target, overlapStep, requiredIsolateSound)) {
        ro.observe(el);
      }
    }
    // Wrap toggle remounts row labels — watch the grid shell, not only stale label nodes.
    const gridWrap = document.querySelector('[data-tour="grid-body"]');
    if (gridWrap) ro.observe(gridWrap);
    return () => {
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
      ro.disconnect();
    };
  }, [
    open,
    step,
    reposition,
    syncHighlights,
    effectiveTarget,
    spotlightTargets,
    overlapStep,
    requiredIsolateSound,
    playPhase,
    isolatedSounds,
    placedCount,
    source,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Belt-and-suspenders on top of the scrim: only the spotlit control(s) and the
  // callout accept pointer input — grid labels, palette, loop, etc. stay inert.
  // The iOS ringer hint (SoundHint) stacks above the scrim but still needs an
  // explicit allow-list entry — capture runs before its buttons receive clicks.
  useEffect(() => {
    if (!open) return;
    const allow = (el: Element | null) =>
      Boolean(
        el?.closest(".tour-callout") ||
          el?.closest(".tour-target--active") ||
          el?.closest(".sound-hint")
      );
    const block = (e: Event) => {
      const target = e.target as Element;
      if (allow(target)) return;
      // Tap the dimmed scrim to dismiss the iOS ringer hint without unlocking tour UI.
      if (target?.classList.contains("tour-scrim") && document.querySelector(".sound-hint")) {
        noteSoundHintClickOut();
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("pointerdown", block, true);
    document.addEventListener("click", block, true);
    return () => {
      document.removeEventListener("pointerdown", block, true);
      document.removeEventListener("click", block, true);
    };
  }, [open, step]);

  if (!open) return null;

  const layerPeekDone =
    Boolean(current.waitForLayerPeek) &&
    source === "target" &&
    layerPeekArmed;

  const body = (() => {
    if (placementsLocked) {
      return (
        <>
          First place at least{" "}
          <strong>
            {placementsNeeded} shape{placementsNeeded === 1 ? "" : "s"}
          </strong>{" "}
          on the <strong>Step grid</strong> — then you can play yours.
        </>
      );
    }
    if (matchLocked) {
      return (
        <>
          Hmm — that doesn&apos;t sound quite right. You&apos;re missing{" "}
          <strong>
            {missingCount} shape{missingCount === 1 ? "" : "s"}
          </strong>
          . Compare with the play buttons, then fill the gaps.
        </>
      );
    }
    if (current.waitForLayerPeek) {
      if (layerPeekDone && current.bodyDone) return current.bodyDone;
      if (layerPeekArmed && source !== "target") {
        return current.bodyArmed ?? current.body;
      }
      return current.body;
    }
    if (current.waitForPlaySource && playPhase === "playing" && current.bodyPlaying) {
      return current.bodyPlaying;
    }
    if (
      current.advanceOnNextAfterPlay &&
      hasPlayedOnStep &&
      playPhase === "idle" &&
      current.bodyAfterPlay
    ) {
      return current.bodyAfterPlay;
    }
    return current.body;
  })();

  const showGotIt =
    (current.manualAdvance && isLast) ||
    (current.waitForLayerPeek && isLast && layerPeekDone);
  const showNext =
    (current.manualAdvance || current.advanceOnNextAfterPlay) && !isLast;
  const nextDisabled = Boolean(current.advanceOnNextAfterPlay && !hasPlayedOnStep);

  const handleComplete = () => {
    if (guided && guidedSegment && onGuidedSegmentComplete) {
      onGuidedSegmentComplete(guidedSegment);
    } else {
      onClose();
    }
  };

  return (
    <>
      <div className="tour-scrim" aria-hidden="true" />

      <div
        ref={calloutRef}
        className={`tour-callout howto${isMobile ? " tour-callout--compact" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="How to play"
        style={{
          top: calloutStyle.top,
          left: calloutStyle.left,
          maxWidth: calloutStyle.maxWidth,
        }}
      >
        <div className="howto__top">
          <span className="howto__title">How to play</span>
          <div className="howto__top-actions">
            <span className="label" style={{ color: "var(--paper-2)" }}>
              {step + 1} / {steps.length}
            </span>
            <button
              type="button"
              className="tour-close"
              onClick={onClose}
              aria-label="Close how to play"
            >
              ×
            </button>
          </div>
        </div>

        <div className="howto__body">
          <h2 className="howto__step-title">{current.title}</h2>
          <p className="howto__step-body">{body}</p>
        </div>

        <div className="howto__footer">
          {!isFirst && (
            <button
              type="button"
              className="btn"
              onClick={() => setStep((s) => s - 1)}
            >
              Back
            </button>
          )}
          {showGotIt && (
            <button type="button" className="btn btn--primary" onClick={handleComplete}>
              Got it
            </button>
          )}
          {showNext && (
            <button
              type="button"
              className="btn btn--primary"
              disabled={nextDisabled}
              onClick={() => setStep((s) => s + 1)}
            >
              {isFirst ? "Continue" : "Next"}
            </button>
          )}
        </div>

      </div>

      {calloutStyle.arrow && <TourArrow {...calloutStyle.arrow} />}
    </>
  );
}
