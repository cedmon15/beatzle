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

/**
 * Turns the daily/personal mode tag into a two-way switch between the two
 * challenge puzzles. Absent until the Personal Challenge is unlocked, at which
 * point the same chip becomes a button in-place — no header reflow.
 */
interface ChallengeSwitchConfig {
  current: "daily" | "personal";
  onSwitch: () => void;
  /** Orange bob — Personal Challenge unlocked but not yet opened today. */
  pulse?: boolean;
}

interface HeaderProps {
  mode: Mode;
  onHome?: () => void;
  /** Puzzle screens pass this to open the stepped How to play modal. */
  onHowToPlay?: () => void;
  /** Practice mode only — level carousel embedded in the header. */
  levelSelect?: LevelSelectConfig | null;
  /** Daily/personal only — swap between the two challenge puzzles. */
  challengeSwitch?: ChallengeSwitchConfig | null;
}

export function Header({
  mode,
  onHome,
  onHowToPlay,
  levelSelect,
  challengeSwitch,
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
        {challengeSwitch ? (
          <button
            type="button"
            className={`tag tag--switch${challengeSwitch.pulse ? " tag--pulse" : ""}`}
            onClick={challengeSwitch.onSwitch}
            aria-label={
              challengeSwitch.current === "daily"
                ? "Showing the Daily puzzle. Switch to your Personal Challenge."
                : "Showing your Personal Challenge. Switch to the Daily puzzle."
            }
          >
            {challengeSwitch.current === "daily" ? "Daily" : "Personal"}
            <span className="tag__switch-glyph" aria-hidden="true">
              ⇄
            </span>
          </button>
        ) : (
          <>
            {mode === "daily" && <span className="tag">Daily</span>}
            {mode === "personal" && <span className="tag">Personal</span>}
          </>
        )}
        {mode === "sandbox" && <span className="tag">Sandbox</span>}
        {mode === "soundlab" && <span className="tag">Sound lab</span>}
        {mode === "dailylab" && <span className="tag">Daily lab</span>}
        {mode === "personallab" && <span className="tag">Personal lab</span>}
        {mode === "revlab" && <span className="tag">Reveal lab</span>}
        {mode === "versus" && <span className="tag tag--accent">Battle</span>}
        {mode === "vote" && <span className="tag tag--accent">Vote</span>}
        {mode === "party" && <span className="tag tag--accent">Party</span>}
        {mode === "listen" && <span className="tag">Listen</span>}
        {mode === "about" && <span className="tag">Feedback/About</span>}
      </div>
    </header>
  );
}
