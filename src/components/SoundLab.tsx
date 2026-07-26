import { useCallback } from "react";
import type { SoundId } from "../types";
import type { CellRef } from "../game/patternEdit";
import { useSoundLab } from "../hooks/useSoundLab";
import { useClearAnimation } from "../hooks/useClearAnimation";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { usePhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { barSlotsFor } from "../game/grid";
import {
  VERSUS_BPM_MAX,
  VERSUS_BPM_MIN,
} from "../game/versusTypes";
import { ClearBurst } from "./ClearBurst";
import { Grid } from "./Grid";
import { GridWrap } from "./GridWrap";
import { GridLayoutToggle } from "./GridLayoutToggle";
import { Palette } from "./Palette";
import { Header } from "./Header";
import { ClearIcon } from "./ClearIcon";
import { EqIcon } from "./EqIcon";
import { noteTransport } from "../game/firstVisit";

// Dev-only full-catalog free-build (mode === "soundlab"). Lets you hear every
// versus/multiplayer voice on a 32-step grid without a match. Vite strips the
// Home entry in production; the route itself also falls through when !DEV.

interface SoundLabProps {
  onHome: () => void;
}

export function SoundLab({ onHome }: SoundLabProps) {
  const {
    bpm,
    steps,
    pattern,
    selected,
    playhead,
    playing,
    sounds,
    hasHits,
    actions,
  } = useSoundLab();
  const { gridRef, handleClear, spawnCellFall, spawnCellsFall, bursts, dismissBurst } =
    useClearAnimation(actions.clear);
  // Ctrl+Z: undone shapes tumble off, restored ones stamp back in.
  const handleUndo = useCallback(
    () => actions.undo(spawnCellsFall),
    [actions.undo, spawnCellsFall]
  );

  const handleToggle = useCallback(
    (sound: SoundId, step: number) => {
      if (pattern[sound]?.[step]) spawnCellFall(sound, step);
      actions.toggleCell(sound, step);
    },
    [pattern, spawnCellFall, actions.toggleCell]
  );
  // Delete on a marquee block: the selection tumbles off as one staggered burst
  // rather than blinking out — same move as toggling each of its cells off.
  const handleClearCells = useCallback(
    (cells: CellRef[]) => {
      spawnCellsFall(cells);
      actions.clearCells(cells);
    },
    [actions.clearCells, spawnCellsFall]
  );

  const isMobile = useMobileLayout();
  const { mode: phoneGridLayout, toggle: togglePhoneGridLayout } =
    usePhoneGridLayout();
  // 32-step lab grid overflows like versus — scroll/stacked on every viewport.
  const wideGrid = barSlotsFor(steps) > 16;
  const showGridToggle = wideGrid || (isMobile && barSlotsFor(steps) >= 16);
  const buildLayout = showGridToggle ? phoneGridLayout : undefined;

  const tapTransport = (action: () => void) => () => {
    noteTransport();
    action();
  };

  return (
    <>
      <Header mode="soundlab" onHome={onHome} />
      <main className="stage">
        <div className="build-prompt">
          <b>Sound lab.</b>
          <span>Dev only — every multiplayer voice on one kit.</span>
          {showGridToggle && (
            <GridLayoutToggle
              mode={phoneGridLayout}
              onToggle={togglePhoneGridLayout}
              className="build-prompt__layout-toggle"
            />
          )}
        </div>

        <div className="panel">
          <div className="transport">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={tapTransport(playing ? actions.stop : actions.play)}
            >
              {playing ? (
                <>
                  <EqIcon bpm={bpm} /> Stop
                </>
              ) : (
                "▶ Play"
              )}
            </button>
          </div>
          <div className="remix-tempo">
            <label className="sandbox-bpm">
              <span className="label">Tempo</span>
              <input
                type="range"
                min={VERSUS_BPM_MIN}
                max={VERSUS_BPM_MAX}
                value={bpm}
                onChange={(e) => actions.setBpm(Number(e.target.value))}
                aria-label="Tempo in BPM"
              />
              <b>{bpm}</b>
            </label>
          </div>
        </div>

        <div className="panel">
          <div className="panel__head">
            <span className="panel__head-grid-left">
              <span className="label">Step grid</span>
            </span>
            <button
              type="button"
              className="btn btn--sm btn--clear"
              onClick={handleClear}
              disabled={!hasHits}
              aria-label="Clear grid"
            >
              <ClearIcon className="clear-btn__icon" />
              Clear
            </button>
          </div>
          <GridWrap ref={gridRef}>
            <Grid
              sounds={sounds}
              pattern={pattern}
              steps={steps}
              playhead={playing ? playhead : -1}
              phoneLayout={buildLayout}
              // Desktop marquee: select a block, drag it to move it, Ctrl+V to repeat it.
              selectable
              onStampCells={actions.stampCells}
              onClearCells={handleClearCells}
              onUndo={handleUndo}
              onToggle={handleToggle}
              onSoundPreview={actions.auditionSound}
            />
          </GridWrap>
        </div>

        <div className="panel">
          <div className="panel__head">
            <span className="label">Full kit ({sounds.length})</span>
            <span className="label">Tap a shape to hear it</span>
          </div>
          <Palette
            sounds={sounds}
            selected={selected}
            onSelect={actions.selectSound}
          />
        </div>
      </main>
      {bursts.map((b) => (
        <ClearBurst
          key={b.id}
          particles={b.particles}
          onDone={() => dismissBurst(b.id)}
        />
      ))}
    </>
  );
}
