import type { PlaySource } from "../hooks/useGame";

// Playback + submit controls. The two play buttons toggle to "Stop" while their
// own loop is live so there's always one obvious way to silence audio. "Check
// it" is the submit action that scores the player's grid.

interface TransportProps {
  source: PlaySource;
  canCheck: boolean;
  /** Friendly label when a layer peek is soloing one instrument. */
  isolatedLabel?: string;
  onPlayTarget: () => void;
  onPlayPlayer: () => void;
  onStop: () => void;
  onCheck: () => void;
}

export function TransportControls({
  source,
  canCheck,
  isolatedLabel,
  onPlayTarget,
  onPlayPlayer,
  onStop,
  onCheck,
}: TransportProps) {
  const targetStopLabel =
    source === "target" && isolatedLabel
      ? `■ Stop · hearing ${isolatedLabel} only`
      : "■ Stop";

  return (
    <div className="transport">
      <button
        type="button"
        className="btn btn--ghost"
        data-tour="play-target"
        onClick={source === "target" ? onStop : onPlayTarget}
      >
        {source === "target" ? targetStopLabel : "▶ Play the beat"}
      </button>
      <button
        type="button"
        className="btn btn--ghost"
        data-tour="play-player"
        onClick={source === "player" ? onStop : onPlayPlayer}
      >
        {source === "player" ? "■ Stop" : "▶ Play yours"}
      </button>

      <div className="transport__spacer" />

      <button
        type="button"
        className="btn btn--primary"
        data-tour="check"
        onClick={onCheck}
        disabled={!canCheck}
      >
        Check it ✓
      </button>
    </div>
  );
}
