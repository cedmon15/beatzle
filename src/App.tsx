import { useGame } from "./hooks/useGame";
import { Header } from "./components/Header";
import { LevelIntro } from "./components/LevelIntro";
import { Grid } from "./components/Grid";
import { Palette } from "./components/Palette";
import { TransportControls } from "./components/TransportControls";
import { ResultModal } from "./components/ResultModal";

// Root component: owns the game state via useGame and renders the screen for the
// current phase (intro / building / result). The build UI stays mounted under
// the result overlay so the reveal animates in over the player's own grid.
export default function App() {
  const game = useGame(1);
  const { config, phase, player, target, selected, playhead, source, score, actions } =
    game;

  const hasHits = config.sounds.some((id) => player[id]?.some(Boolean));

  return (
    <div className="app">
      <Header level={config.level} genre={config.genre} />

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
              <span className="label">Tap to place a shape</span>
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
          onRetry={actions.retry}
          onNext={actions.nextLevel}
        />
      )}
    </div>
  );
}
