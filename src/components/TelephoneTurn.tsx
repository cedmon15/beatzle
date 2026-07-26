import { useCallback, type ReactNode } from "react";
import type { Pattern, SoundId } from "../types";
import type { CellRef } from "../game/patternEdit";
import type { StampMode } from "../hooks/useGridSelection";
import {
  TELEPHONE_MAX_LISTENS,
  type RedactedPartyRoom,
} from "../game/partyTypes";
import type { PartyPlaying } from "../hooks/useParty";
import type { PhoneGridLayout } from "../hooks/usePhoneGridLayout";
import { useClearAnimation } from "../hooks/useClearAnimation";
import { ClearBurst } from "./ClearBurst";
import { Grid } from "./Grid";
import { GridWrap } from "./GridWrap";
import { Palette } from "./Palette";
import { ClearIcon } from "./ClearIcon";
import { formatCountdown } from "./partyShared";

// Your turn in the chain: hear the beat (three times, no more), then rebuild it.
//
// The grid starts EMPTY and grows one lane at a time as you tap kit chips —
// the Reveal Lab interaction. That matters here because the kit deliberately
// contains sounds that are not in the beat, picked to be easy to mishear for
// ones that are (see game/confusable.ts). Showing every lane up front would
// turn "what did I hear?" into "rule out eight rows"; making you add the lanes
// you believe in is the actual guess.

interface TelephoneTurnProps {
  room: RedactedPartyRoom;
  /** The kit on offer: real lanes plus decoys, in catalog order. */
  kit: SoundId[];
  /** Lanes the player has committed to so far. */
  rows: SoundId[];
  pattern: Pattern;
  selected: SoundId;
  playhead: number;
  playing: PartyPlaying;
  countdown: number | null;
  listensLeft: number;
  canHear: boolean;
  busy: boolean;
  turnNumber: number;
  turnTotal: number;
  phoneLayout?: PhoneGridLayout;
  layoutToggle?: ReactNode;
  onPlayHeard: () => void;
  onStop: () => void;
  onToggle: (sound: SoundId, step: number) => void;
  onStampCells: (
    cells: CellRef[],
    dRow: number,
    dStep: number,
    mode: StampMode,
  ) => CellRef[] | void;
  onClearCells: (cells: CellRef[]) => void;
  onUndo: (onRemoved?: (cells: CellRef[]) => void) => CellRef[] | null;
  onToggleKitSound: (id: SoundId) => void;
  onAudition: (id: SoundId) => void;
  onClear: () => void;
  onSubmit: () => void;
}

export function TelephoneTurn({
  room,
  kit,
  rows,
  pattern,
  selected,
  playhead,
  playing,
  countdown,
  listensLeft,
  canHear,
  busy,
  turnNumber,
  turnTotal,
  phoneLayout,
  layoutToggle,
  onPlayHeard,
  onStop,
  onToggle,
  onStampCells,
  onClearCells,
  onUndo,
  onToggleKitSound,
  onAudition,
  onClear,
  onSubmit,
}: TelephoneTurnProps) {
  const hasHits = rows.some((id) => pattern[id]?.some(Boolean));
  const urgent = countdown !== null && countdown <= 15;
  const hearing = playing === "heard";
  const spent = TELEPHONE_MAX_LISTENS - listensLeft;

  const { gridRef, handleClear, spawnCellFall, spawnCellsFall, bursts, dismissBurst } =
    useClearAnimation(onClear);
  const handleUndo = useCallback(
    () => onUndo(spawnCellsFall),
    [onUndo, spawnCellsFall]
  );
  const handleToggle = useCallback(
    (sound: SoundId, step: number) => {
      if (pattern[sound]?.[step]) spawnCellFall(sound, step);
      onToggle(sound, step);
    },
    [pattern, spawnCellFall, onToggle]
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
        <b>Your turn.</b>
        <span>
          Listen, then rebuild what you heard. Tap a sound below to put its row
          on the grid. Not everything in the kit is in the beat.
        </span>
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
            Turn {turnNumber} of {turnTotal}
          </span>
        </div>

        <div className="transport telephone-listen">
          {/* Button + pips travel together — when the transport wraps on a
              phone, the budget must not orphan onto its own line. */}
          <span className="telephone-listen__group">
            <button
              type="button"
              className={`btn ${hearing ? "btn--ghost" : "btn--primary"}`}
              disabled={!canHear || (!hearing && listensLeft <= 0)}
              onClick={hearing ? onStop : onPlayHeard}
            >
              {hearing
                ? "■ Stop"
                : listensLeft > 0
                  ? `▶ Play the beat (${listensLeft} left)`
                  : "No plays left"}
            </button>
            <span
              className="telephone-listen__pips"
              role="img"
              aria-label={`${listensLeft} of ${TELEPHONE_MAX_LISTENS} plays left`}
            >
              {Array.from({ length: TELEPHONE_MAX_LISTENS }, (_, i) => (
                <i
                  key={i}
                  className={`telephone-listen__pip${
                    i < spent ? " telephone-listen__pip--spent" : ""
                  }`}
                />
              ))}
            </span>
          </span>
          <div className="transport__spacer" />
          <button
            type="button"
            className="btn btn--primary transport__check"
            disabled={busy || !hasHits}
            onClick={onSubmit}
          >
            <span className="transport__check-label">Lock it in ✓</span>
          </button>
        </div>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="panel__head-grid-left">
            <span className="label">
              Your version{rows.length > 0 ? ` (${rows.length})` : ""}
            </span>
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
        {rows.length === 0 ? (
          <p className="telephone-empty">
            Empty grid. Tap a sound in the kit below to add its row.
          </p>
        ) : (
          <GridWrap ref={gridRef}>
            <Grid
              sounds={rows}
              pattern={pattern}
              steps={room.steps}
              playhead={playing === "mine" ? playhead : -1}
              phoneLayout={phoneLayout}
              followPlayhead={false}
              selectable
              onStampCells={onStampCells}
              onClearCells={handleClearCells}
              onUndo={handleUndo}
              onToggle={handleToggle}
              onSoundPreview={onAudition}
            />
          </GridWrap>
        )}
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="label">Kit ({kit.length})</span>
          <span className="label">Tap to add / remove a row</span>
        </div>
        {/* onGridSounds puts the palette in add/remove-row mode (Reveal Lab
            behaviour): the tap toggles the row and previews on add only, so
            removing a lane doesn't re-trigger the voice. Auditioning a sound is
            free here, as it is everywhere else in the game — the challenge is
            remembering the beat, not remembering which chip is which. */}
        <Palette
          sounds={kit}
          selected={selected}
          onSelect={onToggleKitSound}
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
