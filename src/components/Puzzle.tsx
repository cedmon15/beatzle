import { useCallback, useEffect, useState } from "react";
import type { SoundId } from "../types";
import type { Puzzle as PuzzleDescriptor } from "../hooks/useGame";
import { useGame, DAILY_MAX_TRIES } from "../hooks/useGame";
import { useClearAnimation } from "../hooks/useClearAnimation";
import { SOUNDS } from "../game/sounds";
import { ClearBurst } from "./ClearBurst";
import { Header } from "./Header";
import { LevelIntro } from "./LevelIntro";
import { Grid } from "./Grid";
import { Palette } from "./Palette";
import { TransportControls } from "./TransportControls";
import { HowToPlayTour } from "./HowToPlayTour";
import { ResultModal } from "./ResultModal";

// One puzzle screen for both the Daily and Practice modes. Owns game state via
// useGame (the descriptor decides which) and renders intro/building/result. App
// mounts this when routing to "daily" or "practice"; onHome returns to the menu.

interface PuzzleProps {
  puzzle: PuzzleDescriptor;
  onHome: () => void;
}

/** Transport stop label when one or more layers are isolated during target playback. */
function formatIsolatedLabel(sounds: ReadonlySet<SoundId>): string | undefined {
  if (sounds.size === 0) return undefined;
  const labels = [...sounds].map((id) => SOUNDS[id].label);
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return `${labels[0]} + ${labels[1]}`;
  return labels.join(", ");
}

export function Puzzle({ puzzle, onHome }: PuzzleProps) {
  const [showHowToPlay, setShowHowToPlay] = useState(false);
  const [tourStartAtFocus, setTourStartAtFocus] = useState(false);
  const {
    config,
    phase,
    isDaily,
    completedThrough,
    player,
    target,
    selected,
    playhead,
    source,
    score,
    resultPlayer,
    triesRemaining,
    attemptFeedback,
    peekedSounds,
    maxPeeks,
    peeksRemaining,
    isolatedSounds,
    canPeek,
    actions,
  } = useGame(puzzle);

  const targetPlaying = source === "target";
  // Loop anchor: yellow column on step 0 only while hearing the reference beat.
  const gridPlayhead =
    source === "player"
      ? playhead
      : source === "target" && playhead === 0
        ? 0
        : -1;
  const paletteHint = (() => {
    if (!targetPlaying || !canPeek) return "Tap a shape to hear it";
    if (peeksRemaining > 0) {
      return `Tap a shape to focus that layer · ${peeksRemaining} left`;
    }
    return "Tap an unlocked shape to focus it";
  })();

  const hasHits = config.sounds.some((id) => player[id]?.some(Boolean));
  // Total shapes placed — the tour gates "Play yours" until a few are down.
  const placedCount = config.sounds.reduce(
    (n, id) => n + (player[id]?.filter(Boolean).length ?? 0),
    0
  );
  const { gridRef, handleClear, burst, dismissBurst } = useClearAnimation(actions.clear);

  const openHowToPlay = useCallback(() => {
    setTourStartAtFocus(false);
    setShowHowToPlay(true);
  }, []);

  // From the daily feedback tooltip: jump straight to the "Focus a layer" step.
  const openHowToPlayAtFocus = useCallback(() => {
    actions.dismissAttemptFeedback();
    setTourStartAtFocus(true);
    setShowHowToPlay(true);
  }, [actions]);

  const handleCheck = useCallback(() => {
    setShowHowToPlay(false);
    actions.check();
  }, [actions]);

  // Tour must not overlap the result screen (e.g. if Check was clicked mid-tour).
  useEffect(() => {
    if (phase === "result") setShowHowToPlay(false);
  }, [phase]);

  // Keep the feedback pill mounted through its pop-out animation: mirror the live
  // feedback into local state, then delay unmount when it clears.
  const [shownFeedback, setShownFeedback] = useState(attemptFeedback);
  const [tipState, setTipState] = useState<"in" | "out">("out");
  useEffect(() => {
    if (attemptFeedback) {
      setShownFeedback(attemptFeedback);
      setTipState("in");
      return;
    }
    setTipState("out");
    const t = window.setTimeout(() => setShownFeedback(null), 180);
    return () => window.clearTimeout(t);
  }, [attemptFeedback]);

  return (
    <>
      <Header
        mode={isDaily ? "daily" : "practice"}
        onHome={onHome}
        onHowToPlay={isDaily ? undefined : openHowToPlay}
        levelSelect={
          !isDaily && phase !== "result"
            ? {
                currentLevel: config.level,
                completedThrough,
                onSelect: actions.selectLevel,
              }
            : null
        }
      />

      {phase === "intro" ? (
        <main className="stage">
          <LevelIntro config={config} onStart={actions.begin} />
        </main>
      ) : (
        <main className="stage" data-tour="stage">
          <div className="build-prompt">
            {isDaily ? (
              <button
                type="button"
                className="btn btn--sm btn--primary build-prompt__help"
                onClick={openHowToPlay}
                aria-label="How to play"
              >
                How to play
              </button>
            ) : (
              <>
                <b>{config.steps}-step grid.</b>
                <span>{config.hint}</span>
              </>
            )}
          </div>

          <div className="panel">
            <TransportControls
              source={source}
              canCheck={hasHits && !showHowToPlay}
              isolatedLabel={formatIsolatedLabel(isolatedSounds)}
              onPlayTarget={actions.playTarget}
              onPlayPlayer={actions.playPlayer}
              onStop={actions.stop}
              onCheck={handleCheck}
            />
          </div>

          {isDaily && shownFeedback && (
            <div className={`attempt-tip attempt-tip--${tipState}`} role="status">
              <span className="attempt-tip__text">
                {shownFeedback.accuracy}% match
              </span>
              {canPeek && (
                <span className="attempt-tip__help">
                  Having Trouble?{" "}
                  <button
                    type="button"
                    className="attempt-tip__link"
                    onClick={openHowToPlayAtFocus}
                  >
                    Try isolating a layer →
                  </button>
                </span>
              )}
              <button
                type="button"
                className="attempt-tip__close"
                onClick={actions.dismissAttemptFeedback}
                aria-label="Dismiss"
              >
                ×
              </button>
            </div>
          )}

          <div className="panel" data-tour="grid">
            <div className="panel__head">
              <span className="label">Step grid</span>
              <div className="panel__head-right">
                {isDaily && (
                  <span className="build-prompt__tries">
                    {triesRemaining} of {DAILY_MAX_TRIES} tries left
                  </span>
                )}
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={handleClear}
                  disabled={!hasHits}
                  aria-label="Clear grid"
                >
                  ⌫ Clear
                </button>
              </div>
            </div>
            <div className="grid-wrap" ref={gridRef}>
              <Grid
                sounds={config.sounds}
                pattern={player}
                steps={config.steps}
                playhead={gridPlayhead}
                onToggle={phase === "result" ? undefined : actions.toggleCell}
                readOnly={phase === "result"}
                cellResults={phase === "result" && score ? score.perCell : undefined}
              />
            </div>
          </div>

          <div className="panel" data-tour="palette">
            <div className="panel__head">
              <span className="label">Your kit</span>
              <span className="label palette-hint">
                {paletteHint}
                {targetPlaying && canPeek && (
                  <span className="peek-pips" aria-hidden="true">
                    {Array.from({ length: maxPeeks }, (_, i) => (
                      <span
                        key={i}
                        className={
                          i < peeksRemaining
                            ? "peek-pip peek-pip--full"
                            : "peek-pip peek-pip--spent"
                        }
                      />
                    ))}
                  </span>
                )}
              </span>
            </div>
            <Palette
              sounds={config.sounds}
              selected={selected}
              onSelect={actions.selectSound}
              targetPlaying={targetPlaying && canPeek}
              peekedSounds={peekedSounds}
              peeksRemaining={peeksRemaining}
              isolatedSounds={isolatedSounds}
              onIsolate={canPeek ? actions.isolateLayer : undefined}
            />
          </div>
        </main>
      )}

      {phase === "result" && score && (
        <ResultModal
          level={config.level}
          score={score}
          config={config}
          target={target}
          player={resultPlayer}
          daily={isDaily}
          onRetry={actions.retry}
          onNext={actions.nextLevel}
          onHome={onHome}
        />
      )}
      {burst && <ClearBurst particles={burst} onDone={dismissBurst} />}
      <HowToPlayTour
        open={showHowToPlay}
        onClose={() => setShowHowToPlay(false)}
        source={source}
        isolatedSounds={isolatedSounds}
        placedCount={placedCount}
        canPeek={canPeek}
        startAtFocusStep={tourStartAtFocus}
        onStopPlayback={actions.stop}
      />
    </>
  );
}
