import { useEffect, useState } from "react";
import type { Mode } from "./types";
import { Home } from "./components/Home";
import { Puzzle } from "./components/Puzzle";
import { Sandbox } from "./components/Sandbox";

// Top-level router. Owns the current mode and renders one screen at a time;
// each screen renders its own Header (so it can show the right context) and
// returns to the menu via onHome. Switching modes remounts the screen, which
// resets its game/sandbox state cleanly.
export default function App() {
  // Open straight into the sandbox if the URL carries a shared remix link,
  // otherwise show the menu. (See useSandbox for how the link is decoded.)
  const [mode, setMode] = useState<Mode>(() =>
    window.location.hash.startsWith("#remix=") ? "sandbox" : "menu"
  );
  const home = () => setMode("menu");

  // Leaving the sandbox clears any remix hash so navigating back to the menu and
  // forward into other modes doesn't re-trigger the sandbox deep-link.
  useEffect(() => {
    if (mode !== "sandbox" && window.location.hash.startsWith("#remix=")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [mode]);

  return (
    <div className="app">
      {mode === "menu" && <Home onPick={setMode} />}
      {mode === "daily" && <Puzzle puzzle={{ kind: "daily" }} onHome={home} />}
      {mode === "practice" && (
        <Puzzle puzzle={{ kind: "level", level: 1 }} onHome={home} />
      )}
      {mode === "sandbox" && <Sandbox onHome={home} />}
    </div>
  );
}
