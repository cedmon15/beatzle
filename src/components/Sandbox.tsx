import { useState } from "react";
import type { Genre } from "../types";
import { SOUNDS } from "../game/sounds";
import { useSandbox } from "../hooks/useSandbox";
import { Grid } from "./Grid";
import { Palette } from "./Palette";
import { Header } from "./Header";

// Sandbox screen (mode === "sandbox"): a free beat-builder with no target or
// score. Players get a full kit plus generation tools, then can copy a remix
// link. Mounted/unmounted by App when entering/leaving the Sandbox mode.

const GENRES: { id: Genre; label: string }[] = [
  { id: "boombap", label: "Boom Bap" },
  { id: "trap", label: "Trap" },
  { id: "disco", label: "Disco" },
  { id: "synthwave", label: "Synthwave" },
  { id: "house", label: "House" },
  { id: "techno", label: "Techno" },
  { id: "dnb", label: "Drum & Bass" },
  { id: "reggaeton", label: "Reggaeton" },
  { id: "lofi", label: "Lo-Fi" },
];

interface SandboxProps {
  onHome: () => void;
}

export function Sandbox({ onHome }: SandboxProps) {
  const { genre, bpm, steps, pattern, selected, playhead, playing, sounds, hasHits, actions } =
    useSandbox();
  const [toast, setToast] = useState("");

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(""), 2400);
  };

  const share = async () => {
    const url = actions.buildLink();
    try {
      await navigator.clipboard.writeText(url);
      flash("Remix link copied");
    } catch {
      flash("Link is in the address bar");
    }
  };

  return (
    <>
      <Header mode="sandbox" onHome={onHome} genre={genre} />
      <main className="stage">
      <div className="build-prompt">
        <b>Sandbox.</b>
        <span>Build a beat from scratch, or let the tools start you off.</span>
      </div>

      <div className="panel">
        <div className="sandbox-controls">
          <button
            className={`btn btn--primary`}
            onClick={playing ? actions.stop : actions.play}
          >
            {playing ? "■ Stop" : "▶ Play"}
          </button>

          <div className="sandbox-group" role="group" aria-label="Genre">
            {GENRES.map((g) => (
              <button
                key={g.id}
                className={`pill${genre === g.id ? " pill--active" : ""}`}
                onClick={() => actions.setGenre(g.id)}
                aria-pressed={genre === g.id}
              >
                {g.label}
              </button>
            ))}
          </div>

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

        <div className="sandbox-tools">
          <button className="btn" onClick={actions.generate}>
            ✨ Generate beat
          </button>
          <button className="btn" onClick={actions.fillSelected}>
            + Fill {SOUNDS[selected].label}
          </button>
          <button className="btn" onClick={actions.variation} disabled={!hasHits}>
            ↻ Variation
          </button>
          <button className="btn" onClick={actions.clear} disabled={!hasHits}>
            ⌫ Clear
          </button>
          <div className="transport__spacer" />
          <button className="btn btn--accent2" onClick={share} disabled={!hasHits}>
            ⇪ Copy remix link
          </button>
        </div>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="label">Step grid</span>
          <span className="label">Tap to place a shape</span>
        </div>
        <div className="grid-wrap">
          <Grid
            sounds={sounds}
            pattern={pattern}
            steps={steps}
            playhead={playing ? playhead : -1}
            onToggle={actions.toggleCell}
          />
        </div>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="label">Your kit</span>
          <span className="label">Pick a shape, then "Fill"</span>
        </div>
        <Palette sounds={sounds} selected={selected} onSelect={actions.selectSound} />
      </div>

      <div className="toast toast--sandbox">{toast}</div>
      </main>
    </>
  );
}
