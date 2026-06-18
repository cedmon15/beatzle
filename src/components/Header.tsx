import type { Genre, Mode } from "../types";

// Top bar: brand mark (doubles as a Home button) + a context tag for the
// current mode. Each screen renders its own Header so it can show the right
// context (level/genre for puzzles, "Daily", or "Sandbox"). Purely presentational.

interface HeaderProps {
  mode: Mode;
  onHome?: () => void;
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

export function Header({ mode, onHome, level, genre }: HeaderProps) {
  const brand = (
    <div className="brand">
      <div className="brand__mark" aria-hidden="true">
        <i />
        <i />
        <i />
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
