import type { Genre, Mode } from "../types";

// Top bar: brand mark (doubles as a Home button) + a context tag for the
// current mode. Each screen renders its own Header so it can show the right
// context (level/genre for puzzles, "Daily", or "Sandbox"). Purely presentational.

interface HeaderProps {
  mode: Mode;
  onHome?: () => void;
  /** Puzzle screens pass this to open the stepped How to play modal. */
  onHowToPlay?: () => void;
  level?: number;
  genre?: Genre;
}

const GENRE_LABELS: Record<Genre, string> = {
  boombap: "Boom Bap",
  trap: "Trap",
  disco: "Disco",
  synthwave: "Synthwave",
  house: "House",
  techno: "Techno",
  dnb: "Drum & Bass",
  reggaeton: "Reggaeton",
  lofi: "Lo-Fi",
};

export function Header({ mode, onHome, onHowToPlay, level, genre }: HeaderProps) {
  const brand = (
    <div className="brand">
      <div className="brand__mark" aria-hidden="true">
        <i />
        <i />
        {/* SVG keeps a uniform ink stroke; clip-path borders skew on diagonals. */}
        <svg className="brand__mark-tri" viewBox="0 0 11 11" aria-hidden="true">
          <polygon points="5.5,0.75 10.25,10.25 0.75,10.25" />
        </svg>
      </div>
      <div className="brand__name">
        beat<b>match</b>
      </div>
    </div>
  );

  return (
    <header className="header">
      {onHome ? (
        <button className="brand-btn" onClick={onHome} aria-label="Back to menu">
          {brand}
        </button>
      ) : (
        brand
      )}

      <div className="header__meta">
        {onHowToPlay && (
          <button
            type="button"
            className="btn btn--sm btn--ghost header__help"
            onClick={onHowToPlay}
            aria-label="How to play"
          >
            How to play
          </button>
        )}
        {mode === "practice" && (
          <span className="tag">
            LVL <b>{level}</b>
          </span>
        )}
        {mode === "daily" && <span className="tag">Daily</span>}
        {mode === "sandbox" && <span className="tag">Sandbox</span>}
        {genre && mode !== "sandbox" && (
          <span className="tag tag--accent">{GENRE_LABELS[genre]}</span>
        )}
      </div>
    </header>
  );
}
