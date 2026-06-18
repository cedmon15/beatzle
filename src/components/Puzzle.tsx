import type { Puzzle as PuzzleDescriptor } from "../hooks/useGame";
import { useGame } from "../hooks/useGame";
import { Header } from "./Header";
import { LevelIntro } from "./LevelIntro";
import { Grid } from "./Grid";
import { Palette } from "./Palette";
import { TransportControls } from "./TransportControls";
import { ResultModal } from "./ResultModal";

// One puzzle screen for both the Daily and Practice modes. Owns game state via
// useGame (the descriptor decides which) and renders intro/building/result. App
// mounts this when routing to "daily" or "practice"; onHome returns to the menu.

interface PuzzleProps {
  puzzle: PuzzleDescriptor;
  onHome: () => void;
}

export function Puzzle({ puzzle, onHome }: PuzzleProps) {
  const { config, phase, isDaily, player, target, selected, playhead, source, score, actions } =
    useGame(puzzle);

  const hasHits = config.sounds.some((id) => player[id]?.some(Boolean));

  return (
    <>
      <Header
        mode={isDaily ? "daily" : "practice"}
        onHome={onHome}
        level={config.level}
        genre={config.genre}
      />

      {phase === "intro" ? (
        <main className="stage">
          <LevelIntro config={config} onStart={actions.begin} />
        </main>
      ) : (
        <main className="stage">
          <div className="build-prompt">
            <b>{config.steps}-step grid.</b>
            <span>{config.hint}</span>
          </div>

          <div className="panel">
            <TransportControls
              source={source}
              canCheck={hasHits}
              onPlayTarget={actions.playTarget}
              onPlayPlayer={actions.playPlayer}
              onStop={actions.stop}
              onCheck={actions.check}
            />
          </div>

          <div className="panel">
            <div className="panel__head">
              <span className="label">Step grid</span>
              {isDaily ? (
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={actions.clear}
                  disabled={!hasHits}
                  aria-label="Clear grid"
                >
                  ⌫ Clear
                </button>
              ) : (
                <span className="label">Tap to place a shape</span>
              )}
            </div>
            <div className="grid-wrap">
              <Grid
                sounds={config.sounds}
                pattern={player}
                steps={config.steps}
                playhead={source === "player" ? playhead : -1}
                onToggle={actions.toggleCell}
              />
            </div>
          </div>

          <div className="panel">
            <div className="panel__head">
              <span className="label">Your kit</span>
              <span className="label">Tap a shape to hear it</span>
            </div>
            <Palette
              sounds={config.sounds}
              selected={selected}
              onSelect={actions.selectSound}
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
          daily={isDaily}
          onRetry={actions.retry}
          onNext={actions.nextLevel}
          onHome={onHome}
        />
      )}
    </>
  );
}
