import { BeatVisualizer } from "./BeatVisualizer";
import { EqIcon } from "./EqIcon";
import { Header } from "./Header";
import { GENRE_LABEL } from "../game/share";
import { useListen } from "../hooks/useListen";

// Feature: short listen links — hear a shared beat without seeing its pattern.
// The panel body is a live spectrum meter off the master bus, not the grid: a
// blurred decoy grid read as the shared beat's hits (it never was) and the
// tokens rule out blur outright.

interface ListenProps {
  beatId?: string;
  onHome: () => void;
  /** "Try it yourself!" → today's Daily Puzzle. */
  onTryDaily: () => void;
}

export function Listen({ beatId, onHome, onTryDaily }: ListenProps) {
  const { status, beat, playing, toggle, stop } = useListen(beatId);

  const goDaily = () => {
    // Stop the shared loop before leaving so it doesn't keep running under Daily.
    stop();
    onTryDaily();
  };

  return (
    <>
      <Header mode="listen" onHome={onHome} />
      <main className="stage stage--listen">
        {status === "loading" && (
          <div className="panel versus-status-card">
            <div className="versus-status-card__title">Loading beat…</div>
            <span className="versus-spinner" aria-hidden="true" />
          </div>
        )}

        {status === "missing" && (
          <div className="panel versus-status-card">
            <div className="versus-status-card__title">Beat not found</div>
            <p className="versus-form__hint">
              This beat link expired or wasn&apos;t found.
            </p>
            <button type="button" className="btn btn--primary" onClick={goDaily}>
              Try it yourself!
            </button>
          </div>
        )}

        {status === "error" && (
          <div className="panel versus-status-card">
            <div className="versus-status-card__title">Couldn&apos;t load</div>
            <p className="versus-form__hint">
              Couldn&apos;t load this beat. Try again later.
            </p>
            <button type="button" className="btn btn--primary" onClick={goDaily}>
              Try it yourself!
            </button>
          </div>
        )}

        {status === "ready" && beat && (
          <>
            <div className="build-prompt">
              <b>Someone shared a beat</b>
              <span>Hit play to hear it.</span>
            </div>

            <section className="panel listen__player" aria-label="Shared beat">
              <div className="panel__head">
                <button
                  type="button"
                  className={`btn ${playing ? "btn--ghost" : "btn--primary"}`}
                  onClick={toggle}
                  aria-label={playing ? "Stop beat" : "Play beat"}
                >
                  {playing ? (
                    <>
                      <EqIcon bpm={beat.bpm} /> Stop
                    </>
                  ) : (
                    "▶ Play"
                  )}
                </button>
                <span className="label">
                  {GENRE_LABEL[beat.genre]} · {beat.bpm} BPM
                </span>
              </div>

              <BeatVisualizer playing={playing} />
            </section>

            <div className="listen__actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={goDaily}
              >
                Try it yourself!
              </button>
              <p className="listen__cta-hint">Play today&apos;s Daily Puzzle</p>
            </div>
          </>
        )}
      </main>
    </>
  );
}
