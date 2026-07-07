import type { CSSProperties } from "react";

// Tiny three-bar equalizer shown on a play/stop button while its loop is live.
// Purely cosmetic: the bars bounce on a CSS loop paced to the beat via
// --eq-dur (60/bpm seconds per cycle) — no audio analysis, so it can't disturb
// the scheduler or the iOS context-rebuild dance. Under reduced motion the
// kill-switch freezes it into a static three-bar "playing" glyph.

export function EqIcon({ bpm = 100 }: { bpm?: number }) {
  return (
    <span
      className="eq"
      style={{ "--eq-dur": `${60 / bpm}s` } as CSSProperties}
      aria-hidden="true"
    >
      <i />
      <i />
      <i />
    </span>
  );
}
