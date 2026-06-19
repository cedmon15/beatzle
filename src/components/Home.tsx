import type { Mode } from "../types";
import { SOUNDS, ALL_SOUND_IDS } from "../game/sounds";
import { audioEngine } from "../audio/AudioEngine";
import { Shape } from "./Shape";
import { Header } from "./Header";

// Landing / mode-select screen (mode === "menu", the app's default). Daily Puzzle
// is the hero CTA (Wordle-style daily ritual); Practice and Sandbox are secondary.

interface HomeProps {
  onPick: (mode: Mode) => void;
}

const SECONDARY: { mode: Mode; title: string; blurb: string }[] = [
  {
    mode: "practice",
    title: "Practice",
    blurb: "Gentle level ramp",
  },
  {
    mode: "sandbox",
    title: "Sandbox",
    blurb: "Build & remix beats",
  },
];

/** Month + ordinal day only (e.g. "June 18th") for the daily card eyebrow. */
function formatDailyDate(date = new Date()): string {
  const month = date.toLocaleDateString(undefined, { month: "long" });
  const day = date.getDate();
  const mod = day % 10;
  const suffix =
    mod === 1 && day !== 11
      ? "st"
      : mod === 2 && day !== 12
        ? "nd"
        : mod === 3 && day !== 13
          ? "rd"
          : "th";
  return `${month} ${day}${suffix}`;
}

export function Home({ onPick }: HomeProps) {
  const dailyDate = formatDailyDate();

  // Navigate first, then defer audio cold-start so the menu click feels instant.
  const enter = (mode: Mode) => {
    onPick(mode);
    audioEngine.warmup();
  };

  return (
    <>
      <Header mode="menu" />
      <main className="stage">
        <div className="home-hero">
          <div>
            <span className="intro__eyebrow">Audio puzzle</span>
            <h1 className="intro__title">
              Hear it.
              <br />
              <em>Recreate it.</em>
            </h1>
          </div>
          <div className="home-kit" aria-hidden="true">
            {ALL_SOUND_IDS.map((id) => {
              const s = SOUNDS[id];
              return (
                <span className="home-kit__glyph" key={id}>
                  <Shape kind={s.shape} color={`var(${s.colorVar})`} />
                </span>
              );
            })}
          </div>
        </div>

        <button
          className="home-daily"
          onClick={() => enter("daily")}
          aria-label="Play today's Daily Puzzle"
        >
          <span className="home-daily__eyebrow">{dailyDate}</span>
          <span className="home-daily__title">Daily Puzzle</span>
          <span className="home-daily__blurb">
            Same beat for everyone. Match it and share your score.
          </span>
          <span className="home-daily__cta">Play today&apos;s beat ▸</span>
        </button>

        <div className="home-secondary">
          {SECONDARY.map((c) => (
            <button
              key={c.mode}
              className="home-secondary__card"
              onClick={() => enter(c.mode)}
            >
              <span className="home-secondary__title">{c.title}</span>
              <span className="home-secondary__blurb">{c.blurb}</span>
            </button>
          ))}
        </div>
      </main>
    </>
  );
}
