import { useState } from "react";
import type { LevelConfig, Pattern, Score } from "../types";
import { gradeLabel } from "../game/scoring";
import { buildShareGrid, buildShareText } from "../game/share";
import { Grid } from "./Grid";

// Result overlay (phase === "result"). Flat, blocky readout: a big percentage,
// a segmented progress bar (no conic-gradient ring), hit/miss/extra stats, the
// Wordle-style emoji grid with copy, and the revealed target pattern.

interface ResultModalProps {
  level: number;
  score: Score;
  config: LevelConfig;
  target: Pattern;
  /** Daily puzzles have no "Next" - they offer Share + Back to menu instead. */
  daily?: boolean;
  onRetry: () => void;
  onNext: () => void;
  onHome?: () => void;
}

const BAR_SEGMENTS = 20;

export function ResultModal({
  level,
  score,
  config,
  target,
  daily,
  onRetry,
  onNext,
  onHome,
}: ResultModalProps) {
  const [toast, setToast] = useState("");
  const shareGrid = buildShareGrid(score, config.steps);
  const filled = Math.round((score.accuracy / 100) * BAR_SEGMENTS);

  const copy = async () => {
    const text = buildShareText(level, score, config.steps, daily);
    try {
      await navigator.clipboard.writeText(text);
      setToast("Copied to clipboard");
    } catch {
      setToast("Press Ctrl+C to copy");
    }
    window.setTimeout(() => setToast(""), 2400);
  };

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Results">
      <div className="result">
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

          <div className="share-box">
            <div className="label">Share grid</div>
            <div className="share-grid" aria-label="Shareable result grid">
              {shareGrid}
            </div>
          </div>

          <div className="reveal">
            <div className="label">The real beat</div>
            <Grid
              sounds={config.sounds}
              pattern={target}
              steps={config.steps}
              playhead={-1}
              readOnly
              mini
            />
          </div>

          <div className="toast">{toast}</div>
        </div>

        <div className="result__actions">
          {daily ? (
            <>
              <button className="btn" onClick={onRetry}>
                Retry
              </button>
              {onHome && (
                <button className="btn" onClick={onHome}>
                  Menu
                </button>
              )}
              <button className="btn btn--primary" onClick={copy}>
                Share
              </button>
            </>
          ) : (
            <>
              <button className="btn" onClick={copy}>
                Share
              </button>
              <button className="btn" onClick={onRetry}>
                Retry
              </button>
              <button className="btn btn--primary" onClick={onNext}>
                Next ▸
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
