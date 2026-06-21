import { useSandbox } from "../hooks/useSandbox";
import { useClearAnimation } from "../hooks/useClearAnimation";
import { ClearBurst } from "./ClearBurst";
import { Grid } from "./Grid";
import { Palette } from "./Palette";
import { Header } from "./Header";

// Sandbox screen (mode === "sandbox"): a free beat-builder with no target or
// score. Mounted/unmounted by App when entering/leaving the Sandbox mode.

/* Genre + generator tools disabled for now — re-enable when procedural beats are needed again.
import type { Genre } from "../types";

const GENRES: { id: Genre; label: string }[] = [
  { id: "boombap", label: "Boom Bap" },
  { id: "trap", label: "Trap" },
  { id: "disco", label: "Disco" },
  { id: "house", label: "House" },
  { id: "techno", label: "Techno" },
  { id: "dnb", label: "Drum & Bass" },
  { id: "drill", label: "Drill" },
];
*/

interface SandboxProps {
  onHome: () => void;
  /** Encoded remix payload from the URL (#/sandbox?remix=...) to load on mount. */
  remix?: string;
}

export function Sandbox({ onHome, remix }: SandboxProps) {
  const { bpm, steps, pattern, selected, playhead, playing, sounds, hasHits, actions } =
    useSandbox(remix);
  const { gridRef, handleClear, burst, dismissBurst } = useClearAnimation(actions.clear);

  /* Remix link copy disabled while generator/genre UI is commented out.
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
  */

  return (
    <>
      <Header mode="sandbox" onHome={onHome} />
      <main className="stage">
        <div className="build-prompt">
          <b>Sandbox.</b>
          <span>Build a beat from scratch on the step grid.</span>
        </div>

        <div className="panel sandbox-header">
          <button
            type="button"
            className="btn btn--primary"
            onClick={playing ? actions.stop : actions.play}
          >
            {playing ? "■ Stop" : "▶ Play"}
          </button>
          <button
            type="button"
            className="btn"
            onClick={handleClear}
            disabled={!hasHits}
            aria-label="Clear grid"
          >
            ⌫ Clear
          </button>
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

        {/* Old genre + generator toolbar — restore alongside GENRES when needed again.
        <div className="panel">
          <div className="sandbox-controls">...</div>
          <div className="sandbox-tools">...</div>
        </div>
        */}

        <div className="panel">
          <div className="panel__head">
            <span className="label">Step grid</span>
            <span className="label">Tap to place a shape</span>
          </div>
          <div className="grid-wrap" ref={gridRef}>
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
            <span className="label">Tap a shape to hear it</span>
          </div>
          <Palette sounds={sounds} selected={selected} onSelect={actions.selectSound} />
        </div>
      </main>
      {burst && <ClearBurst particles={burst} onDone={dismissBurst} />}
    </>
  );
}
