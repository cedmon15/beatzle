import type { Genre } from "../types";

// Top bar: brand mark + current level/genre context. Purely presentational;
// values come from useGame via App.

interface HeaderProps {
  level: number;
  genre: Genre;
}

const GENRE_LABELS: Record<Genre, string> = {
  boombap: "Boom Bap",
  trap: "Trap",
  disco: "Disco",
  synthwave: "Synthwave",
};

export function Header({ level, genre }: HeaderProps) {
  return (
    <header className="header">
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
      <div className="header__meta">
        <span className="tag">
          LVL <b>{level}</b>
        </span>
        <span className="tag tag--accent">{GENRE_LABELS[genre]}</span>
      </div>
    </header>
  );
}
