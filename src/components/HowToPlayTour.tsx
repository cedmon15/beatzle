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
import type { PhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { noteSoundHintClickOut } from "../game/firstVisit";
import type { SoundId } from "../types";

// Interactive tour for Daily/Practice puzzle screens. Dims the page, brightens
// the active control in-place, and gates Next/Got it until each step's action
// is performed (play, loop, row-label preview, layer focus, etc.).

export type TourTarget =
  | "stage"
  | "play-target"
  | "play-player"
  | "check"
  | "palette"
  | "grid"
  | "grid-labels"
  | "grid-body"
  | "grid-layout-toggle"
  | "loop"
  // The grid column where two target sounds stack — spotlit on the level-3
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
   *  (phone scroll-view explainer before "Tap to place"). */
  blockGridPlacement?: boolean;
  /** When false with blockGridPlacement, cells stay read-only but keep normal
   *  visuals (row-label preview must not reflow/dim the phone grid). */
  dimGridCells?: boolean;
  /** Tap-to-place in scroll mode: nudge the grid bar so players see it pans. */
  showScrollHint?: boolean;
  /** Pin the bounce arrow to the primary target even when the callout overlaps
   *  (level-2 loop-marker lesson — layout shifts when Play becomes Stop). */
  pinArrow?: boolean;
  /** Pin the bounce arrow on the spotlight rect instead of the callout edge
   *  (level-2 loop-marker column — card bottom-docks on phone). */
  arrowAtTarget?: boolean;
  /** Phone layout-toggle lesson: dock the card under the button with the arrow
   *  on the card's top edge (avoids side-docking over the small square control). */
  calloutBelow?: boolean;
  /** Mobile Hear yours: sit over Play the beat (just above Play yours) so focus
   *  stays on Play yours + the grid playhead. Desktop keeps normal docking. */
  coverPlayTarget?: boolean;
  /** Loop step: Next stays disabled until the player turns loop on. */
  advanceOnNextAfterLoop?: boolean;
  /** Copy after loop is on (idle, advanceOnNextAfterLoop). */
  bodyAfterLoop?: ReactNode;
  /** Row-label step: Next stays disabled until a label is tapped. */
  advanceOnNextAfterLabelPreview?: boolean;
  /** Layout-toggle step: Next stays disabled until the wrap button is tapped once. */
  advanceOnNextAfterLayoutToggle?: boolean;
  /** Copy after the player switches to stacked rows (layout-toggle lesson). */
  bodyAfterLayoutToggle?: ReactNode;
  /** Auto-advance once the player isolates a layer during target playback. */
  waitForLayerPeek?: boolean;
  /** Layer-peek gate: only this kit shape is spotlit and tappable until armed. */
  requireIsolateSound?: SoundId;
  /** Clear-focus gate (L3): Next stays locked until the required (or any) layer is unfocused. */
  waitForClearIsolate?: boolean;
  /** Extra elements to spotlight alongside the primary target (not measured for callout placement). */
  alsoHighlight?: TourTarget[];
  /** Message shown in a tooltip above the footer when the player taps a disabled Next
   *  (e.g. the submit gate: "Get 100% to continue"). Applies to any forced step. */
  gateHint?: string;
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
    advanceOnNextAfterPlay: "target",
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
    bodyAfterPlay: (
      <>
        Press <strong>Next</strong> when you&apos;re ready — or play the beat again.
      </>
    ),
  },
  {
    target: "grid-labels",
    title: "Hear each sound",
    advanceOnNextAfterLabelPreview: true,
    // Label-preview lesson: row shapes are tappable; cells stay inert until tap-to-place.
    blockGridPlacement: true,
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
    showScrollHint: true,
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
    advanceOnNextAfterPlay: "player",
    requirePlacements: 3,
    alsoHighlight: ["grid-body"],
    // Mobile: card covers Play the beat so only Play yours + the playhead compete.
    coverPlayTarget: true,
    arrowAtTarget: true,
    pinArrow: true,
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
    bodyAfterPlay: (
      <>
        Press <strong>Next</strong> when you&apos;re ready — or play yours again.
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
        Stuck? Tap a shape in <strong>Hear your kit</strong> to focus that shape — it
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

/**
 * Final step of every guided level: the player must reach a 100% match before they
 * can submit. The card's own Next ("Check it") is the submit trigger — it stays
 * disabled until the grid matches the target exactly, and a disabled tap pops the
 * "Get 100% to continue" tooltip. While locked, the grid + both play buttons (and,
 * on L3/L4, the kit palette for isolation) are lit so the player can compare and fix.
 */
function guidedSubmitStep(alsoHighlight: TourTarget[]): TourStep {
  return {
    target: "grid-body",
    title: "Match it",
    requireMatch: true,
    // No floating arrow — the whole grid + play buttons are already lit.
    gateHint: "Get 100% to continue",
    alsoHighlight,
    body: (
      <>
        That's the beat! Press <strong>Check it</strong> to see your score!
      </>
    ),
  };
}

/** Match-it coaching from live cell diffs (missing = empty target hits; extra =
 *  player hits off-target). Paired missing+extra reads as "wrong spot" so a
 *  full grid with one misplaced Boom isn't misread as "missing 1". */
function matchGateFeedback(missing: number, extra: number): ReactNode {
  const n = (count: number, one: string, many: string) =>
    count === 1 ? one : many;
  // Each paired miss+extra is one shape sitting on the wrong step.
  const wrongSpots = Math.min(missing, extra);
  const stillMissing = missing - wrongSpots;
  const stillExtra = extra - wrongSpots;

  let diagnosis: ReactNode;
  if (wrongSpots > 0 && stillMissing === 0 && stillExtra === 0) {
    diagnosis = (
      <>
        You have{" "}
        <strong>
          {wrongSpots} {n(wrongSpots, "shape", "shapes")} in the wrong{" "}
          {n(wrongSpots, "spot", "spots")}
        </strong>
      </>
    );
  } else if (stillExtra > 0 && wrongSpots === 0 && stillMissing === 0) {
    diagnosis = (
      <>
        You have <strong>{stillExtra} too many</strong>
      </>
    );
  } else if (stillMissing > 0 && wrongSpots === 0 && stillExtra === 0) {
    diagnosis = (
      <>
        You&apos;re missing{" "}
        <strong>
          {stillMissing} {n(stillMissing, "shape", "shapes")}
        </strong>
      </>
    );
  } else {
    // Mixed: e.g. one misplaced and still short, or misplaced plus extras.
    const bits: ReactNode[] = [];
    if (wrongSpots > 0) {
      bits.push(
        <strong key="wrong">
          {wrongSpots} in the wrong {n(wrongSpots, "spot", "spots")}
        </strong>
      );
    }
    if (stillMissing > 0) {
      bits.push(
        <strong key="miss">{stillMissing} missing</strong>
      );
    }
    if (stillExtra > 0) {
      bits.push(
        <strong key="extra">{stillExtra} too many</strong>
      );
    }
    const joined =
      bits.length === 2 ? (
        <>
          {bits[0]} and {bits[1]}
        </>
      ) : (
        <>
          {bits[0]}, {bits[1]}, and {bits[2]}
        </>
      );
    diagnosis = <>You have {joined}</>;
  }

  let tip = "Compare with the play buttons, then fix it.";
  if (wrongSpots > 0 && stillMissing === 0 && stillExtra === 0) {
    tip = "Compare with the play buttons, then move the misplaced one.";
  } else if (stillExtra > 0 && wrongSpots === 0 && stillMissing === 0) {
    tip = "Compare with the play buttons, then clear the extras.";
  } else if (stillMissing > 0 && wrongSpots === 0 && stillExtra === 0) {
    tip = "Compare with the play buttons, then fill the gaps.";
  }

  return (
    <>
      Hmm — that doesn&apos;t sound quite right. {diagnosis}. {tip}
    </>
  );
}

// Guided tutorial, level 1 — bare bones: hear the beat, place/remove shapes, hear
// yours, then match the 3-Boom target (last cell on) to 100%. No isolation, no loop,
// no layout toggle.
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
    // Hear the beat as many times as they want, then Next (gated on first play).
    advanceOnNextAfterPlay: "target",
    pinArrow: true,
    gateHint: "Play the beat first",
    body: (
      <>
        Press <strong>Play the beat</strong> to hear what you&apos;re copying.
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
    target: "grid-body",
    title: "Place & remove",
    manualAdvance: true,
    // Gate on three placements so players practice editing toward the 3-Boom target
    // (and learn that tapping again removes a shape).
    requirePlacements: 3,
    showScrollHint: true,
    pinArrow: true,
    gateHint: "Place three shapes",
    body: (
      <>
        Tap a cell to <strong>place</strong> a shape. Tap it again to{" "}
        <strong>remove</strong> it. Each column is one moment in time — place at least three shapes to continue.
      </>
    ),
  },
  {
    target: "play-player",
    title: "Hear yours",
    waitForPlaySource: "player",
    advanceOnNextAfterPlay: "player",
    requirePlacements: 3,
    alsoHighlight: ["grid-body"],
    pinArrow: true,
    // Mobile: cover Play the beat so focus is Play yours + playhead (desktop unchanged).
    coverPlayTarget: true,
    arrowAtTarget: true,
    gateHint: "Play yours first",
    body: (
      <>
        Press <strong>Play yours</strong> to hear your version next to the beat.
      </>
    ),
    bodyPlaying: (
      <>
        Wait for it to finish, or press <strong>Stop</strong> to cut it short.
      </>
    ),
    bodyAfterPlay: (
      <>
        Press <strong>Next</strong> when you&apos;re ready — or play yours again.
      </>
    ),
  },
  guidedSubmitStep(["play-target", "play-player"]),
];

// Guided tutorial, level 2 — bare bones with two sounds. No isolation, no loop
// lesson, no overlap: the authored target keeps Boom and Crack on separate steps.
const GUIDED_L2_STEPS: TourStep[] = [
  {
    target: "stage",
    title: "Two sounds now",
    centered: true,
    manualAdvance: true,
    body: (
      <>
        The grid has <strong>two</strong> rows now: Boom and Crack.
        Listen for where each one lands, then place both.
      </>
    ),
  },
  guidedSubmitStep(["play-target", "play-player"]),
];

// Guided tutorial, level 3 — introduces (and forces) layer isolation. The authored
// target stacks Boom + Crack on one step, so the player must hear the overlap first,
// then focus a layer to pick the stacked sounds apart before matching.
const GUIDED_L3_STEPS: TourStep[] = [
  {
    target: "overlap-column",
    title: "Two on one step",
    // Hear the stacked column before isolating — Next unlocks after first play.
    waitForPlaySource: "target",
    advanceOnNextAfterPlay: "target",
    alsoHighlight: ["play-target"],
    blockGridPlacement: true,
    pinArrow: true,
    arrowAtTarget: true,
    gateHint: "Play the beat first",
    body: (
      <>
        On this column, <strong>Boom and Crack play together.</strong> It can be
        hard to pick them apart when they play at the same time. Press{" "}
        <strong>Play the beat</strong> and try to hear both of them.
      </>
    ),
    bodyPlaying: (
      <>
        Listen for Boom and Crack on the lit column — they land on the same step.
      </>
    ),
    bodyAfterPlay: (
      <>
        Hard to tell them apart? Press <strong>Continue</strong> — you&apos;ll
        isolate one layer to hear it alone.
      </>
    ),
  },
  {
    target: "palette",
    title: "Isolate a layer",
    waitForLayerPeek: true,
    requireIsolateSound: "bass",
    pinArrow: true,
    gateHint: "Focus Boom, then play the beat",
    body: (
      <>
        Tap <strong>Boom</strong> in <strong>Hear your kit</strong> to focus that sound,
        then press <strong>Play the beat</strong> to hear it on its own.
      </>
    ),
    bodyArmed: (
      <>
        Layer focused — now press <strong>Play the beat</strong> to hear just that
        instrument.
      </>
    ),
    bodyDone: (
      <>
        Now you&apos;re hearing <strong>only the Booms</strong>. Try counting how many you hear to help you!
      </>
    ),
  },
  {
    // L3: teach clearing focus before Match it — Next locked until Boom is unfocused.
    target: "palette",
    title: "Clear the focus",
    waitForClearIsolate: true,
    requireIsolateSound: "bass",
    pinArrow: true,
    gateHint: "Tap Boom again to unfocus",
    body: (
      <>
        Tap <strong>Boom</strong> again in <strong>Hear your kit</strong> to clear the
        focus — you&apos;ll hear the full beat again when you play.
      </>
    ),
    bodyDone: (
      <>
        Focus cleared. Press <strong>Next</strong> when you&apos;re ready to match
        the beat.
      </>
    ),
  },
  guidedSubmitStep(["play-target", "play-player", "palette"]),
];

// Guided tutorial, level 4 — the last guided level. Notes the faster tempo and, on
// phone, teaches the grid layout toggle (which first appears here). No Match-it
// gate — after the wrap lesson (or the intro on desktop) they're free to play.
const GUIDED_L4_STEPS: TourStep[] = [
  {
    target: "stage",
    title: "Picking up speed",
    centered: true,
    manualAdvance: true,
    body: (
      <>
        Beats get <strong>faster and busier</strong> from here. Same game — listen,
        focus a layer when sounds overlap, and match it.
      </>
    ),
  },
];

/** Phone-only explainer: tap the layout toggle, then spotlight the grid in stacked mode. */
const MOBILE_SCROLL_VIEW_STEP: TourStep = {
  target: "grid-layout-toggle",
  title: "See the whole grid",
  advanceOnNextAfterLayoutToggle: true,
  blockGridPlacement: true,
  pinArrow: true,
  calloutBelow: true,
  gateHint: "Tap the layout button",
  body: (
    <>
      The grid can scroll sideways on a small screen. Tap this button to switch to{" "}
      <strong>two stacked rows</strong> so you can see every step at once.
    </>
  ),
  bodyAfterLayoutToggle: (
    <>
      That&apos;s the stacked view — both rows visible without scrolling. The top row plays first, then the bottom row. Press{" "}
      <strong>Next</strong> when you&apos;re ready.
    </>
  ),
};

/** L4 phone finale: same wrap lesson, but it&apos;s the last card — Got it frees them. */
const MOBILE_L4_LAYOUT_STEP: TourStep = {
  ...MOBILE_SCROLL_VIEW_STEP,
  bodyAfterLayoutToggle: (
    <>
      That&apos;s the stacked view — both rows visible without scrolling. The top row plays first, then the bottom row. Press{" "}
      <strong>Got it</strong> when you&apos;re ready to play.
    </>
  ),
};

/** L4 phone: intro + layout-toggle lesson (last step — no Match it after). */
function injectL4MobileScrollStep(steps: TourStep[]): TourStep[] {
  return [...steps, MOBILE_L4_LAYOUT_STEP];
}

/** Non-guided daily tour: scroll lesson after row-label preview, before tap-to-place. */
function injectMobileScrollStep(steps: TourStep[]): TourStep[] {
  return [...steps.slice(0, 3), MOBILE_SCROLL_VIEW_STEP, ...steps.slice(3)];
}

interface TourStepOptions {
  guided: boolean;
  level: number;
  canPeek: boolean;
  isMobile: boolean;
}

function getTourSteps({
  guided,
  level,
  canPeek,
  isMobile,
}: TourStepOptions): TourStep[] {
  if (guided) {
    if (level <= 1) return GUIDED_L1_STEPS;
    if (level === 2) return GUIDED_L2_STEPS;
    if (level === 3) return GUIDED_L3_STEPS;
    // Level 4 (and any later guided launch): teach the layout toggle on phone, then end.
    return isMobile ? injectL4MobileScrollStep(GUIDED_L4_STEPS) : GUIDED_L4_STEPS;
  }
  // Non-guided (daily "Try isolating a layer →" link): in-place tour on the puzzle screen.
  const base = isMobile ? injectMobileScrollStep(BASE_TOUR_STEPS) : BASE_TOUR_STEPS;
  return canPeek
    ? [...base, layerPeekStep()]
    : base.filter((s) => !s.waitForLayerPeek);
}

const TARGET_PAD = 4;
const CALLOUT_GAP = 16;
const CALLOUT_W = 440;
/** Must match `.tour-callout--compact.howto` width cap in global.css. */
const CALLOUT_W_COMPACT = 320;
/** Mobile Hear yours: a bit wider than the default compact card. */
const CALLOUT_W_COMPACT_WIDE = 380;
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

/** Keep a fixed callout inside the viewport — JS width must match rendered CSS width. */
function clampCalloutLeft(left: number, width: number, vw: number, margin: number) {
  return clamp(left, margin, Math.max(margin, vw - width - margin));
}

/** Phone header band (logo + level row) — top-dock must clear it or the card clips. */
function compactMinTop(gap = 10): number {
  const margin = 8;
  const header = document.querySelector(".header");
  if (!header) return margin;
  return Math.max(margin, header.getBoundingClientRect().bottom + gap);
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

  // Callout below the target → arrow sits on the card's top edge, pointing up.
  if (callout.top >= tBottom) {
    return {
      dir: "up",
      top: clampY(callout.top - arrowSize - ARROW_NUDGE),
      left: clampX(tCx - half),
    };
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

/** Fallback when deriveArrow can't sit on a clear callout edge (callout overlaps the
 *  hole). Pin to the target itself — never park on the card top pointing into empty
 *  sky (Place & remove / Hear yours regressions on tall desktop callouts). */
function fallbackArrow(
  rect: TargetRect,
  vw: number,
  vh: number,
  arrowSize = ARROW_SIZE,
  calloutTop?: number,
  calloutH?: number
): ArrowSpec {
  if (calloutTop != null && calloutH != null) {
    return targetPinnedArrow(rect, calloutTop, calloutH, vw, vh, arrowSize);
  }
  const half = arrowSize / 2;
  const m = 8;
  const tCx = rect.left + rect.width / 2;
  const tTop = rect.top;
  const clampX = (x: number) => clamp(x, m, vw - arrowSize - m);
  const clampY = (y: number) => clamp(y, m, vh - arrowSize - m);
  return {
    dir: "down",
    top: clampY(tTop - arrowSize - ARROW_NUDGE),
    left: clampX(tCx - half),
  };
}

/** Loop-marker lesson: arrow sits on the highlighted rect, not the callout edge. */
function targetPinnedArrow(
  rect: TargetRect,
  calloutTop: number,
  calloutH: number,
  vw: number,
  vh: number,
  arrowSize = ARROW_SIZE
): ArrowSpec {
  const half = arrowSize / 2;
  const m = 8;
  const tCx = rect.left + rect.width / 2;
  const tTop = rect.top;
  const tBottom = rect.top + rect.height;
  const calloutBottom = calloutTop + calloutH;
  const clampX = (x: number) => clamp(x, m, vw - arrowSize - m);
  const clampY = (y: number) => clamp(y, m, vh - arrowSize - m);

  const aboveTarget: ArrowSpec = {
    dir: "down",
    top: clampY(tTop - arrowSize - ARROW_NUDGE),
    left: clampX(tCx - half),
  };
  const belowTarget: ArrowSpec = {
    dir: "up",
    top: clampY(tBottom + ARROW_NUDGE),
    left: clampX(tCx - half),
  };

  // Pick whichever side keeps the pointer on the column, away from the callout.
  const gapFromCallout = (spec: ArrowSpec) => {
    const arrowTop = spec.top;
    const arrowBottom = spec.top + arrowSize;
    if (arrowBottom <= calloutTop) return calloutTop - arrowBottom;
    if (arrowTop >= calloutBottom) return arrowTop - calloutBottom;
    return 0;
  };
  return gapFromCallout(aboveTarget) >= gapFromCallout(belowTarget)
    ? aboveTarget
    : belowTarget;
}

function resolveTourArrow(
  rect: TargetRect,
  calloutTop: number,
  calloutLeft: number,
  cw: number,
  calloutH: number,
  vw: number,
  vh: number,
  arrowSize: number,
  opts: Pick<PlaceCalloutOpts, "pinArrow" | "arrowAtTarget">
): ArrowSpec | null {
  if (!opts.pinArrow) return null;
  if (opts.arrowAtTarget) {
    return targetPinnedArrow(rect, calloutTop, calloutH, vw, vh, arrowSize);
  }
  return (
    deriveArrow(calloutTop, calloutLeft, cw, calloutH, rect, vw, vh, arrowSize) ??
    fallbackArrow(rect, vw, vh, arrowSize, calloutTop, calloutH)
  );
}

interface PlaceCalloutOpts {
  /** Phone layout: narrower card, tighter margins (matches .tour-callout--compact CSS). */
  compact?: boolean;
  /** Slightly wider compact card (mobile Hear yours). */
  wide?: boolean;
  /** Pin under the status bar — row-label step on phone. */
  forceTop?: boolean;
  /** Pin over the bottom band — L1 Match-it gate on phone keeps play buttons clear. */
  forceBottom?: boolean;
  /** Sit just above the target (mobile Hear yours covers Play the beat). */
  forceAbove?: boolean;
  /** Cover the measured rect (L3+ Match it sits on Check it / Loop / Clear so the kit stays free). */
  forceCover?: boolean;
  /** Keep the bounce arrow on the target when overlap logic would drop it. */
  pinArrow?: boolean;
  /** Pin the bounce arrow on the spotlight rect instead of the callout edge. */
  arrowAtTarget?: boolean;
  /** Force below-dock (layout-toggle lesson on phone). */
  calloutBelow?: boolean;
  /** Extra space under the measured hole (Match it ↔ grid breathing room on phone). */
  extraBottomGap?: number;
  /** Aim the bounce arrow at this control instead of the dock reference — desktop
   *  Hear yours docks under the grid but must still point at Play yours. */
  arrowRect?: TargetRect | null;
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
  const minTop = compact ? compactMinTop(gap) : margin;
  const safeBottom = margin + 8;
  const arrowSize = compact ? ARROW_SIZE_COMPACT : ARROW_SIZE;
  const widthCap = opts.wide ? CALLOUT_W_COMPACT_WIDE : CALLOUT_W_COMPACT;
  const cw = compact
    ? Math.min(widthCap, vw - margin * 2)
    : Math.min(CALLOUT_W, vw - margin * 2);

  if (opts.forceTop) {
    const top = minTop;
    const left = clampCalloutLeft((vw - cw) / 2, cw, vw, margin);
    // Desktop Match-it still wants a pointer at the grid (pinArrow) even when
    // top-docked — forceTop used to drop the arrow entirely.
    const arrow = rect
      ? resolveTourArrow(rect, top, left, cw, calloutH, vw, vh, arrowSize, opts)
      : null;
    return {
      top,
      left,
      maxWidth: cw,
      arrow,
    };
  }

  // L3+ Match it: park on Check it / Loop / Clear so Your kit stays tappable
  // (bottom-dock under the grid used to bury the palette).
  if (opts.forceCover && rect) {
    const left = clampCalloutLeft((vw - cw) / 2, cw, vw, margin);
    const top = clamp(rect.top, minTop, vh - calloutH - safeBottom);
    return { top, left, maxWidth: cw, arrow: null };
  }

  // Match-it / column+Play: prefer sitting *under* the measured hole so grid cells
  // stay tappable; only overlap the hole when the viewport is too short (phone) —
  // Play the beat stays clear either way.
  if (opts.forceBottom) {
    const left = clampCalloutLeft((vw - cw) / 2, cw, vw, margin);
    const dockGap = opts.extraBottomGap ?? 0;
    // Match it (dockGap): skip the arrow band — reserving it made the card miss the
    // fold and fall back to viewport-bottom, flush against the grid on L2/L3 phone.
    const arrowPad =
      dockGap > 0
        ? 0
        : opts.calloutBelow || opts.pinArrow
          ? arrowSize + ARROW_NUDGE
          : 0;
    // Match it: keep air under the grid AND above the screen edge (not flush either way).
    const bottomPad = dockGap > 0 ? Math.max(safeBottom, 20) : safeBottom;
    // Always keep air under the grid (gap + dockGap) — L2 Match-it used to park
    // flush when the tight-space fallback centered from rect.bottom with 0 inset.
    const minFromGrid = gap + arrowPad + dockGap;
    const gridClearTop =
      rect != null ? rect.top + rect.height + minFromGrid : null;
    const maxTop = Math.max(minTop, vh - calloutH - bottomPad);
    let top: number;
    if (gridClearTop == null) {
      top = maxTop;
    } else if (gridClearTop <= maxTop) {
      // Fits with both margins — hug the grid clearance, leftover sits above the fold.
      top = gridClearTop;
    } else if (rect != null) {
      // Too tall for both: still clear the grid; eat bottom inset rather than go flush.
      const bandTop = rect.top + rect.height + minFromGrid;
      const band = vh - bottomPad - bandTop;
      top =
        band >= calloutH
          ? bandTop + (band - calloutH) / 2
          : Math.min(bandTop, Math.max(minTop, vh - calloutH - margin));
    } else {
      top = maxTop;
    }
    const arrowTarget = opts.arrowRect ?? rect;
    const arrow =
      arrowTarget && opts.pinArrow
        ? resolveTourArrow(
            arrowTarget,
            top,
            left,
            cw,
            calloutH,
            vw,
            vh,
            arrowSize,
            opts
          )
        : null;
    return {
      top,
      left,
      maxWidth: cw,
      arrow,
    };
  }

  // Mobile Hear yours: pin just above Play yours — covers Play the beat on purpose
  // so the stacked transport reads as one focus (Play yours) + the grid playhead.
  if (opts.forceAbove && rect) {
    const left = clampCalloutLeft((vw - cw) / 2, cw, vw, margin);
    const arrowReserve =
      opts.pinArrow || opts.arrowAtTarget ? arrowSize + ARROW_NUDGE : 0;
    const aboveTop = rect.top - gap - calloutH - arrowReserve;
    const top = aboveTop >= minTop ? aboveTop : minTop;
    const arrow = resolveTourArrow(
      rect,
      top,
      left,
      cw,
      calloutH,
      vw,
      vh,
      arrowSize,
      opts
    );
    return { top, left, maxWidth: cw, arrow };
  }

  if (centered || !rect) {
    return {
      top: clamp((vh - calloutH) / 2, minTop, vh - calloutH - safeBottom),
      left: clampCalloutLeft((vw - cw) / 2, cw, vw, margin),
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

  // Layout-toggle step: card under the button; reserve arrow band so the pointer
  // sits on the card top without overlapping the square control.
  const arrowReserve =
    opts.calloutBelow || opts.pinArrow ? arrowSize + ARROW_NUDGE : 0;
  const belowLeft = clampCalloutLeft(
    hole.left + rect.width / 2 - cw / 2,
    cw,
    vw,
    margin
  );
  const belowTop = hole.bottom + gap + arrowReserve;
  if (opts.calloutBelow && belowTop + calloutH <= vh - safeBottom) {
    const arrow = resolveTourArrow(
      rect,
      belowTop,
      belowLeft,
      cw,
      calloutH,
      vw,
      vh,
      arrowSize,
      opts
    );
    return {
      top: belowTop,
      left: belowLeft,
      maxWidth: cw,
      arrow,
    };
  }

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
  const centerLeft = belowLeft;

  if (belowTop + calloutH <= vh - safeBottom) {
    candidates.push({
      top: belowTop,
      left: centerLeft,
      score: 1000 + (vh - belowTop - calloutH),
    });
  }

  const aboveTop = hole.top - gap - calloutH - arrowReserve;
  if (aboveTop >= minTop) {
    candidates.push({
      top: aboveTop,
      left: centerLeft,
      score: 900 + aboveTop,
    });
  }

  // Side placement when target spans most of the width (palette / grid on phone).
  const sideTop = clamp(hole.top, minTop, vh - calloutH - safeBottom);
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

  // Top dock — below the header band on phone so the card is not clipped.
  candidates.push({
    top: minTop,
    left: clampCalloutLeft((vw - cw) / 2, cw, vw, margin),
    score: compact ? 980 : 450,
  });

  // Bottom dock — last resort for cramped layouts.
  const bottomTop = Math.max(minTop, vh - calloutH - safeBottom);
  candidates.push({
    top: bottomTop,
    left: clampCalloutLeft((vw - cw) / 2, cw, vw, margin),
    score: 100,
  });

  const valid = candidates.filter((c) => !overlapsHole(c.top, c.left));
  if (valid.length) {
    const pick = valid.sort((a, b) => b.score - a.score)[0];
    const arrow = resolveTourArrow(
      rect,
      pick.top,
      pick.left,
      cw,
      calloutH,
      vw,
      vh,
      arrowSize,
      opts
    );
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
  const arrow = resolveTourArrow(
    rect,
    least.top,
    least.left,
    cw,
    calloutH,
    vw,
    vh,
    arrowSize,
    opts
  );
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
  const desired = new Set<Element>();
  if (open && !centered) {
    for (const el of targets.flatMap((t) =>
      resolveTourElements(t, overlapStep, requiredIsolateSound)
    )) {
      desired.add(el);
      el.classList.add(TOUR_TARGET_CLASS);
    }
  }
  // Drop stale nodes only — avoid clearing the active class from targets we keep.
  document.querySelectorAll(`.${TOUR_TARGET_CLASS}`).forEach((el) => {
    if (!desired.has(el)) el.classList.remove(TOUR_TARGET_CLASS);
  });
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
  /** Current practice level — selects the guided L1–L4 step set. */
  level?: number;
  /** Grid step where two target sounds stack, for the level-3 isolation spotlight (-1 = none). */
  overlapStep?: number;
  /** Open directly on the final "Focus a layer" step (used by the daily feedback link). */
  startAtFocusStep?: boolean;
  /** Submit the current grid — the guided Submit step's Next calls this once the grid is 100%. */
  onSubmitCheck?: () => void;
  /** Guided non-submit last step ("Got it") — clears the guided arm without dismissing via ×. */
  onGuidedComplete?: () => void;
  onStopPlayback: () => void;
  /** Cosmetic grid column index — grid re-renders clobber imperative tour classes. */
  playhead: number;
  /** Loop toggle state (drives the non-guided daily "Loop it" copy swaps). */
  loopPlayback: boolean;
  /** Bumps when the player taps a grid row label — gates the label-preview step. */
  soundPreviewNonce?: number;
  /** Bumps when the player taps the phone layout toggle — gates the scroll-view step. */
  layoutToggleNonce?: number;
  /** Puzzle forces scroll vs stacked while the tour runs (null = player preference). */
  onTourPhoneLayout?: (layout: PhoneGridLayout | null) => void;
  /** Tap-to-place in scroll mode: replay the grid's horizontal scroll bounce. */
  onRequestScrollHint?: () => void;
  /** True while the active step spotlights the grid but must not accept placements. */
  onGridPlacementBlocked?: (blocked: boolean) => void;
  /** Dims step cells during blocked placement steps (off on row-label preview). */
  onGridDimCells?: (dim: boolean) => void;
  /** Row-label preview: every slot matches spacer ghosts so step cells don't read beige. */
  onGridGhostCells?: (ghost: boolean) => void;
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
  onSubmitCheck,
  onGuidedComplete,
  onStopPlayback,
  playhead,
  loopPlayback,
  soundPreviewNonce = 0,
  onGridPlacementBlocked,
  onGridDimCells,
  onGridGhostCells,
  gridPlacementBlocked = false,
  onTourPhoneLayout,
  onRequestScrollHint,
  layoutToggleNonce = 0,
}: HowToPlayTourProps) {
  const [step, setStep] = useState(0);
  const [playPhase, setPlayPhase] = useState<PlayPhase>("idle");
  /** advanceOnNextAfterPlay steps: Next stays disabled until the first play tap. */
  const [hasPlayedOnStep, setHasPlayedOnStep] = useState(false);
  /** waitForLayerPeek: sticky once they've heard a focused layer (survives one-shot stop). */
  const [hasHeardLayerPeekOnStep, setHasHeardLayerPeekOnStep] = useState(false);
  /** advanceOnNextAfterLoop steps: Next stays disabled until loop flips on. */
  const [hasLoopedOnStep, setHasLoopedOnStep] = useState(false);
  /** advanceOnNextAfterLabelPreview steps: Next stays disabled until a label tap. */
  const [hasPreviewedLabel, setHasPreviewedLabel] = useState(false);
  /** advanceOnNextAfterLayoutToggle steps: Next stays disabled until wrap is tapped. */
  const [hasToggledLayoutOnStep, setHasToggledLayoutOnStep] = useState(false);
  /** Tooltip above the footer when the player taps a gated (disabled) Next. */
  const [gateTip, setGateTip] = useState<string | null>(null);
  const labelPreviewBaseline = useRef(0);
  const layoutToggleBaseline = useRef(0);
  /** Tour layout override applies once per step — don't fight a manual wrap toggle. */
  const tourLayoutKeyApplied = useRef("");
  /** Tap-to-place scroll bounce: fire once per step — not on every parent re-render. */
  const scrollHintStepRequested = useRef(-1);
  const calloutRef = useRef<HTMLDivElement>(null);
  const prevOpen = useRef(false);
  const [calloutStyle, setCalloutStyle] = useState<{
    top: number;
    left: number;
    maxWidth: number;
    arrow: ArrowSpec | null;
  }>({ top: 0, left: 16, maxWidth: 440, arrow: null });

  const isMobile = useMobileLayout();
  const [tourViewportCompact, setTourViewportCompact] = useState(
    () => typeof window !== "undefined" && window.innerWidth <= 900
  );
  useEffect(() => {
    const sync = () => setTourViewportCompact(window.innerWidth <= 900);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);
  const tourCompactLayout = isMobile || tourViewportCompact;
  const steps = useMemo(
    () =>
      getTourSteps({
        guided,
        level,
        canPeek,
        isMobile,
      }),
    [guided, level, canPeek, isMobile]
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
  // Clear-focus step: done once the required (or any) layer is no longer isolated.
  const clearIsolateDone = Boolean(current.waitForClearIsolate) &&
    (current.requireIsolateSound
      ? !isolatedSounds.has(current.requireIsolateSound)
      : isolatedSounds.size === 0);
  const layoutToggleLit = Boolean(current.advanceOnNextAfterLayoutToggle);

  // Layer peek: palette to arm, then transport to play with the filter active.
  const effectiveTarget: TourTarget = useMemo(() => {
    if (placementsLocked) return "grid-body";
    if (matchLocked) return "grid-body";
    if (layoutToggleLit) {
      return hasToggledLayoutOnStep ? "grid" : "grid-layout-toggle";
    }
    if (current.waitForLayerPeek) {
      // Kit stays primary so the callout doesn't jump when playback starts/stops;
      // Play is also-lit once armed (see effectiveAlsoHighlight) so they can re-listen.
      if (layerPeekArmed && source !== "target" && !hasHeardLayerPeekOnStep) {
        return "play-target";
      }
      return "palette";
    }
    // Clear-focus and other palette steps keep the kit spotlit.
    return current.target;
  }, [
    placementsLocked,
    matchLocked,
    layoutToggleLit,
    hasToggledLayoutOnStep,
    current.waitForLayerPeek,
    current.target,
    source,
    layerPeekArmed,
    hasHeardLayerPeekOnStep,
  ]);

  // Stacked-view / loop-marker steps: block grid taps. useLayoutEffect so Puzzle
  // flips readOnly before paint — otherwise cells disable one frame later and strip
  // imperative tour spotlights (Beat 1 again column on phone).
  useLayoutEffect(() => {
    const blocked = open && Boolean(current.blockGridPlacement);
    onGridPlacementBlocked?.(blocked);
    // Row-label preview (step 3): block taps; ghost every slot so step cells match spacers.
    const dim = blocked && (current.dimGridCells ?? true);
    onGridDimCells?.(dim);
    onGridGhostCells?.(blocked && effectiveTarget === "grid-labels");
  }, [
    open,
    current.blockGridPlacement,
    current.dimGridCells,
    effectiveTarget,
    onGridPlacementBlocked,
    onGridDimCells,
    onGridGhostCells,
  ]);

  // While gated, spotlight only the grid (don't also-light the inert control). On
  // the match gate, keep the submit step's alsoHighlight (play buttons ± palette).
  // Layer-peek: once Boom is focused, also light Play so they can hear (and re-hear)
  // without the callout leaving the kit.
  const effectiveAlsoHighlight: TourTarget[] | undefined = useMemo(() => {
    if (placementsLocked) return undefined;
    if (current.waitForLayerPeek && layerPeekArmed) {
      const extra = new Set<TourTarget>(current.alsoHighlight ?? []);
      extra.add("play-target");
      return [...extra];
    }
    return current.alsoHighlight;
  }, [
    placementsLocked,
    current.alsoHighlight,
    current.waitForLayerPeek,
    layerPeekArmed,
  ]);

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
    const tourCompact = tourCompactLayout;
    const layoutTogglePhase = layoutToggleLit && !hasToggledLayoutOnStep;
    // Column + Play lessons (L2 loop-marker / L3 overlap hear): also spotlight Play
    // the beat — bottom-dock on phone so the card cannot top-dock over transport.
    // The column is view-only (blockGridPlacement); Play is the interactive control.
    const columnWithPlayLesson =
      (effectiveTarget === "loop-anchor-column" ||
        effectiveTarget === "overlap-column") &&
      Boolean(effectiveAlsoHighlight?.includes("play-target"));
    // Isolate step: kit is primary, Play also-lit for re-listen — measure kit only
    // so the callout stays put when they press Play again.
    const layerPeekWithPlay =
      effectiveTarget === "palette" &&
      Boolean(effectiveAlsoHighlight?.includes("play-target"));

    if (!calloutRef.current) return;
    const calloutEl = calloutRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ch = calloutEl.offsetHeight || (tourCompact ? 130 : 180);
    const gap = tourCompact ? 10 : CALLOUT_GAP;
    const minTop = tourCompact ? compactMinTop(gap) : 16;

    // Desktop Match-it: top-dock only while the card fits above Play the beat /
    // Play yours. Tall coaching copy ("missing N shapes") must flip to bottom-dock
    // or it buries those buttons (L1 Match audit).
    // L3+: cover Check it / Loop / Clear instead — kit must stay free for isolation.
    const matchCoverChrome = matchLocked && level >= 3;
    const playBand =
      matchLocked && !matchCoverChrome && !tourCompactLayout
        ? measureTargetUnion(
            (effectiveAlsoHighlight ?? []).filter(
              (t) => t === "play-target" || t === "play-player"
            ),
            overlapStep,
            requiredIsolateSound
          )
        : null;
    const spaceAbovePlay = playBand
      ? playBand.top - minTop - gap
      : Number.POSITIVE_INFINITY;
    const matchTopDock =
      matchLocked &&
      !matchCoverChrome &&
      !tourCompactLayout &&
      ch <= spaceAbovePlay;
    const matchBottomDock =
      !matchCoverChrome &&
      ((matchLocked && tourCompactLayout) ||
        (matchLocked && !tourCompactLayout && !matchTopDock));
    // Mobile Hear yours / Match-it: wider card so coaching copy fits without scroll.
    const useWideCallout =
      (Boolean(current.coverPlayTarget) || matchLocked) && isMobile;
    const coverPlayTarget = Boolean(current.coverPlayTarget) && isMobile;
    const compactBottomDock =
      matchBottomDock || (tourCompactLayout && columnWithPlayLesson);
    // Hear yours off phone: docking straight under Play yours parks the card on the
    // step grid the step also spotlights. Dock under the grid instead — the slot
    // Match it uses — and keep the arrow on Play yours. Phones keep coverPlayTarget
    // (deliberately over Play the beat), which forceAbove handles below.
    const playerDockBelowGrid =
      !isMobile &&
      effectiveTarget === "play-player" &&
      Boolean(effectiveAlsoHighlight?.includes("grid-body"));
    // Measure the primary control only when also-lit regions are decorative spotlights
    // (Hear yours lights the grid too — unioning it aimed the arrow at empty cells).
    const measurePrimaryOnly =
      columnWithPlayLesson ||
      layerPeekWithPlay ||
      coverPlayTarget ||
      Boolean(current.pinArrow && !matchLocked && effectiveAlsoHighlight?.length);
    const rect = centered
      ? null
      : matchCoverChrome
        ? measureTargetUnion(
            ["check", "loop"],
            overlapStep,
            requiredIsolateSound
          ) ?? measureTarget("check", overlapStep, requiredIsolateSound)
        : playerDockBelowGrid
        ? measureTarget("grid-body", overlapStep, requiredIsolateSound)
        : compactBottomDock
        ? measureTarget(
            columnWithPlayLesson ? effectiveTarget : "grid-body",
            overlapStep,
            requiredIsolateSound
          )
        : matchLocked
          ? measureTarget("grid-body", overlapStep, requiredIsolateSound)
          : measurePrimaryOnly
            ? measureTarget(effectiveTarget, overlapStep, requiredIsolateSound)
            : effectiveAlsoHighlight?.length
              ? measureTargetUnion(spotlightTargets, overlapStep, requiredIsolateSound) ??
                measureTarget(effectiveTarget, overlapStep, requiredIsolateSound)
              : measureTarget(effectiveTarget, overlapStep, requiredIsolateSound);

    setCalloutStyle(
      placeCallout(rect, ch, vw, vh, centered, {
        compact: tourCompact,
        wide: useWideCallout,
        // Row-label step + short desktop Match-it: pin under the header.
        forceTop: effectiveTarget === "grid-labels" || matchTopDock,
        // Phone Match-it / tall desktop Match-it / phone column+Play / desktop
        // Hear yours: bottom-dock under the grid.
        forceBottom: compactBottomDock || playerDockBelowGrid,
        // …but the bounce arrow stays on Play yours, not on the grid it docks under.
        arrowRect: playerDockBelowGrid
          ? measureTarget("play-player", overlapStep, requiredIsolateSound)
          : undefined,
        // Mobile Hear yours: sit over Play the beat, arrow on Play yours.
        forceAbove: coverPlayTarget,
        // L3+ Match it: sit on Check it / Loop / Clear — leave Your kit clear.
        forceCover: matchCoverChrome,
        // Match it (L1–L2) + desktop Hear yours: extra inset under the grid so the
        // card never reads flush (and both steps dock in the same slot).
        extraBottomGap:
          (matchLocked && !matchCoverChrome) || playerDockBelowGrid ? 20 : 0,
        // Layout-toggle pins only before wrap; loop-marker pins for the whole step.
        pinArrow:
          current.pinArrow && (!layoutToggleLit || layoutTogglePhase),
        arrowAtTarget: current.arrowAtTarget,
        calloutBelow: current.calloutBelow && layoutTogglePhase,
      })
    );
  }, [
    current.centered,
    current.pinArrow,
    current.arrowAtTarget,
    current.calloutBelow,
    current.coverPlayTarget,
    layoutToggleLit,
    hasToggledLayoutOnStep,
    effectiveTarget,
    effectiveAlsoHighlight,
    matchLocked,
    level,
    spotlightTargets,
    overlapStep,
    requiredIsolateSound,
    isMobile,
    tourCompactLayout,
  ]);

  // Bring the highlighted control into view once when a step begins (not on every
  // scroll) so the player can then scroll freely without being yanked back.
  const scrollTargetIntoView = useCallback(() => {
    if (current.centered) return;
    // Row-label step: don't scroll the grid — scrollIntoView disturbs phone scroll layout.
    if (effectiveTarget === "grid-labels") return;
    // Kit / play / layout-toggle: center so a bottom-docked card can't leave the
    // press target only barely on-screen (phone L3 Isolate: Boom sat 1px under the fold).
    const centerBlock =
      effectiveTarget === "palette" ||
      effectiveTarget === "play-target" ||
      effectiveTarget === "play-player" ||
      effectiveTarget === "grid-layout-toggle";

    const ensureVisible = () => {
      // Re-query each pass — phone scroll layout remounts cells after the tour
      // forces scroll on L1–L3, so a captured node goes stale and won't pan.
      const el = resolveTourElements(
        effectiveTarget,
        overlapStep,
        requiredIsolateSound
      )[0];
      if (!el) return;

      // Phone scroll-mode how-to: L3 overlap column can sit past the right edge —
      // pan the grid wrap horizontally before measuring document scroll.
      const gridWrap = el.closest<HTMLElement>(".grid-wrap--scroll");
      if (gridWrap && gridWrap.scrollWidth > gridWrap.clientWidth + 2) {
        const cellRect = el.getBoundingClientRect();
        const wrapRect = gridWrap.getBoundingClientRect();
        const pad = 12;
        if (cellRect.left < wrapRect.left + pad) {
          gridWrap.scrollLeft += cellRect.left - wrapRect.left - pad;
        } else if (cellRect.right > wrapRect.right - pad) {
          gridWrap.scrollLeft += cellRect.right - wrapRect.right + pad;
        }
      }

      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const margin = centerBlock ? 72 : 16;
      if (r.top >= margin && r.bottom <= vh - margin) return;
      // Document scroll is unlocked while .tour-callout is mounted (see global.css
      // :has rule). Prefer scrollingElement.scrollBy — window.scrollBy is a no-op
      // when height:100% leaves no scrollport (phone L3 Isolate: Boom at y=840/839).
      const scroller = document.scrollingElement ?? document.documentElement;
      const targetMid = centerBlock
        ? vh * 0.42
        : Math.min(Math.max(r.top, margin), vh - margin);
      const delta = r.top + r.height / 2 - targetMid;
      if (Math.abs(delta) > 4) {
        scroller.scrollBy({ top: delta, left: 0, behavior: "auto" });
      } else {
        el.scrollIntoView({
          block: centerBlock ? "center" : "nearest",
          behavior: "auto",
        });
      }
    };

    ensureVisible();
    // Second pass after callout/palette layout settles.
    requestAnimationFrame(() => requestAnimationFrame(ensureVisible));
  }, [current.centered, effectiveTarget, overlapStep, requiredIsolateSound]);

  // Reset tour state and silence audio on open (not on every render while open).
  useEffect(() => {
    if (open && !prevOpen.current) {
      onStopPlayback();
      setStep(startAtFocusStep && canPeek ? steps.length - 1 : 0);
      setPlayPhase("idle");
      setHasPlayedOnStep(false);
      setHasHeardLayerPeekOnStep(false);
      setHasLoopedOnStep(false);
      setHasPreviewedLabel(false);
      setHasToggledLayoutOnStep(false);
      setGateTip(null);
      labelPreviewBaseline.current = soundPreviewNonce;
      layoutToggleBaseline.current = layoutToggleNonce;
      scrollHintStepRequested.current = -1;
    }
    prevOpen.current = open;
  }, [open, onStopPlayback, startAtFocusStep, canPeek, steps.length, soundPreviewNonce, layoutToggleNonce]);

  // Clear the disabled-Next tip whenever the player moves between steps.
  useEffect(() => {
    setGateTip(null);
  }, [step]);

  // Layer-peek lesson needs Focus → Play in order. Stop any carry-over from the
  // prior "hear the beat" step so arming mid-playback can't unlock Next early.
  useEffect(() => {
    if (!open || !current.waitForLayerPeek) return;
    onStopPlayback();
    setPlayPhase("idle");
  }, [open, step, current.waitForLayerPeek, onStopPlayback]);

  // Phone grid during how-to: L1–L3 force scroll so the bar reads as one timeline
  // (auto-wrap 8+8 is harder to learn). Do not gate on isMobile — landscape /
  // mid-width viewports still auto-wrap without this. Layout-toggle lesson still
  // drives scroll → stacked; after that, clear the override so preference/toggle win.
  useEffect(() => {
    if (!open) {
      onTourPhoneLayout?.(null);
      tourLayoutKeyApplied.current = "";
      return;
    }
    const layoutKey = layoutToggleLit
      ? `${step}:layout-toggle:${hasToggledLayoutOnStep}`
      : `${step}:guided-${guided}-l${level}`;
    if (tourLayoutKeyApplied.current === layoutKey) return;
    tourLayoutKeyApplied.current = layoutKey;

    if (layoutToggleLit) {
      const decided = hasToggledLayoutOnStep ? "stacked" : "scroll";
      onTourPhoneLayout?.(decided);
      return;
    }
    // Feature: how-to L1–L3 — scrollable step grid (no layout toggle yet).
    if (guided && level <= 3) {
      onTourPhoneLayout?.("scroll");
      return;
    }
    onTourPhoneLayout?.(null);
  }, [
    open,
    layoutToggleLit,
    hasToggledLayoutOnStep,
    step,
    guided,
    level,
    onTourPhoneLayout,
  ]);

  // Tap-to-place in phone scroll mode: one two-bounce hint after layout settles.
  useEffect(() => {
    scrollHintStepRequested.current = -1;
  }, [step]);

  useEffect(() => {
    if (!open || !current.showScrollHint || !isMobile) return;
    if (scrollHintStepRequested.current === step) return;
    const t = window.setTimeout(() => {
      scrollHintStepRequested.current = step;
      onRequestScrollHint?.();
    }, 600);
    return () => window.clearTimeout(t);
  }, [open, step, current.showScrollHint, isMobile, onRequestScrollHint]);

  // Reset play phase (and play gate) when entering a play step.
  useEffect(() => {
    if (!open || !current.waitForPlaySource) return;
    setPlayPhase("idle");
    setHasPlayedOnStep(false);
  }, [open, step, current.waitForPlaySource]);

  // Layer-peek gate: clear the sticky "heard it" flag when entering the step.
  useEffect(() => {
    if (!open || !current.waitForLayerPeek) return;
    setHasHeardLayerPeekOnStep(false);
  }, [open, step, current.waitForLayerPeek]);

  // Latch once they've heard a focused layer during target playback — stays true
  // after one-shot stop so bodyDone + Next don't bounce back to the arm/play copy.
  useEffect(() => {
    if (!open || !current.waitForLayerPeek) return;
    if (source === "target" && layerPeekArmed) {
      setHasHeardLayerPeekOnStep(true);
    }
  }, [open, step, current.waitForLayerPeek, source, layerPeekArmed]);

  // Reset loop gate when entering the Loop-it step.
  useEffect(() => {
    if (!open || !current.advanceOnNextAfterLoop) return;
    setHasLoopedOnStep(false);
  }, [open, step, current.advanceOnNextAfterLoop]);

  // Reset label-preview gate when entering the row-label step.
  useEffect(() => {
    if (!open || !current.advanceOnNextAfterLabelPreview) return;
    setHasPreviewedLabel(false);
    labelPreviewBaseline.current = soundPreviewNonce;
  }, [open, step, current.advanceOnNextAfterLabelPreview]);

  // Reset layout-toggle gate when entering the scroll-view step.
  useEffect(() => {
    if (!open || !current.advanceOnNextAfterLayoutToggle) return;
    setHasToggledLayoutOnStep(false);
    layoutToggleBaseline.current = layoutToggleNonce;
    // layoutToggleNonce intentionally omitted — a tap bumps the nonce and must not re-arm the gate.
  }, [open, step, current.advanceOnNextAfterLayoutToggle]);

  useEffect(() => {
    if (!open || !current.advanceOnNextAfterLabelPreview) return;
    if (soundPreviewNonce > labelPreviewBaseline.current) {
      setHasPreviewedLabel(true);
    }
  }, [open, soundPreviewNonce, current.advanceOnNextAfterLabelPreview]);

  useEffect(() => {
    if (!open || !current.advanceOnNextAfterLayoutToggle) return;
    if (layoutToggleNonce > layoutToggleBaseline.current) {
      setHasToggledLayoutOnStep(true);
    }
  }, [open, layoutToggleNonce, current.advanceOnNextAfterLayoutToggle]);

  // Play steps track playback for copy swaps; advance only via Next (never on stop).
  useEffect(() => {
    if (!open || !current.waitForPlaySource) return;
    if (source === current.waitForPlaySource) {
      setPlayPhase("playing");
      if (current.advanceOnNextAfterPlay === current.waitForPlaySource) {
        setHasPlayedOnStep(true);
      }
    } else if (playPhase === "playing" && source === null) {
      setPlayPhase("idle");
    }
  }, [
    open,
    source,
    current.waitForPlaySource,
    current.advanceOnNextAfterPlay,
    playPhase,
  ]);

  // Loop-it step: record loop-on for the Next gate (non-guided daily tour).
  const prevLoopPlayback = useRef(loopPlayback);
  useEffect(() => {
    if (!open || !current.advanceOnNextAfterLoop) {
      prevLoopPlayback.current = loopPlayback;
      return;
    }
    if (loopPlayback && !prevLoopPlayback.current) {
      setHasLoopedOnStep(true);
    }
    prevLoopPlayback.current = loopPlayback;
  }, [open, step, current.advanceOnNextAfterLoop, loopPlayback]);

  // Leaving a play/loop/label step must clear playPhase so later play steps start clean.
  useEffect(() => {
    if (
      !open ||
      current.waitForPlaySource ||
      current.waitForLayerPeek ||
      current.advanceOnNextAfterLoop ||
      current.advanceOnNextAfterLabelPreview ||
      current.advanceOnNextAfterLayoutToggle
    ) {
      return;
    }
    setPlayPhase("idle");
  }, [
    open,
    step,
    current.waitForPlaySource,
    current.waitForLayerPeek,
    current.advanceOnNextAfterLoop,
    current.advanceOnNextAfterLabelPreview,
    current.advanceOnNextAfterLayoutToggle,
  ]);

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
    // Phone L1–L3 how-to forces scroll after first paint (cells remount) — a later
    // pass pans the overlap column into the horizontal viewport.
    const t1 = window.setTimeout(() => scrollTargetIntoView(), 120);
    const t2 = window.setTimeout(() => scrollTargetIntoView(), 280);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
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

  // Auto-hide the gate tip after a short beat so it doesn't stick around.
  useEffect(() => {
    if (!gateTip) return;
    const t = window.setTimeout(() => setGateTip(null), 2500);
    return () => window.clearTimeout(t);
  }, [gateTip]);

  if (!open) return null;

  // Live while focused-target is playing; sticky after so one-shot stop keeps bodyDone + Next.
  const layerPeekDone =
    Boolean(current.waitForLayerPeek) &&
    (hasHeardLayerPeekOnStep || (source === "target" && layerPeekArmed));

  const body = (() => {
    // Placement-gate helper copy is for transport steps (Hear yours). Step 4
    // keeps its normal copy and only unlocks Next after enough placements.
    if (placementsLocked && current.waitForPlaySource === "player") {
      return (
        <>
          Place some shapes to get started!
        </>
      );
    }
    if (matchLocked) {
      return matchGateFeedback(missingCount, extraCount);
    }
    if (current.waitForLayerPeek) {
      if (layerPeekDone && current.bodyDone) return current.bodyDone;
      if (layerPeekArmed && source !== "target") {
        return current.bodyArmed ?? current.body;
      }
      return current.body;
    }
    if (current.waitForClearIsolate) {
      if (clearIsolateDone && current.bodyDone) return current.bodyDone;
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
    if (
      current.advanceOnNextAfterLoop &&
      hasLoopedOnStep &&
      current.bodyAfterLoop
    ) {
      return current.bodyAfterLoop;
    }
    if (
      current.advanceOnNextAfterLayoutToggle &&
      hasToggledLayoutOnStep &&
      current.bodyAfterLayoutToggle
    ) {
      return current.bodyAfterLayoutToggle;
    }
    return current.body;
  })();

  // Every step shows Next (or Continue on step 1); last step uses Got it unless
  // submit is the action (requireMatch). Interactive steps disable Next/Got it
  // until the player performs the highlighted action.
  const nextGateLocked =
    placementsLocked ||
    matchLocked ||
    (Boolean(current.advanceOnNextAfterPlay) && !hasPlayedOnStep) ||
    (Boolean(current.advanceOnNextAfterLoop) && !hasLoopedOnStep) ||
    (Boolean(current.advanceOnNextAfterLabelPreview) && !hasPreviewedLabel) ||
    (Boolean(current.advanceOnNextAfterLayoutToggle) && !hasToggledLayoutOnStep) ||
    (Boolean(current.waitForLayerPeek) && !layerPeekDone) ||
    (Boolean(current.waitForClearIsolate) && !clearIsolateDone);

  // Submit (Match it) is the last step on guided levels — keep Next as the submit
  // trigger instead of swapping to Got it (which used to leave Match it with no footer).
  const submitStep = Boolean(current.requireMatch);
  const showGotIt = isLast && !submitStep;
  const showNext = !isLast || submitStep;

  const handleComplete = () => {
    if (guided && onGuidedComplete) {
      onGuidedComplete();
    } else {
      onClose();
    }
  };

  // Disabled Next still receives clicks (aria-disabled + class, not native disabled)
  // so we can pop the gate tip; unlocked Next advances or submits.
  const handleNextClick = () => {
    if (nextGateLocked) {
      setGateTip(current.gateHint ?? "Finish this step to continue");
      return;
    }
    setGateTip(null);
    if (submitStep) {
      onSubmitCheck?.();
      return;
    }
    setStep((s) => s + 1);
  };

  const wideCalloutMobile =
    isMobile && (Boolean(current.coverPlayTarget) || matchLocked);
  // L2+ has a Crack row (and L3+ a kit) under the grid — keep Match it short so
  // bottom-dock doesn't bury the second lane. Feature: L3 Match it clearance.
  const matchGateMultiRow = matchLocked && level >= 2;

  // Render inside Puzzle's <main> (not as an .app sibling) so spotlight targets
  // share main's stacking context and sit above the scrim — see global.css.
  return (
    <>
      <div className="tour-scrim" aria-hidden="true" />

      <div
        ref={calloutRef}
        className={`tour-callout howto${tourCompactLayout ? " tour-callout--compact" : ""}${
          wideCalloutMobile ? " tour-callout--wide" : ""
        }${matchLocked ? " howto--match-gate" : ""}${
          matchGateMultiRow ? " howto--match-gate-multi" : ""
        }`}
        role="dialog"
        aria-modal="true"
        aria-label="How to play"
        style={{
          top: calloutStyle.top,
          left: calloutStyle.left,
          maxWidth: calloutStyle.maxWidth,
          // Override `.howto { width: 100% }` so `left` + width stay inside the viewport.
          width: calloutStyle.maxWidth,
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
          {/* Match-it gate: skip the big "Match it" heading — coaching body is enough. */}
          {!matchLocked && (
            <h2 className="howto__step-title">{current.title}</h2>
          )}
          <p className="howto__step-body">{body}</p>
        </div>

        <div className="howto__footer">
          {gateTip && (
            <div className="howto__gate-tip" role="status">
              {gateTip}
            </div>
          )}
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
            <button
              type="button"
              className="btn btn--primary"
              disabled={nextGateLocked}
              onClick={handleComplete}
            >
              Got it
            </button>
          )}
          {showNext && (
            <button
              type="button"
              className={`btn btn--primary${nextGateLocked ? " btn--disabled" : ""}`}
              aria-disabled={nextGateLocked || undefined}
              onClick={handleNextClick}
            >
              {submitStep ? "Check it" : isFirst ? "Continue" : "Next"}
            </button>
          )}
        </div>

      </div>

      {calloutStyle.arrow && <TourArrow {...calloutStyle.arrow} />}
    </>
  );
}
