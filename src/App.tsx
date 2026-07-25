import { useState } from "react";
import { Home } from "./components/Home";
import { Puzzle } from "./components/Puzzle";
import { Sandbox } from "./components/Sandbox";
import { SoundHint } from "./components/SoundHint";
import { SoundLab } from "./components/SoundLab";
import { DailyLab } from "./components/DailyLab";
import { RevealLab } from "./components/RevealLab";
import { Versus } from "./components/Versus";
import { VotePage } from "./components/VotePage";
import { Party } from "./components/Party";
import { About } from "./components/About";
import { useRoute, formatHash } from "./hooks/useRoute";

// Top-level router. The current screen is derived from the URL hash (see
// useRoute) so the browser back/forward arrows move between screens and each
// screen is refresh-safe. Each screen renders its own Header (so it can show the
// right context) and returns to the menu via onHome. Switching modes remounts
// the screen, which resets its game/sandbox state cleanly.
export default function App() {
  const { route, navigate } = useRoute();
  const home = () => navigate("menu");

  // Guided "How to play" tutorial launcher. A bumping nonce (not a URL flag) lets
  // the practice Puzzle re-trigger the tour even when we're already on practice,
  // and still fires when navigating in from Home/Daily (App stays mounted).
  const [tutorialRequest, setTutorialRequest] = useState({ nonce: 0, level: 1 });
  const startTutorial = (level = 1) => {
    navigate("practice");
    setTutorialRequest((r) => ({ nonce: r.nonce + 1, level }));
  };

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
      {route.mode === "about" && <About onHome={home} />}
      <SoundHint />
    </div>
  );
}
