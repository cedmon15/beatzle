import type { LevelConfig } from "../types";
import { SOUNDS } from "../game/sounds";
import { Shape } from "./Shape";

// Intro screen shown before each level (phase === "intro"). Asymmetric layout
// (big left headline, shape kit on the right) instead of a centered hero, to
// avoid the generic AI landing-page look. onStart hands off to building and
// unlocks audio on the gesture.

interface LevelIntroProps {
  config: LevelConfig;
  onStart: () => void;
}

export function LevelIntro({ config, onStart }: LevelIntroProps) {
  // config.level === 0 is the date-seeded daily puzzle (see getDailyLevel).
  const isDaily = config.level === 0;
  // Practice L1–L2 hide Your kit — same as the building screen until isolation at L3.
  const showKit = isDaily || config.level >= 3;
  const eyebrow = isDaily
    ? `Daily · ${new Date().toLocaleDateString()}`
    : `Level ${config.level}`;
  return (
    <div className="intro">
      <div className="intro__copy">
        <span className="intro__eyebrow">{eyebrow}</span>
        <h1 className="intro__title">
          Hear it.
          <br />
          <em>Recreate it.</em>
        </h1>
        {config.hint ? <p className="intro__hint">{config.hint}</p> : null}
      </div>

      <div className="intro__side">
        {showKit && (
          <>
            <span className="intro__footnote">Hear your kit</span>
            <div className="chip-row">
              {config.sounds.map((id) => {
                const s = SOUNDS[id];
                return (
                  <span className="shape-tag" key={id}>
                    <span className="glyph">
                      <Shape kind={s.shape} color={`var(${s.colorVar})`} />
                    </span>
                    {s.label}
                  </span>
                );
              })}
            </div>
          </>
        )}
        <button className="btn btn--primary btn--lg" onClick={onStart}>
          Start ▸
        </button>
        <span className="intro__footnote">
          {config.steps} steps / {config.bpm} bpm
        </span>
      </div>
    </div>
  );
}
