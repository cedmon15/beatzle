import type { Mode } from "../types";
import { SOUNDS } from "../game/sounds";
// The decorative hero kit shows only the single-player 16 (the versus-expansion
// voices are versus-only and would also overflow this fixed glyph row).
import { SINGLE_PLAYER_SOUND_IDS } from "../game/soundIds";
import { audioEngine } from "../audio/AudioEngine";
import { Shape } from "./Shape";
import { Header } from "./Header";
import { BUY_ME_A_COFFEE_URL } from "./SupportTipButton";

// Landing / mode-select screen (mode === "menu", the app's default). Daily Puzzle
// is the hero CTA (Wordle-style daily ritual); How to play is the secondary card.

interface HomeProps {
  onPick: (mode: Mode) => void;
  /** Launch the guided tutorial (routes into Practice level 1). */
  onHowToPlay?: () => void;
}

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

export function Home({ onPick, onHowToPlay }: HomeProps) {
  const dailyDate = formatDailyDate();

  // Navigate first, then defer audio cold-start so the menu click feels instant.
  const enter = (mode: Mode) => {
    onPick(mode);
    audioEngine.warmup();
  };

  // First-timer entry point: same deferred-audio pattern as enter().
  const startTutorial = () => {
    onHowToPlay?.();
    audioEngine.warmup();
  };

  return (
    <>
      <Header mode="menu" />
      <main className="stage stage--home">
        <div className="home-hero">
          <div className="intro__copy">
            <span className="intro__eyebrow">Audio puzzle</span>
            <h1 className="intro__title">
              Hear it.
              <br />
              <em>Recreate it.</em>
            </h1>
            {/* Invisible spacer — bottom-aligned hero pins to copy height; omitting the
                tagline shrinks this block and pulls the eyebrow/title down. */}
            <p className="intro__hint home-hero__hint-spacer" aria-hidden="true" />
          </div>
          <div className="home-kit" aria-hidden="true">
            {SINGLE_PLAYER_SOUND_IDS.map((id) => {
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
          {/* {" "} between each span: harmless in a flex column (whitespace-only
              text nodes aren't rendered, so no gap changes) but it gives DOM text
              extractors — e.g. Google's snippet builder — a real space so the
              lines don't run together ("score.Play…") when concatenated. */}
          <span className="home-daily__eyebrow">{dailyDate}</span>{" "}
          <span className="home-daily__title">Daily Puzzle</span>{" "}
          <span className="home-daily__blurb">
            Same beat for everyone. Match it and share your score.
          </span>{" "}
          <span className="home-daily__cta">Play today&apos;s beat ▸</span>
        </button>

        <div className="home-secondary">
          {/* Order: Daily hero above, then How to play, Beat Party, Beat Battle,
              Feedback/About. Dev-only labs stay last. */}
          {onHowToPlay && (
            <button className="home-secondary__card" onClick={startTutorial}>
              <span className="home-secondary__title">How to play</span>{" "}
              <span className="home-secondary__blurb">
                New here? Start the tutorial
              </span>
            </button>
          )}
          <button
            className="home-secondary__card"
            onClick={() => enter("party")}
          >
            <span className="home-secondary__title">Beat Party</span>
            <span className="home-secondary__blurb">
              3–9 friends build beats — the crowd crowns a champion
            </span>
          </button>
          <button
            className="home-secondary__card"
            onClick={() => enter("versus")}
          >
            <span className="home-secondary__title">Beat Battle</span>
            <span className="home-secondary__blurb">
              1v1 a friend — or queue up against a stranger
            </span>
          </button>
          <button
            className="home-secondary__card"
            onClick={() => enter("about")}
          >
            <span className="home-secondary__title">Feedback/About</span>
            <span className="home-secondary__blurb">
              Send feedback or read up on Beatzle
            </span>
          </button>
          {/* Phone-only: same secondary-card chrome in the stack. Desktop uses
              the header tip button instead (.header-support). */}
          <a
            className="home-secondary__card home-support-card"
            href={BUY_ME_A_COFFEE_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="home-secondary__title">Keep Beatzle Ad Free!</span>
            <span className="home-secondary__blurb">
              I wish it didn&apos;t cost anything to keep Beatzle running, but it
              does!
            </span>
          </a>
        </div>

        {import.meta.env.DEV && (
          <div className="home-secondary">
            <button
              className="home-secondary__card"
              onClick={() => enter("soundlab")}
            >
              <span className="home-secondary__title">Sound lab</span>{" "}
              <span className="home-secondary__blurb">
                Dev — audition every multiplayer voice
              </span>
            </button>
            <button
              className="home-secondary__card"
              onClick={() => enter("dailylab")}
            >
              <span className="home-secondary__title">Daily lab</span>{" "}
              <span className="home-secondary__blurb">
                Dev — sample 50 upcoming daily beats
              </span>
            </button>
            <button
              className="home-secondary__card"
              onClick={() => enter("revlab")}
            >
              <span className="home-secondary__title">Reveal lab</span>{" "}
              <span className="home-secondary__blurb">
                Dev — compose the win-reveal bed &amp; stings
              </span>
            </button>
          </div>
        )}
      </main>
    </>
  );
}
