import { useCallback } from "react";
import type { SoundId } from "../types";
import type { CellRef } from "../game/patternEdit";
import { ALL_SOUND_IDS } from "../game/soundIds";
import { VERSUS_BPM_MAX, VERSUS_BPM_MIN } from "../game/versusTypes";
import type { RedactedPartyRoom } from "../game/partyTypes";
import { useKitSandbox } from "../hooks/useKitSandbox";
import { useClearAnimation } from "../hooks/useClearAnimation";
import type { PhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { ClearBurst } from "./ClearBurst";
import { Grid } from "./Grid";
import { GridWrap } from "./GridWrap";
import { Palette } from "./Palette";
import { ClearIcon } from "./ClearIcon";
import { EqIcon } from "./EqIcon";
import { formatCountdown } from "./partyShared";

// Waiting for your turn. Telephone is sequential, so without this a nine-player
// lobby would leave eight people staring at a spinner for ten minutes.
//
// This is a private doodle pad — nothing here is submitted, scored, or seen by
// anyone else, and it deliberately offers the WHOLE catalog rather than the
// turn kit (playing with sounds that aren't in the chain is the point). It runs
// on useKitSandbox, the same tap-a-chip-to-add-a-row engine the Reveal Lab uses,
// which is what keeps 47 sounds from arriving as 47 grid rows.

interface TelephoneWaitProps {
  room: RedactedPartyRoom;
  /** Name of whoever is on the clock, or null if nobody is. */
  activeName: string | null;
  turnNumber: number;
  turnTotal: number;
  countdown: number | null;
  /** True once this player has taken their turn. */
  done: boolean;
  phoneLayout?: PhoneGridLayout;
}

export function TelephoneWait({
  room,
  activeName,
  turnNumber,
  turnTotal,
  countdown,
  done,
  phoneLayout,
}: TelephoneWaitProps) {
  const sandbox = useKitSandbox({
    catalog: ALL_SOUND_IDS,
    steps: room.steps,
    initialBpm: room.bpm,
  });
  const { rows, pattern, playing, playhead, selected, bpm, hasHits, actions } =
    sandbox;

  const { gridRef, handleClear, spawnCellFall, spawnCellsFall, bursts, dismissBurst } =
    useClearAnimation(actions.clear);
  const handleUndo = useCallback(
    () => actions.undo(spawnCellsFall),
    [actions, spawnCellsFall]
  );
  const handleToggle = useCallback(
    (sound: SoundId, step: number) => {
      if (pattern[sound]?.[step]) spawnCellFall(sound, step);
      actions.toggleCell(sound, step);
    },
    [pattern, spawnCellFall, actions]
  );
  // Delete on a marquee block: the selection tumbles off as one staggered burst
  // rather than blinking out — same move as toggling each of its cells off.
  const handleClearCells = useCallback(
    (cells: CellRef[]) => {
      spawnCellsFall(cells);
      actions.clearCells(cells);
    },
    [actions, spawnCellsFall]
  );

  return (
    <>
      <div className="build-prompt">
        <b>{done ? "Passed it on ✓" : "Waiting your turn."}</b>
        <span>
          {activeName
            ? `${activeName} is on turn ${turnNumber} of ${turnTotal}.`
            : "Lining up the next turn…"}{" "}
          You&apos;re hanging tight until your turn, cook something up in the
          meantime! Nothing you play is submitted.
        </span>
      </div>

      <div className="panel">
        <div className="versus-status">
          {countdown !== null && (
            <span
              className="versus-countdown"
              role="timer"
              aria-label={`${countdown} seconds left in this turn`}
            >
              ⏱ {formatCountdown(countdown)}
            </span>
          )}
          <span className="versus-rival" role="status">
            Turn {turnNumber} / {turnTotal}
          </span>
          <span className="versus-spinner" aria-hidden="true" />
        </div>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="panel__head-grid-left">
            <span className="label">
              Free play{rows.length > 0 ? ` (${rows.length})` : ""}
            </span>
          </span>
          <div className="transport telephone-doodle__transport">
            <button
              type="button"
              className="btn btn--sm btn--ghost"
              onClick={playing ? actions.stop : () => void actions.play()}
            >
              {playing ? (
                <>
                  <EqIcon bpm={bpm} /> Stop
                </>
              ) : (
                "▶ Play"
              )}
            </button>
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
        </div>

        {rows.length === 0 ? (
          <p className="telephone-empty">
            Empty grid. Tap any sound below to add its row and start playing.
          </p>
        ) : (
          <GridWrap ref={gridRef}>
            <Grid
              sounds={rows}
              pattern={pattern}
              steps={room.steps}
              playhead={playing ? playhead : -1}
              phoneLayout={phoneLayout}
              followPlayhead={false}
              selectable
              onStampCells={actions.stampCells}
              onClearCells={handleClearCells}
              onUndo={handleUndo}
              onToggle={handleToggle}
              onSoundPreview={actions.auditionSound}
            />
          </GridWrap>
        )}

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
          <span className="label">Every sound ({ALL_SOUND_IDS.length})</span>
          <span className="label">Tap to add / remove a row</span>
        </div>
        <Palette
          sounds={ALL_SOUND_IDS as SoundId[]}
          selected={selected}
          onSelect={actions.toggleKitSound}
          onGridSounds={new Set(rows)}
        />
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
