import { useEffect, useRef, useState } from "react";
import {
  dismissSoundHint,
  hasSubmittedBefore,
  silenceSoundHint,
  soundHintDismissed,
  soundHintSilenced,
  SOUND_HINT_CLICK_OUT_EVENT,
  SOUND_HINT_EVENT,
} from "../game/firstVisit";
import { BellIcon } from "./BellIcon";

// First-run nudge: iOS mutes Web Audio whenever the Ring/Silent switch is off,
// and there's no web API to detect that (it mutes after the audio graph renders).
// So we surface this floating hint the first time a never-submitted player taps a
// transport control — on any screen, Daily included (which skips the level intro).
// It stays until dismissed; the dismissal is session-scoped, so a returning
// visitor sees it again. Submitting a beat retires the first-run nudge — but the
// rapid-tap re-trigger below still applies to everyone, submitted included: if a
// player jabs play/your-beat/pause RAPID_TAPS times within RAPID_WINDOW_MS, we
// (re-)show it — that confused "should I be hearing something?" flurry usually
// means they still can't hear. Mounted once in App.

// A confused spam burst: this many transport taps within the short window
// re-triggers the hint after it was dismissed. Kept tight so casual play/pause
// while exploring doesn't re-open it — only frantic jabbing does.
const RAPID_TAPS = 4;
const RAPID_WINDOW_MS = 1500;

/** iPhone/iPad — including iPadOS, which reports a Mac platform with touch. */
function isiOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform))
  );
}

export function SoundHint() {
  const [visible, setVisible] = useState(false);
  const tapTimes = useRef<number[]>([]);

  useEffect(() => {
    if (!isiOS()) return;
    const onTransport = () => {
      if (soundHintSilenced()) return; // "Don't show again" — permanent off.
      if (!hasSubmittedBefore() && !soundHintDismissed()) {
        // First nudge this session — show and keep it up until dismissed.
        // Skipped once they've submitted (they've heard it work).
        setVisible(true);
        return;
      }
      // Submitted or already dismissed: still re-nudge on a rapid burst of taps
      // within the window — a frantic flurry means they probably can't hear.
      const now = Date.now();
      const recent = tapTimes.current.filter((t) => now - t < RAPID_WINDOW_MS);
      recent.push(now);
      tapTimes.current = recent;
      if (recent.length >= RAPID_TAPS) {
        tapTimes.current = [];
        setVisible(true);
      }
    };
    window.addEventListener(SOUND_HINT_EVENT, onTransport);
    return () => window.removeEventListener(SOUND_HINT_EVENT, onTransport);
  }, []);

  // Tour scrim taps dispatch SOUND_HINT_CLICK_OUT_EVENT so players can dismiss
  // while a practice spotlight is active (see HowToPlayTour capture listener).
  useEffect(() => {
    if (!visible) return;
    const onClickOut = () => {
      dismissSoundHint();
      tapTimes.current = [];
      setVisible(false);
    };
    window.addEventListener(SOUND_HINT_CLICK_OUT_EVENT, onClickOut);
    return () => window.removeEventListener(SOUND_HINT_CLICK_OUT_EVENT, onClickOut);
  }, [visible]);

  if (!visible) return null;
  const dismiss = () => {
    dismissSoundHint();
    tapTimes.current = [];
    setVisible(false);
  };
  const silence = () => {
    silenceSoundHint();
    tapTimes.current = [];
    setVisible(false);
  };
  return (
    <div className="sound-hint" role="status">
      <BellIcon className="sound-hint__bell" />
      <div className="sound-hint__body">
        <span>No sound? Turn the ringer on to listen to the beat!</span>
        <button type="button" className="sound-hint__never" onClick={silence}>
          Don&apos;t show again
        </button>
      </div>
      <button
        type="button"
        className="sound-hint__close"
        onClick={dismiss}
        aria-label="Dismiss"
      >
        ×
      </button>
    </div>
  );
}
