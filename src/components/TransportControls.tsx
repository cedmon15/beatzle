import type { PlaySource } from "../hooks/useGame";
import { noteTransport } from "../game/firstVisit";
import { EqIcon } from "./EqIcon";

// Playback + submit controls. The two play buttons toggle to "Stop" while their
// own loop is live so there's always one obvious way to silence audio. "Check
// it" is the submit action that scores the player's grid — omit onCheck (e.g.
// remix mode) to drop the submit button entirely.

interface TransportProps {
  source: PlaySource;
  /** Friendly label when a layer peek is soloing one instrument. */
  isolatedLabel?: string;
  onPlayTarget: () => void;
  onPlayPlayer: () => void;
  onStop: () => void;
  /** Submit action. When omitted, the "Check it" button is not rendered. */
  onCheck?: () => void;
  /** Whether the grid is submittable; only meaningful when onCheck is provided. */
  canCheck?: boolean;
  /** Daily puzzle: compact tries chip on Check (shown on phone). */
  dailyTries?: { remaining: number; max: number };
  /** Paces the playing-button EQ bars to the beat (defaults to 100). */
  bpm?: number;
}

export function TransportControls({
  source,
  canCheck,
  isolatedLabel,
  onPlayTarget,
  onPlayPlayer,
  onStop,
  onCheck,
  dailyTries,
  bpm,
}: TransportProps) {
  // Every tap on a play/stop button is a transport interaction the sound hint
  // watches (a confused flurry of these means they probably can't hear it).
  const tap = (action: () => void) => () => {
    noteTransport();
    action();
  };

  return (
    <div className="transport">
      <button
        type="button"
        className="btn btn--ghost"
        data-tour="play-target"
        onClick={tap(source === "target" ? onStop : onPlayTarget)}
      >
        {source === "target" ? (
          <>
            <EqIcon bpm={bpm} /> Stop
            {isolatedLabel ? ` · hearing ${isolatedLabel} only` : ""}
          </>
        ) : (
          "▶ Play the beat"
        )}
      </button>
      <button
        type="button"
        className="btn btn--ghost"
        data-tour="play-player"
        onClick={tap(source === "player" ? onStop : onPlayPlayer)}
      >
        {source === "player" ? (
          <>
            <EqIcon bpm={bpm} /> Stop
          </>
        ) : (
          "▶ Play yours"
        )}
      </button>

      {onCheck && (
        <>
          <div className="transport__spacer" />

          <button
            type="button"
            className="btn btn--primary transport__check"
            data-tour="check"
            onClick={onCheck}
            disabled={!canCheck}
            aria-label={
              dailyTries
                ? `Check it. ${dailyTries.remaining} of ${dailyTries.max} ${
                    dailyTries.max === 1 ? "try" : "tries"
                  } left`
                : "Check it"
            }
          >
            <span className="transport__check-label">Check it ✓</span>
            {dailyTries && (
              <span className="transport__check-tries" aria-hidden="true">
                {dailyTries.remaining}/{dailyTries.max}
              </span>
            )}
          </button>
        </>
      )}
    </div>
  );
}
