import type { Mode } from "../types";
import { LevelSelect } from "./LevelSelect";
import { SupportTipButton } from "./SupportTipButton";

// Top bar: brand mark (doubles as a Home button) + practice level strip + tags.
// LevelSelect sits in the header center on desktop; wraps to full width on phones.
// Menu mode also hosts the tip CTA in header__meta (desktop); phone uses the
// Home stack card instead.

interface LevelSelectConfig {
  currentLevel: number;
  completedLevels: number[];
  onSelect: (level: number) => void;
}

interface HeaderProps {
  mode: Mode;
  onHome?: () => void;
  /** Puzzle screens pass this to open the stepped How to play modal. */
  onHowToPlay?: () => void;
  /** Practice mode only — level carousel embedded in the header. */
  levelSelect?: LevelSelectConfig | null;
}

export function Header({
  mode,
  onHome,
  onHowToPlay,
  levelSelect,
}: HeaderProps) {
  const showLevelSelect = mode === "practice" && levelSelect != null;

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
        beat<b>zle</b>
      </div>
    </div>
  );

  return (
    <header
      className={`header${showLevelSelect ? " header--with-levels" : ""}`}
    >
      {onHome ? (
        <button className="brand-btn header__brand" onClick={onHome} aria-label="Back to menu">
          {brand}
        </button>
      ) : (
        <div className="header__brand">{brand}</div>
      )}

      {showLevelSelect && (
        <LevelSelect
          currentLevel={levelSelect.currentLevel}
          completedLevels={levelSelect.completedLevels}
          onSelect={levelSelect.onSelect}
        />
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
        {mode === "menu" && (
          <SupportTipButton className="btn--sm header-support" />
        )}
        {mode === "daily" && <span className="tag">Daily</span>}
        {mode === "sandbox" && <span className="tag">Sandbox</span>}
        {mode === "soundlab" && <span className="tag">Sound lab</span>}
        {mode === "dailylab" && <span className="tag">Daily lab</span>}
        {mode === "revlab" && <span className="tag">Reveal lab</span>}
        {mode === "versus" && <span className="tag tag--accent">Battle</span>}
        {mode === "vote" && <span className="tag tag--accent">Vote</span>}
        {mode === "party" && <span className="tag tag--accent">Party</span>}
        {mode === "about" && <span className="tag">Feedback/About</span>}
      </div>
    </header>
  );
}
