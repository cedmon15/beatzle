import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { PlaySource } from "../hooks/useGame";
import type { SoundId } from "../types";

// Interactive tour for Daily/Practice puzzle screens. Dims the page, brightens
// the active control in-place, and auto-advances when the player performs each
// action (play → stop on transport steps; kit and grid use Next).

export type TourTarget =
  | "stage"
  | "play-target"
  | "play-player"
  | "check"
  | "palette"
  | "grid";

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
  /** Auto-advance once the player isolates a layer during target playback. */
  waitForLayerPeek?: boolean;
  /** Extra elements to spotlight alongside the primary target (not measured for callout placement). */
  alsoHighlight?: TourTarget[];
  /** Shown on the final layer-peek step after the player focuses a layer. */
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
    target: "palette",
    title: "Hear the sounds",
    manualAdvance: true,
    body: (
      <>
        Tap a shape in <strong>Your kit</strong> to hear what it sounds like.
        Each shape matches a row on the step grid.
      </>
    ),
  },
  {
    target: "grid",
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
    alsoHighlight: ["grid"],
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
        to see your match %, which placements were right or wrong, and the real beat.
      </>
    ),
  },
];

/** Layer-peek step uses kit-scaled peek budget from useGame. */
function layerPeekStep(maxPeeks: number): TourStep {
  return {
    target: "palette",
    title: "Focus a layer",
    waitForLayerPeek: true,
    body: (
      <>
        Stuck? Press <strong>Play the beat</strong>, then tap a shape in{" "}
        <strong>Your kit</strong> to hear just that layer. You get{" "}
        <strong>
          {maxPeeks} peek{maxPeeks === 1 ? "" : "s"}
        </strong>{" "}
        per puzzle.
      </>
    ),
    bodyPlaying: <>Tap a shape to focus that layer in the mix.</>,
    bodyDone: (
      <>
        Nice — you focused one layer. Press <strong>Got it</strong> when
        you&apos;re ready.
      </>
    ),
  };
}

function getTourSteps(maxPeeks: number): TourStep[] {
  return [...BASE_TOUR_STEPS, layerPeekStep(maxPeeks)];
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

interface CalloutPlacement {
  top: number;
  left: number;
  maxWidth: number;
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(n, max));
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
    return { top: pick.top, left: pick.left, maxWidth: cw };
  }

  // Every zone overlaps (common on phone grid step) — pin to top, clear of target.
  return { top: margin, left: (vw - cw) / 2, maxWidth: cw };
}

function measureTarget(target: TourTarget): TargetRect | null {
  const el = document.querySelector(`[data-tour="${target}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {
    top: r.top - TARGET_PAD,
    left: r.left - TARGET_PAD,
    width: r.width + TARGET_PAD * 2,
    height: r.height + TARGET_PAD * 2,
  };
}

function clearTargetHighlights() {
  document.querySelectorAll(`.${TOUR_TARGET_CLASS}`).forEach((el) => {
    el.classList.remove(TOUR_TARGET_CLASS);
  });
}

interface HowToPlayTourProps {
  open: boolean;
  onClose: () => void;
  source: PlaySource;
  isolatedSounds: ReadonlySet<SoundId>;
  /** When false (e.g. level 1), the focus step is omitted so the tour cannot stall. */
  canPeek: boolean;
  /** Kit-scaled peek budget — shown on the layer-focus tour step. */
  maxPeeks: number;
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
  canPeek,
  maxPeeks,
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
  }>({ top: 0, left: 16, maxWidth: 440 });

  const steps = useMemo(
    () =>
      canPeek
        ? getTourSteps(maxPeeks)
        : BASE_TOUR_STEPS.filter((s) => !s.waitForLayerPeek),
    [canPeek, maxPeeks]
  );

  const current = steps[step] ?? steps[0];
  const isFirst = step === 0;
  const isLast = step === steps.length - 1;

  // Layer peek: highlight transport until the beat plays, then the kit for chip taps.
  // Keeps the callout from covering Play the beat on narrow layouts.
  const effectiveTarget: TourTarget = useMemo(() => {
    if (current.waitForLayerPeek) {
      return source === "target" ? "palette" : "play-target";
    }
    return current.target;
  }, [current.waitForLayerPeek, current.target, source]);

  const remeasure = useCallback(() => {
    const centered = Boolean(current.centered);
    if (!centered) {
      const el = document.querySelector(`[data-tour="${effectiveTarget}"]`);
      el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }

    const rect = centered ? null : measureTarget(effectiveTarget);

    if (!calloutRef.current) return;
    const calloutEl = calloutRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ch = calloutEl.offsetHeight || 180;
    setCalloutStyle(placeCallout(rect, ch, vw, vh, centered));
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
  const alsoHighlight = current.alsoHighlight;
  useLayoutEffect(() => {
    clearTargetHighlights();
    if (!open || current.centered) return;
    const targets = [effectiveTarget, ...(alsoHighlight ?? [])];
    const els = targets
      .map((t) => document.querySelector(`[data-tour="${t}"]`))
      .filter((el): el is Element => el !== null);
    els.forEach((el) => el.classList.add(TOUR_TARGET_CLASS));
    return () => {
      els.forEach((el) => el.classList.remove(TOUR_TARGET_CLASS));
    };
  }, [open, step, effectiveTarget, current.centered, alsoHighlight]);

  useEffect(() => {
    if (open) return;
    clearTargetHighlights();
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    remeasure();
    const onResize = () => remeasure();
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    const ro = new ResizeObserver(onResize);
    const el = document.querySelector(`[data-tour="${effectiveTarget}"]`);
    if (el) ro.observe(el);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
      ro.disconnect();
    };
  }, [open, step, remeasure, effectiveTarget, playPhase, isolatedSounds]);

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
    if (current.waitForLayerPeek) {
      if (layerPeekDone && current.bodyDone) return current.bodyDone;
      if (source !== "target") return current.body;
      if (isolatedSounds.size === 0) return current.bodyPlaying ?? current.body;
      return current.bodyPlaying ?? current.body;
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
    </>
  );
}
