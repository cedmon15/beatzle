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
  | "grid-body";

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
  /** Gate the step: the player must place this many shapes before the target
   *  control unlocks (until then the grid is highlighted and the control inert). */
  requirePlacements?: number;
  /** Auto-advance once the player isolates a layer during target playback. */
  waitForLayerPeek?: boolean;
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
        Stuck? Tap a shape in <strong>Your kit</strong> to focus that layer — it
        lights up. Then press <strong>Play the beat</strong> to hear it solo.
        Peeks are only used when you play with a layer focused.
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

function getTourSteps(): TourStep[] {
  return [...BASE_TOUR_STEPS, layerPeekStep()];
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
  vh: number
): ArrowSpec | null {
  const callout = { top, left, bottom: top + calloutH, right: left + cw };
  const tTop = rect.top;
  const tBottom = rect.top + rect.height;
  const tLeft = rect.left;
  const tRight = rect.left + rect.width;
  const tCx = rect.left + rect.width / 2;
  const tCy = rect.top + rect.height / 2;
  const half = ARROW_SIZE / 2;
  const m = 8;
  const clampX = (x: number) => clamp(x, m, vw - ARROW_SIZE - m);
  const clampY = (y: number) => clamp(y, m, vh - ARROW_SIZE - m);

  // Callout below the target → arrow sits just under the target, pointing up at it.
  if (callout.top >= tBottom) {
    return { dir: "up", top: clampY(tBottom + ARROW_NUDGE), left: clampX(tCx - half) };
  }
  // Callout above → arrow sits just over the target, pointing down.
  if (callout.bottom <= tTop) {
    return { dir: "down", top: clampY(tTop - ARROW_SIZE - ARROW_NUDGE), left: clampX(tCx - half) };
  }
  // Callout to the right → arrow sits just left of the target, pointing right.
  if (callout.left >= tRight) {
    return { dir: "right", top: clampY(tCy - half), left: clampX(tLeft - ARROW_SIZE - ARROW_NUDGE) };
  }
  // Callout to the left → arrow sits just right of the target, pointing left.
  if (callout.right <= tLeft) {
    return { dir: "left", top: clampY(tCy - half), left: clampX(tRight + ARROW_NUDGE) };
  }
  return null;
}

/** Pick a callout position that stays clear of the highlighted target. */
function placeCallout(
  rect: TargetRect | null,
  calloutH: number,
  vw: number,
  vh: number,
  centered: boolean
): CalloutPlacement {
  const margin = 16;
  const safeBottom = margin + 8;
  const cw = Math.min(CALLOUT_W, vw - margin * 2);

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
    const pad = CALLOUT_GAP;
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

  const belowTop = hole.bottom + CALLOUT_GAP;
  if (belowTop + calloutH <= vh - safeBottom) {
    candidates.push({
      top: belowTop,
      left: centerLeft,
      score: 1000 + (vh - belowTop - calloutH),
    });
  }

  const aboveTop = hole.top - CALLOUT_GAP - calloutH;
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
    score: 450,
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
    return {
      top: pick.top,
      left: pick.left,
      maxWidth: cw,
      arrow: deriveArrow(pick.top, pick.left, cw, calloutH, rect, vw, vh),
    };
  }

  // Every zone overlaps (common on phone grid step) — pin to top, clear of target.
  const fallbackTop = margin;
  const fallbackLeft = (vw - cw) / 2;
  return {
    top: fallbackTop,
    left: fallbackLeft,
    maxWidth: cw,
    arrow: deriveArrow(fallbackTop, fallbackLeft, cw, calloutH, rect, vw, vh),
  };
}

function measureTarget(target: TourTarget): TargetRect | null {
  const els = resolveTourElements(target);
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

/** Map a tour target to the DOM node(s) to spotlight and measure. */
function resolveTourElements(target: TourTarget): Element[] {
  if (target === "grid-labels") {
    return [...document.querySelectorAll('[data-tour="grid-label"]')];
  }
  const el = document.querySelector(`[data-tour="${target}"]`);
  return el ? [el] : [];
}

function clearTargetHighlights() {
  document.querySelectorAll(`.${TOUR_TARGET_CLASS}`).forEach((el) => {
    el.classList.remove(TOUR_TARGET_CLASS);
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
  /** When false (e.g. level 1), the focus step is omitted so the tour cannot stall. */
  canPeek: boolean;
  /** Open directly on the final "Focus a layer" step (used by the daily feedback link). */
  startAtFocusStep?: boolean;
  onStopPlayback: () => void;
}

type PlayPhase = "idle" | "playing";

export function HowToPlayTour({
  open,
  onClose,
  source,
  isolatedSounds,
  placedCount,
  canPeek,
  startAtFocusStep,
  onStopPlayback,
}: HowToPlayTourProps) {
  const [step, setStep] = useState(0);
  const [playPhase, setPlayPhase] = useState<PlayPhase>("idle");
  const calloutRef = useRef<HTMLDivElement>(null);
  const prevOpen = useRef(false);
  const [calloutStyle, setCalloutStyle] = useState<{
    top: number;
    left: number;
    maxWidth: number;
    arrow: ArrowSpec | null;
  }>({ top: 0, left: 16, maxWidth: 440, arrow: null });

  const steps = useMemo(
    () =>
      canPeek
        ? getTourSteps()
        : BASE_TOUR_STEPS.filter((s) => !s.waitForLayerPeek),
    [canPeek]
  );

  const current = steps[step] ?? steps[0];
  const isFirst = step === 0;
  const isLast = step === steps.length - 1;

  // Placement gate: until enough shapes are down, keep the player on the grid and
  // leave the step's real control (Play yours) inert behind the scrim.
  const placementsNeeded = current.requirePlacements ?? 0;
  const placementsLocked = placedCount < placementsNeeded;

  // Layer peek: palette to arm, then transport to play with the filter active.
  const effectiveTarget: TourTarget = useMemo(() => {
    if (placementsLocked) return "grid-body";
    if (current.waitForLayerPeek) {
      if (isolatedSounds.size > 0 && source !== "target") return "play-target";
      return "palette";
    }
    return current.target;
  }, [placementsLocked, current.waitForLayerPeek, current.target, source, isolatedSounds.size]);

  // While gated, spotlight only the grid (don't also-light the inert control).
  const effectiveAlsoHighlight = placementsLocked ? undefined : current.alsoHighlight;

  // Recompute callout + arrow placement only — never scrolls, so it can run on
  // every scroll/resize without fighting the player's own scrolling.
  const reposition = useCallback(() => {
    const centered = Boolean(current.centered);
    const rect = centered ? null : measureTarget(effectiveTarget);

    if (!calloutRef.current) return;
    const calloutEl = calloutRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ch = calloutEl.offsetHeight || 180;
    setCalloutStyle(placeCallout(rect, ch, vw, vh, centered));
  }, [current.centered, effectiveTarget]);

  // Bring the highlighted control into view once when a step begins (not on every
  // scroll) so the player can then scroll freely without being yanked back.
  const scrollTargetIntoView = useCallback(() => {
    if (current.centered) return;
    const els = resolveTourElements(effectiveTarget);
    els[0]?.scrollIntoView({ block: "nearest", behavior: "auto" });
  }, [current.centered, effectiveTarget]);

  // Reset tour state and silence audio on open (not on every render while open).
  useEffect(() => {
    if (open && !prevOpen.current) {
      onStopPlayback();
      setStep(startAtFocusStep && canPeek ? steps.length - 1 : 0);
      setPlayPhase("idle");
    }
    prevOpen.current = open;
  }, [open, onStopPlayback, startAtFocusStep, canPeek, steps.length]);

  // Reset play phase when entering a play step.
  useEffect(() => {
    if (!open || !current.waitForPlaySource) return;
    setPlayPhase("idle");
  }, [open, step, current.waitForPlaySource]);

  // Dual-phase play steps: play → stop → advance. Reset playPhase on advance so
  // stale "playing" state cannot skip the next play step (e.g. 5 → 6).
  useEffect(() => {
    if (!open || !current.waitForPlaySource) return;
    if (source === current.waitForPlaySource) {
      setPlayPhase("playing");
    } else if (playPhase === "playing" && source === null) {
      setPlayPhase("idle");
      setStep((s) => Math.min(s + 1, steps.length - 1));
    }
  }, [open, source, current.waitForPlaySource, playPhase, steps.length]);

  // Leaving a play step must clear playPhase so later play steps start clean.
  useEffect(() => {
    if (!open || current.waitForPlaySource || current.waitForLayerPeek) return;
    setPlayPhase("idle");
  }, [open, step, current.waitForPlaySource, current.waitForLayerPeek]);

  // Brighten the live target element(s) in-place (no cutout overlay box).
  useLayoutEffect(() => {
    clearTargetHighlights();
    if (!open || current.centered) return;
    const targets = [effectiveTarget, ...(effectiveAlsoHighlight ?? [])];
    const els = targets.flatMap((t) => resolveTourElements(t));
    els.forEach((el) => el.classList.add(TOUR_TARGET_CLASS));
    return () => {
      els.forEach((el) => el.classList.remove(TOUR_TARGET_CLASS));
    };
  }, [open, step, effectiveTarget, current.centered, effectiveAlsoHighlight]);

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
    const onReposition = () => reposition();
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    const ro = new ResizeObserver(onReposition);
    for (const el of resolveTourElements(effectiveTarget)) {
      ro.observe(el);
    }
    return () => {
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
      ro.disconnect();
    };
  }, [open, step, reposition, effectiveTarget, playPhase, isolatedSounds, placedCount]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const layerPeekDone =
    Boolean(current.waitForLayerPeek) &&
    source === "target" &&
    isolatedSounds.size > 0;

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
    if (current.waitForLayerPeek) {
      if (layerPeekDone && current.bodyDone) return current.bodyDone;
      if (isolatedSounds.size > 0 && source !== "target") {
        return current.bodyArmed ?? current.body;
      }
      return current.body;
    }
    if (current.waitForPlaySource && playPhase === "playing" && current.bodyPlaying) {
      return current.bodyPlaying;
    }
    return current.body;
  })();

  const showGotIt =
    (current.manualAdvance && isLast) ||
    (current.waitForLayerPeek && isLast && layerPeekDone);
  const showNext = current.manualAdvance && !isLast;

  return (
    <>
      <div className="tour-scrim" aria-hidden="true" />

      <div
        ref={calloutRef}
        className="tour-callout howto"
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
            <button type="button" className="btn btn--primary" onClick={onClose}>
              Got it
            </button>
          )}
          {showNext && (
            <button
              type="button"
              className="btn btn--primary"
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
