import { useCallback, useEffect, useRef, useState } from "react";
import type { LevelConfig, Pattern, Score } from "../types";
import type { MelodyResolver } from "../game/melody";
import { MAX_PRACTICE_LEVEL } from "../game/dev";
import { gradeLabel } from "../game/scoring";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { barSlotsFor } from "../game/grid";
import { buildAudioCaption, SHARE_URL } from "../game/share";
import { useBeatShare } from "../hooks/useBeatShare";
import { useCountUp } from "../hooks/useCountUp";
import type { PhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { Grid } from "./Grid";
import { ResultConfetti } from "./ResultConfetti";

// Result overlay (phase === "result"). Flat, blocky readout: a big percentage,
// a segmented progress bar (no conic-gradient ring), hit/miss/extra stats, your
// beat with green/red placement feedback, and the target beat for comparison.

interface ResultModalProps {
  level: number;
  score: Score;
  config: LevelConfig;
  target: Pattern;
  player: Pattern;
  /** Resolver for melodic-voice pitches, so the shared clip matches playback. */
  melody?: MelodyResolver;
  /** Daily puzzles have no "Next" - they offer Share + Remix + Back to menu instead. */
  daily?: boolean;
  onRetry: () => void;
  onNext: () => void;
  onHome?: () => void;
  /** Daily exhausted: open sandbox with the player's submitted grid. */
  onRemix?: () => void;
  /** Practice: after the final level, route the player to the Daily Puzzle. */
  onGoDaily?: () => void;
  /** Snapshot taken when Check was pressed, so phone results mirror submitted layout. */
  submittedPhoneLayout?: PhoneGridLayout;
}

/** Result card stays 440px wide below 760px — match that for 16-step 8+8 stacking. */
const NARROW_RESULT_MQ = "(max-width: 759px)";
const BAR_SEGMENTS = 20;
/** Keep the card mounted this long while its pop-out animation plays. */
const EXIT_MS = 200;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function ResultModal({
  level,
  score,
  config,
  target,
  player,
  melody,
  daily,
  onRetry,
  onNext,
  onHome,
  onRemix,
  onGoDaily,
  submittedPhoneLayout,
}: ResultModalProps) {
  const { toast, share } = useBeatShare({
    pattern: player,
    steps: config.steps,
    bpm: config.bpm,
    genre: config.genre,
    melody,
    caption: buildAudioCaption({ level, config, daily, accuracy: score.accuracy }),
    url: SHARE_URL,
  });
  const [narrowLayout, setNarrowLayout] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia(NARROW_RESULT_MQ).matches,
  );
  // Entrance/exit animation state — daily and practice celebrate the same way.
  const [anim, setAnim] = useState<"in" | "out">("in");
  const [confettiDone, setConfettiDone] = useState(false);
  const dismissConfetti = useCallback(() => setConfettiDone(true), []);
  // Perfect score: once the count-up lands on 100, flash the screen and shake
  // the card for a beat.
  const [perfectHit, setPerfectHit] = useState(false);
  const exitTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (exitTimer.current !== null) window.clearTimeout(exitTimer.current);
  }, []);

  // Close actions play a pop-out first, then run the real handler.
  // Reduced-motion closes immediately.
  const closeWith = useCallback(
    (fn: () => void) => {
      if (prefersReducedMotion()) {
        fn();
        return;
      }
      setAnim("out");
      exitTimer.current = window.setTimeout(fn, EXIT_MS);
    },
    [],
  );

  // The big percentage counts up from 0; the segmented bar fills in lockstep.
  const shownAccuracy = useCountUp(score.accuracy, {
    onDone: () => {
      if (score.accuracy === 100) setPerfectHit(true);
    },
  });
  const filled = Math.round((shownAccuracy / 100) * BAR_SEGMENTS);

  // Stack 16-step feedback as 8+8 whenever the result card is in its narrow mode.
  useEffect(() => {
    const mq = window.matchMedia(NARROW_RESULT_MQ);
    const sync = () => setNarrowLayout(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const mobileLayout = useMobileLayout();

  // Result view must honor the layout used at submit time on phone.
  const resultPhoneLayout = mobileLayout ? submittedPhoneLayout : undefined;
  // Any grid spread on the 16-slot bar (level 1–2 = 4-step, 3–5 = 8-step, 6+ =
  // 16-step) stacks 8+8 in the result card on phone/narrow. Only the scroll layout
  // opts out — it renders one full-width row and scrolls instead. Stacked
  // submissions (and the no-snapshot fallback) keep the wrapped 8+8 reveal, since
  // Grid's auto-wrap never triggers here: result cells shrink to fit rather than
  // overflow, so without this the 16 slots cram into one unreadable row.
  const forceResultWrap8 =
    resultPhoneLayout !== "scroll" &&
    (narrowLayout || mobileLayout) &&
    barSlotsFor(config.steps) >= 16;

  // Scroll-layout result grids render at full (larger) width and scroll instead of
  // shrinking to fit. Keep the two wraps' horizontal scroll in lockstep so the
  // player can compare "your beat" and "the real beat" at the same position.
  const yourWrapRef = useRef<HTMLDivElement | null>(null);
  const realWrapRef = useRef<HTMLDivElement | null>(null);
  const syncScroll = resultPhoneLayout === "scroll";
  useEffect(() => {
    const a = yourWrapRef.current;
    const b = realWrapRef.current;
    if (!syncScroll || !a || !b) return;
    // Mirror scrollLeft synchronously on every scroll tick so the two grids move
    // together with no frame lag. The mirrored assignment queues its own scroll
    // event, but by then both positions already match, so that handler is a no-op
    // — no timer/lock needed, and no ping-pong.
    const link = (from: HTMLElement, to: HTMLElement) => () => {
      if (to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
    };
    const onA = link(a, b);
    const onB = link(b, a);
    a.addEventListener("scroll", onA, { passive: true });
    b.addEventListener("scroll", onB, { passive: true });
    return () => {
      a.removeEventListener("scroll", onA);
      b.removeEventListener("scroll", onB);
    };
  }, [syncScroll]);

  // Share button wrapped with a tooltip bubble that pops up over it on copy
  // (used in both the daily and practice action rows).
  const shareButton = (className: string) => (
    <span className="share-btn-wrap">
      {toast && (
        <span className="share-tip" role="status">
          {toast}
        </span>
      )}
      <button className={className} onClick={share}>
        Share
      </button>
    </span>
  );

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Results">
      {!confettiDone && (
        <ResultConfetti
          accuracy={score.accuracy}
          onDone={dismissConfetti}
        />
      )}
      {perfectHit && <div className="result-flash" aria-hidden="true" />}
      <div
        className={`result result--pop result--${anim}${
          anim === "in" && perfectHit ? " result--shake" : ""
        }`}
      >
        <div className="result__top">
          <span className="result__grade">{gradeLabel(score.accuracy)}</span>
          <span className="label" style={{ color: "var(--paper-2)" }}>
            {daily ? "Daily" : `Level ${level}`}
          </span>
        </div>

        <div className="result__body">
          <div className="score-readout">
            <b>{shownAccuracy}</b>
            <span>% MATCH</span>
          </div>

          <div className="score-bar" aria-hidden="true">
            {Array.from({ length: BAR_SEGMENTS }).map((_, i) => (
              <i key={i} className={i < filled ? "on" : ""} />
            ))}
          </div>

          <div className="result__stats">
            <div>
              <b>{score.correct}</b> matched
            </div>
            <div>
              <b>{score.missed}</b> missed
            </div>
            <div>
              <b>{score.extra}</b> extra
            </div>
          </div>

          <div className="reveal result__feedback">
            <div className="label">Your beat</div>
            <div className="grid-wrap result__feedback-wrap" ref={yourWrapRef}>
              <Grid
                sounds={config.sounds}
                pattern={player}
                steps={config.steps}
                playhead={-1}
                readOnly
                cellResults={score.perCell}
                // Daily results retain the same instrument-level hint shown between tries.
                rowResults={daily ? score.perCell : undefined}
                phoneLayout={resultPhoneLayout}
                // Feature contract: preserve submitted layout without swipe-track fade chrome.
                hidePhoneScrollChrome
                forceWrap8={forceResultWrap8}
              />
            </div>
          </div>

          <div className="reveal result__feedback">
            <div className="label">The real beat</div>
            <div className="grid-wrap result__feedback-wrap" ref={realWrapRef}>
              <Grid
                sounds={config.sounds}
                pattern={target}
                steps={config.steps}
                playhead={-1}
                readOnly
                phoneLayout={resultPhoneLayout}
                // Result reveal should look static; keep scroll, drop instructional affordances.
                hidePhoneScrollChrome
                forceWrap8={forceResultWrap8}
              />
            </div>
          </div>

        </div>

        <div className="result__actions">
          {daily ? (
            <>
              {onHome && (
                <button className="btn" onClick={() => closeWith(onHome)}>
                  Menu
                </button>
              )}
              {/* Daily post-submit free play — return to the grid without resetting tries or peeks. */}
              <button className="btn" onClick={() => closeWith(onRetry)}>
                Keep playing
              </button>
              {/* Share + Remix are both always available; Remix is the emphasized CTA. */}
              {shareButton("btn")}
              {onRemix && (
                <button
                  className="btn btn--primary btn--pulse"
                  onClick={() => closeWith(onRemix)}
                >
                  Remix
                </button>
              )}
            </>
          ) : (
            <>
              {shareButton("btn")}
              <button className="btn" onClick={() => closeWith(onRetry)}>
                Retry
              </button>
              {level < MAX_PRACTICE_LEVEL ? (
                <button
                  className="btn btn--primary"
                  onClick={() => closeWith(onNext)}
                >
                  Next ▸
                </button>
              ) : (
                onGoDaily && (
                  // Cleared the last practice level — point players at the Daily.
                  <button
                    className="btn btn--primary"
                    onClick={() => closeWith(onGoDaily)}
                  >
                    Play the Daily Puzzle ▸
                  </button>
                )
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
