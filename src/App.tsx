import { useEffect, useState } from "react";
import { Analytics } from "@vercel/analytics/react";
import { Home } from "./components/Home";
import { Puzzle } from "./components/Puzzle";
import { Sandbox } from "./components/Sandbox";
import { SoundHint } from "./components/SoundHint";
import { SoundLab } from "./components/SoundLab";
import { DailyLab } from "./components/DailyLab";
import { PersonalLab } from "./components/PersonalLab";
import { RevealLab } from "./components/RevealLab";
import { Versus } from "./components/Versus";
import { VotePage } from "./components/VotePage";
import { Party } from "./components/Party";
import { Listen } from "./components/Listen";
import { About } from "./components/About";
import { DiagOverlay, diagRequested } from "./components/DiagOverlay";
import { dailyComplete } from "./game/dailyProgress";
import { analyticsPageview, useRoute, formatHash } from "./hooks/useRoute";

// Top-level router. The current screen is derived from the URL hash (see
// useRoute) so the browser back/forward arrows move between screens and each
// screen is refresh-safe. Each screen renders its own Header (so it can show the
// right context) and returns to the menu via onHome. Switching modes remounts
// the screen, which resets its game/sandbox state cleanly.
export default function App() {
  const { route, navigate } = useRoute();
  const home = () => navigate("menu");
  // Web Analytics lives here rather than in main.tsx because reporting a screen
  // needs the route. Passing `route` also turns off the script's own pageview
  // tracking, so this is the only thing counting — no doubled views.
  const page = analyticsPageview(route);

  // Guided "How to play" tutorial launcher. A bumping nonce (not a URL flag) lets
  // the practice Puzzle re-trigger the tour even when we're already on practice,
  // and still fires when navigating in from Home/Daily (App stays mounted).
  const [tutorialRequest, setTutorialRequest] = useState({ nonce: 0, level: 1 });
  const startTutorial = (level = 1) => {
    navigate("practice");
    setTutorialRequest((r) => ({ nonce: r.nonce + 1, level }));
  };

  // The Personal Challenge is earned by finishing today's daily, so #/personal is
  // gated rather than freely linkable. Read during render rather than held in
  // state: the unlock flips while the daily screen is mounted (and lapses at local
  // midnight), and an effect-updated copy would be a frame stale on the way in —
  // long enough to blank the screen between the two puzzles.
  const personalUnlocked = dailyComplete();
  useEffect(() => {
    // Bounce a stale or shared #/personal link back to the puzzle that unlocks it.
    // The render below is gated too, so the locked screen never flashes first.
    if (route.mode === "personal" && !personalUnlocked) navigate("daily");
  }, [route.mode, personalUnlocked]);

  /** Header switch + result CTAs move between the two challenge puzzles. */
  const switchChallenge = (to: "daily" | "personal") => navigate(to);

  return (
    <div className="app">
      {route.mode === "menu" && (
        <Home onPick={navigate} onHowToPlay={startTutorial} />
      )}
      {route.mode === "daily" && (
        <Puzzle
          puzzle={{ kind: "daily" }}
          onHome={home}
          onStartTutorial={startTutorial}
          onRemix={(code) => {
            window.location.hash = formatHash({ mode: "sandbox", remix: code });
          }}
          onSwitchChallenge={switchChallenge}
        />
      )}
      {route.mode === "personal" && personalUnlocked && (
        <Puzzle
          puzzle={{ kind: "personal" }}
          onHome={home}
          onStartTutorial={startTutorial}
          onRemix={(code) => {
            window.location.hash = formatHash({ mode: "sandbox", remix: code });
          }}
          onSwitchChallenge={switchChallenge}
          // Finishing your own beat is the hand-off into playing other people.
          onGoVersus={() => navigate("versus")}
        />
      )}
      {route.mode === "practice" && (
        <Puzzle
          puzzle={{ kind: "level", level: 1 }}
          onHome={home}
          onStartTutorial={startTutorial}
          tutorialNonce={tutorialRequest.nonce}
          tutorialLevel={tutorialRequest.level}
          onGoDaily={() => navigate("daily")}
        />
      )}
      {route.mode === "sandbox" && (
        <Sandbox onHome={home} remix={route.remix} />
      )}
      {route.mode === "soundlab" && import.meta.env.DEV && (
        <SoundLab onHome={home} />
      )}
      {route.mode === "dailylab" && import.meta.env.DEV && (
        <DailyLab onHome={home} />
      )}
      {route.mode === "personallab" && import.meta.env.DEV && (
        <PersonalLab onHome={home} />
      )}
      {route.mode === "revlab" && import.meta.env.DEV && (
        <RevealLab onHome={home} />
      )}
      {route.mode === "versus" && (
        // Keyed by room so entering/leaving a room remounts with clean state
        // (same reset-by-remount philosophy as mode switching).
        <Versus key={route.room ?? "versus-home"} roomId={route.room} onHome={home} />
      )}
      {route.mode === "vote" && (
        <VotePage key={route.room ?? "vote"} roomId={route.room} onHome={home} />
      )}
      {route.mode === "party" && (
        // Keyed by room so entering/leaving a party remounts with clean state.
        <Party key={route.room ?? "party-home"} roomId={route.room} onHome={home} />
      )}
      {route.mode === "listen" && (
        // Keyed by beat id so opening another shared link remounts cleanly.
        <Listen
          key={route.beat ?? "listen"}
          beatId={route.beat}
          onHome={home}
          onTryDaily={() => navigate("daily")}
        />
      )}
      {route.mode === "about" && <About onHome={home} />}
      <SoundHint />
      {/* Opt-in field diagnostic (?diag=1). Read once at module scope, not from
          the router — it must work on every screen and survive hash changes. */}
      {diagRequested() && <DiagOverlay />}
      <Analytics route={page.route} path={page.path} />
    </div>
  );
}
