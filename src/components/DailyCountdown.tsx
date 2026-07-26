import { useEffect, useRef, useState } from "react";

// "Next beat in HH:MM:SS" for the daily card. Kept as its own component so the
// per-second tick re-renders only this span — Home must not re-render every
// second or StreakBadge's orbit simulation would restart along with it.

/**
 * Milliseconds until the next daily puzzle. The daily rolls over at *local*
 * midnight because dailySeed/dailyDateKey both read getFullYear/getMonth/getDate
 * off a local Date — never use UTC here or the countdown will disagree with the
 * puzzle it is counting down to.
 */
export function msUntilNextDaily(now = new Date()): number {
  const midnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1
  );
  return midnight.getTime() - now.getTime();
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

interface DailyCountdownProps {
  /** Fired when the clock crosses midnight so the date + streak can re-read. */
  onRollover?: () => void;
}

export function DailyCountdown({ onRollover }: DailyCountdownProps) {
  const [remaining, setRemaining] = useState(msUntilNextDaily);
  // Previous tick lives in a ref, not in the setState updater: updaters must be
  // pure (Strict Mode invokes them twice) and this comparison fires a callback.
  const lastRef = useRef(remaining);

  useEffect(() => {
    const id = setInterval(() => {
      const next = msUntilNextDaily();
      // msUntilNextDaily re-derives from the new day the instant we cross
      // midnight, so the jump back up to ~24h is the rollover signal.
      const rolled = next > lastRef.current;
      lastRef.current = next;
      setRemaining(next);
      if (rolled) onRollover?.();
    }, 1000);
    return () => clearInterval(id);
  }, [onRollover]);

  return (
    <span className="home-daily__next">
      <span className="home-daily__next-label">Next beat in</span>
      <b>{formatRemaining(remaining)}</b>
    </span>
  );
}
