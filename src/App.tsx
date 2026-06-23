import { Home } from "./components/Home";
import { Puzzle } from "./components/Puzzle";
import { Sandbox } from "./components/Sandbox";
import { useRoute, formatHash } from "./hooks/useRoute";

// Top-level router. The current screen is derived from the URL hash (see
// useRoute) so the browser back/forward arrows move between screens and each
// screen is refresh-safe. Each screen renders its own Header (so it can show the
// right context) and returns to the menu via onHome. Switching modes remounts
// the screen, which resets its game/sandbox state cleanly.
export default function App() {
  const { route, navigate } = useRoute();
  const home = () => navigate("menu");

  return (
    <div className="app">
      {route.mode === "menu" && <Home onPick={navigate} />}
      {route.mode === "daily" && (
        <Puzzle
          puzzle={{ kind: "daily" }}
          onHome={home}
          onRemix={(code) => {
            window.location.hash = formatHash({ mode: "sandbox", remix: code });
          }}
        />
      )}
      {route.mode === "practice" && (
        <Puzzle puzzle={{ kind: "level", level: 1 }} onHome={home} />
      )}
      {route.mode === "sandbox" && (
        <Sandbox onHome={home} remix={route.remix} />
      )}
    </div>
  );
}
