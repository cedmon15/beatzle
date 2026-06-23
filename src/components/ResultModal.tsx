import { useCallback, useEffect, useRef, useState } from "react";
import type { LevelConfig, Pattern, Score } from "../types";
import { MAX_PRACTICE_LEVEL } from "../game/dev";
import { gradeLabel } from "../game/scoring";
import { buildShareText } from "../game/share";
import { Grid } from "./Grid";
import { ResultConfetti, confettiIntensity } from "./ResultConfetti";

// Result overlay (phase === "result"). Flat, blocky readout: a big percentage,
// a segmented progress bar (no conic-gradient ring), hit/miss/extra stats, your
// beat with green/red placement feedback, and the target beat for comparison.

interface ResultModalProps {
  level: number;
  score: Score;
  config: LevelConfig;
  target: Pattern;
  player: Pattern;
  /** Daily puzzles have no "Next" - they offer Share + Remix + Back to menu instead. */
  daily?: boolean;
  onRetry: () => void;
  onNext: () => void;
  onHome?: () => void;
  /** Daily exhausted: open sandbox with the player's submitted grid. */
  onRemix?: () => void;
}

/** Result card stays 440px wide below 760px — match that for 16-step 8+8 stacking. */
const NARROW_RESULT_MQ = "(max-width: 759px)";
const BAR_SEGMENTS = 20;
/** Keep the card mounted this long while its pop-out animation plays (daily). */
const EXIT_MS = 200;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Native share sheet only on touch-primary devices; desktop copies to clipboard. */
function prefersNativeShare(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    window.matchMedia("(pointer: coarse)").matches
  );
}

export function ResultModal({
  level,
  score,
  config,
  target,
  player,
  daily,
  onRetry,
  onNext,
  onHome,
  onRemix,
}: ResultModalProps) {
  const [toast, setToast] = useState("");
  const [narrowLayout, setNarrowLayout] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia(NARROW_RESULT_MQ).matches,
  );
  // Entrance/exit animation state. Only the daily reveal celebrates; practice
  // results render flat as before.
  const [anim, setAnim] = useState<"in" | "out">("in");
  const [confettiDone, setConfettiDone] = useState(false);
  const dismissConfetti = useCallback(() => setConfettiDone(true), []);
  const exitTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (exitTimer.current !== null) window.clearTimeout(exitTimer.current);
  }, []);

  // Daily close actions play a pop-out first, then run the real handler. Practice
  // (or reduced-motion) closes immediately.
  const closeWith = useCallback(
    (fn: () => void) => {
      if (!daily || prefersReducedMotion()) {
        fn();
        return;
      }
      setAnim("out");
      exitTimer.current = window.setTimeout(fn, EXIT_MS);
    },
    [daily],
  );

  const filled = Math.round((score.accuracy / 100) * BAR_SEGMENTS);

  // Stack 16-step feedback as 8+8 whenever the result card is in its narrow mode.
  useEffect(() => {
    const mq = window.matchMedia(NARROW_RESULT_MQ);
    const sync = () => setNarrowLayout(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(""), 2400);
  }, []);

  // Synchronous last-resort copy for browsers without the async Clipboard API
  // (older mobile Safari/WebView). Must run inside the user gesture.
  const legacyCopy = useCallback((text: string): boolean => {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }, []);

  const copy = useCallback(async () => {
    const text = buildShareText({ level, score, config, player, daily });

    // Prefer the native share sheet on touch devices — the most reliable way to
    // get the grid out of the app on phones, where clipboard writes are flaky.
    // Desktop skips this and copies straight to clipboard + tooltip.
    if (prefersNativeShare()) {
      try {
        await navigator.share({ text });
        return;
      } catch (err) {
        // User dismissed the sheet — not an error, don't fall through to a toast.
        if (err instanceof DOMException && err.name === "AbortError") return;
        // Anything else (share unsupported for this payload): fall back to copy.
      }
    }

    try {
      await navigator.clipboard.writeText(text);
      flashToast("Copied to clipboard");
      return;
    } catch {
      // fall through to legacy copy
    }

    flashToast(legacyCopy(text) ? "Copied to clipboard" : "Couldn't copy");
  }, [level, score, config, player, daily, flashToast, legacyCopy]);

  // Share button wrapped with a tooltip bubble that pops up over it on copy
  // (used in both the daily and practice action rows).
  const shareButton = (className: string) => (
    <span className="share-btn-wrap">
      {toast && (
        <span className="share-tip" role="status">
          {toast}
        </span>
      )}
      <button className={className} onClick={copy}>
        Share
      </button>
    </span>
  );

  return (
    <div
      className={`overlay${daily ? " overlay--daily" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Results"
    >
      {daily && !confettiDone && (
        <ResultConfetti
          intensity={confettiIntensity(score.accuracy)}
          onDone={dismissConfetti}
        />
      )}
      <div
        className={
          daily ? `result result--pop result--${anim}` : "result"
        }
      >
        <div className="result__top">
          <span className="result__grade">{gradeLabel(score.accuracy)}</span>
          <span className="label" style={{ color: "var(--paper-2)" }}>
            {daily ? "Daily" : `Level ${level}`}
          </span>
        </div>

        <div className="result__body">
          <div className="score-readout">
            <b>{score.accuracy}</b>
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
            <div className="grid-wrap result__feedback-wrap">
              <Grid
                sounds={config.sounds}
                pattern={player}
                steps={config.steps}
                playhead={-1}
                readOnly
                cellResults={score.perCell}
                forceWrap8={narrowLayout && config.steps >= 16}
              />
            </div>
          </div>

          <div className="reveal result__feedback">
            <div className="label">The real beat</div>
            <div className="grid-wrap result__feedback-wrap">
              <Grid
                sounds={config.sounds}
                pattern={target}
                steps={config.steps}
                playhead={-1}
                readOnly
                forceWrap8={narrowLayout && config.steps >= 16}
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
              <button className="btn" onClick={onRetry}>
                Retry
              </button>
              {level < MAX_PRACTICE_LEVEL && (
                <button className="btn btn--primary" onClick={onNext}>
                  Next ▸
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
