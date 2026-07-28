import { useCallback } from "react";
import type { SoundId } from "../types";
import type { CellRef } from "../game/patternEdit";
import { useSandbox } from "../hooks/useSandbox";
import { useClearAnimation } from "../hooks/useClearAnimation";
import { useBeatShare } from "../hooks/useBeatShare";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { usePhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { buildRemixCaption, SHARE_URL } from "../game/share";
import { barSlotsFor } from "../game/grid";
import { ClearBurst } from "./ClearBurst";
import { Grid } from "./Grid";
import { GridWrap } from "./GridWrap";
import { GridLayoutToggle } from "./GridLayoutToggle";
import { Palette } from "./Palette";
import { Header } from "./Header";
import { TransportControls } from "./TransportControls";
import { ClearIcon } from "./ClearIcon";

// Remix screen (mode === "sandbox"): reached from the daily's Remix button or a
// shared #remix= link. It mirrors the daily puzzle's controls — "Play the beat"
// auditions today's daily for comparison, "Play yours" plays the remix — but has
// no submit/Check (nothing to score) and adds a tempo slider. Mounted/unmounted
// by App when entering/leaving the mode.

interface SandboxProps {
  onHome: () => void;
  /** Encoded remix payload from the URL (#/sandbox?remix=...) to load on mount. */
  remix?: string;
}

export function Sandbox({ onHome, remix }: SandboxProps) {
  const {
    genre,
    bpm,
    steps,
    melody,
    pattern,
    selected,
    playhead,
    source,
    sounds,
    hasHits,
    actions,
  } = useSandbox(remix);
  const { gridRef, handleClear, spawnCellFall, spawnCellsFall, bursts, dismissBurst } =
    useClearAnimation(actions.clear);

  // Toggling an occupied cell off makes its shape detach, fall, and bounce —
  // the rect is snapshotted before toggleCell's state update removes it.
  const handleToggle = useCallback(
    (sound: SoundId, step: number) => {
      if (pattern[sound]?.[step]) spawnCellFall(sound, step);
      actions.toggleCell(sound, step);
    },
    [pattern, spawnCellFall, actions.toggleCell]
  );
  // Ctrl+Z: shapes the undo takes away tumble off the grid, shapes it brings
  // back stamp in on their own — the same two moves as clicking a cell.
  const handleUndo = useCallback(
    () => actions.undo(spawnCellsFall),
    [actions.undo, spawnCellsFall]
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
  const { toast, share } = useBeatShare({
    pattern,
    steps,
    bpm,
    genre,
    melody,
    caption: buildRemixCaption(genre, bpm),
    url: SHARE_URL,
  });
  const isMobile = useMobileLayout();
  const { mode: phoneGridLayout, toggle: togglePhoneGridLayout } = usePhoneGridLayout();
  const showPhoneGridToggle = isMobile && barSlotsFor(steps) >= 16;

  return (
    <>
      <Header mode="sandbox" onHome={onHome} />
      <main className="stage">
        <div className="build-prompt">
          <b>Remix.</b>
          <span>Tweak the beat — play today&apos;s daily to compare.</span>
          {showPhoneGridToggle && (
            <GridLayoutToggle
              mode={phoneGridLayout}
              onToggle={togglePhoneGridLayout}
              className="build-prompt__layout-toggle"
            />
          )}
        </div>

        <div className="panel">
          <TransportControls
            source={source}
            bpm={bpm}
            onPlayTarget={actions.playTarget}
            onPlayPlayer={actions.playPlayer}
            onStop={actions.stop}
          />
          <div className="remix-tempo">
            <label className="sandbox-bpm">
              <span className="label">Tempo</span>
              <input
                type="range"
                min={60}
                max={180}
                value={bpm}
                onChange={(e) => actions.setBpm(Number(e.target.value))}
                aria-label="Tempo in BPM"
              />
              <b>{bpm}</b>
            </label>
          </div>
          <div className="sandbox-share">
            <span className="share-btn-wrap">
              {toast && (
                <span className="share-tip" role="status">
                  {toast}
                </span>
              )}
              <button
                type="button"
                className="btn btn--primary"
                onClick={share}
                disabled={!hasHits}
              >
                Share beat
              </button>
            </span>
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
              playhead={source === "player" ? playhead : -1}
              phoneLayout={showPhoneGridToggle ? phoneGridLayout : undefined}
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
            <span className="label label--kit">Hear your kit</span>
            <span className="label">Tap the grid to place shapes</span>
          </div>
          <Palette sounds={sounds} selected={selected} onSelect={actions.selectSound} />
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
