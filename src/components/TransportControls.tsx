import type { PlaySource } from "../hooks/useGame";

// Playback + submit controls. The two play buttons toggle to "Stop" while their
// own loop is live so there's always one obvious way to silence audio. "Check
// it" is the submit action that scores the player's grid.

interface TransportProps {
  source: PlaySource;
  canCheck: boolean;
  onPlayTarget: () => void;
  onPlayPlayer: () => void;
  onStop: () => void;
  onCheck: () => void;
}

export function TransportControls({
  source,
  canCheck,
  onPlayTarget,
  onPlayPlayer,
  onStop,
  onCheck,
}: TransportProps) {
  return (
    <div className="transport">
      <button
        className="btn btn--ghost"
        onClick={source === "target" ? onStop : onPlayTarget}
      >
        {source === "target" ? "■ Stop" : "▶ Play the beat"}
      </button>
      <button
        className="btn btn--ghost"
        onClick={source === "player" ? onStop : onPlayPlayer}
      >
        {source === "player" ? "■ Stop" : "▶ Play yours"}
      </button>

      <div className="transport__spacer" />

      <button className="btn btn--primary" onClick={onCheck} disabled={!canCheck}>
        Check it ✓
      </button>
    </div>
  );
}
