import { useCallback, type ReactNode } from "react";
import type { Pattern, SoundId } from "../types";
import type { CellRef } from "../game/patternEdit";
import type { StampMode } from "../hooks/useGridSelection";
import {
  VERSUS_BPM_MAX,
  VERSUS_BPM_MIN,
  type RedactedPlayer,
  type RedactedRoom,
} from "../game/versusTypes";
import type { VersusPlaying } from "../hooks/useVersus";
import type { PhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { useClearAnimation } from "../hooks/useClearAnimation";
import { ClearBurst } from "./ClearBurst";
import { Grid } from "./Grid";
import { GridWrap } from "./GridWrap";
import { Palette } from "./Palette";
import { ClearIcon } from "./ClearIcon";

// The competitive build screen: locked kit, shared countdown, no procedural
// assists (Generate/Fill/Variation would trivialize the auto-judge, which is
// derived from the same generator rules). Submit early or ride the timer out —
// the grid auto-submits at zero.

interface VersusBuildProps {
  room: RedactedRoom;
  opponent?: RedactedPlayer;
  kit: SoundId[];
  pattern: Pattern;
  selected: SoundId;
  playhead: number;
  playing: VersusPlaying;
  countdown: number | null;
  busy: boolean;
  bpm: number;
  phoneLayout?: PhoneGridLayout;
  layoutToggle?: ReactNode;
  onToggle: (sound: SoundId, step: number) => void;
  onStampCells: (
    cells: CellRef[],
    dRow: number,
    dStep: number,
    mode: StampMode,
  ) => CellRef[] | void;
  onClearCells: (cells: CellRef[]) => void;
  /** Ctrl+Z — reports the notes it removes so they can tumble off the grid. */
  onUndo: (onRemoved?: (cells: CellRef[]) => void) => CellRef[] | null;
  onSelect: (id: SoundId) => void;
  onAudition: (id: SoundId) => void;
  onBpmChange: (bpm: number) => void;
  onPlayMine: () => void;
  onStop: () => void;
  onClear: () => void;
  onSubmit: () => void;
}

export function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function VersusBuild({
  room,
  opponent,
  kit,
  pattern,
  selected,
  playhead,
  playing,
  countdown,
  busy,
  bpm,
  phoneLayout,
  layoutToggle,
  onToggle,
  onStampCells,
  onClearCells,
  onUndo,
  onSelect,
  onAudition,
  onBpmChange,
  onPlayMine,
  onStop,
  onClear,
  onSubmit,
}: VersusBuildProps) {
  const hasHits = kit.some((id) => pattern[id]?.some(Boolean));
  const urgent = countdown !== null && countdown <= 15;

  // Same tumble-burst as single-player: clearing rains every shape down, and
  // toggling one cell off detaches just that shape. Snapshot the cell rect
  // before onToggle's state update removes it from the DOM.
  const { gridRef, handleClear, spawnCellFall, spawnCellsFall, bursts, dismissBurst } =
    useClearAnimation(onClear);
  const handleToggle = useCallback(
    (sound: SoundId, step: number) => {
      if (pattern[sound]?.[step]) spawnCellFall(sound, step);
      onToggle(sound, step);
    },
    [pattern, spawnCellFall, onToggle]
  );
  // Ctrl+Z: undone shapes tumble off, restored ones stamp back in.
  const handleUndo = useCallback(
    () => onUndo(spawnCellsFall),
    [onUndo, spawnCellsFall]
  );
  // Delete on a marquee block: the selection tumbles off as one staggered burst
  // rather than blinking out — same move as toggling each of its cells off.
  const handleClearCells = useCallback(
    (cells: CellRef[]) => {
      spawnCellsFall(cells);
      onClearCells(cells);
    },
    [onClearCells, spawnCellsFall]
  );

  return (
    <>
      <div className="build-prompt">
        <b>Build your beat.</b>
        <span>Best groove wins — set your own tempo and fill the grid.</span>
        {layoutToggle}
      </div>

      <div className="panel">
        <div className="versus-status">
          {countdown !== null && (
            <span
              className={`versus-countdown${urgent ? " versus-countdown--urgent" : ""}`}
              role="timer"
              aria-label={`${countdown} seconds left`}
            >
              ⏱ {formatCountdown(countdown)}
            </span>
          )}
          <span className="versus-rival" role="status">
            {opponent
              ? opponent.submitted
                ? `${opponent.name} has submitted!`
                : `${opponent.name} is cooking…`
              : "Opponent left the room"}
          </span>
        </div>

        <label className="sandbox-bpm versus-tempo">
          <span className="label">Tempo</span>
          <input
            type="range"
            min={VERSUS_BPM_MIN}
            max={VERSUS_BPM_MAX}
            value={bpm}
            onChange={(e) => onBpmChange(Number(e.target.value))}
            aria-label="Your beat's tempo in BPM"
          />
          <b>{bpm} BPM</b>
        </label>

        <div className="transport">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={playing === "mine" ? onStop : onPlayMine}
          >
            {playing === "mine" ? "■ Stop" : "▶ Play yours"}
          </button>
          <div className="transport__spacer" />
          <button
            type="button"
            className="btn btn--primary transport__check"
            disabled={busy || !hasHits}
            onClick={onSubmit}
          >
            <span className="transport__check-label">Submit beat ✓</span>
          </button>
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
            sounds={kit}
            pattern={pattern}
            steps={room.steps}
            playhead={playing === "mine" ? playhead : -1}
            phoneLayout={phoneLayout}
            // Multiplayer build: players pan the 32-step row themselves while previewing.
            followPlayhead={false}
            // Desktop marquee: drag a box round a block, then drag it to move it
            // or Ctrl+V to repeat it — fastest way to work a punch across 2 bars.
            selectable
            onStampCells={onStampCells}
            onClearCells={handleClearCells}
            onUndo={handleUndo}
            onToggle={handleToggle}
            onSoundPreview={onAudition}
          />
        </GridWrap>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="label label--kit">Hear your kit</span>
          <span className="label">Tap the grid to place shapes</span>
        </div>
        <Palette sounds={kit} selected={selected} onSelect={onSelect} />
      </div>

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
