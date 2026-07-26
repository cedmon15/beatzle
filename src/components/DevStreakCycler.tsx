import { useEffect, useRef, useState } from "react";

// Dev-only control for previewing the home streak badge at every value without
// having to fake localStorage and reload. Rendered behind import.meta.env.DEV in
// Home.tsx, so it drops out of production builds entirely.
//
// Stepping the value remounts StreakBadge's pieces (its useMemo keys on the
// shape count), so each step re-rolls the orbit arrangement — which is the point:
// it's how you eyeball the ramp from 1 lonely shape to the 15-shape cap.

/** Stepper ceiling. Real streaks are uncapped, so this is just a sane preview limit. */
export const DEV_STREAK_MAX = 9999;

/** Auto-sweep range — past MAX_ORBIT_STREAK (15) so the animation cap is visible. */
const DEV_CYCLE_MAX = 20;

/** Jumps for checking big-number layout without clicking ▶ three hundred times. */
const PRESETS = [0, 15, 20, 100, 365];

/** Dwell per value when auto-cycling: long enough to watch a shape complete an arc. */
const STEP_MS = 2500;

interface DevStreakCyclerProps {
  /** Override value, or null to show the real stored streak. */
  value: number | null;
  onChange: (value: number | null) => void;
}

export function DevStreakCycler({ value, onChange }: DevStreakCyclerProps) {
  const [auto, setAuto] = useState(false);

  // Ref-stable so the interval isn't torn down and restarted on every parent
  // render (the countdown re-renders Home's subtree once a second).
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => {
      const cur = valueRef.current ?? 0;
      onChangeRef.current(cur >= DEV_CYCLE_MAX ? 0 : cur + 1);
    }, STEP_MS);
    return () => clearInterval(id);
  }, [auto]);

  const step = (delta: number) => {
    setAuto(false);
    const cur = valueRef.current ?? 0;
    onChange(Math.min(DEV_STREAK_MAX, Math.max(0, cur + delta)));
  };

  return (
    <div className="dev-streak">
      <span className="dev-streak__tag">Dev</span>
      <span className="dev-streak__label">
        Streak {value === null ? "— real" : value}
      </span>
      <button
        type="button"
        className="dev-streak__btn"
        onClick={() => step(-1)}
        aria-label="Preview previous streak value"
      >
        ◀
      </button>
      <button
        type="button"
        className="dev-streak__btn"
        onClick={() => step(1)}
        aria-label="Preview next streak value"
      >
        ▶
      </button>
      <button
        type="button"
        className={`dev-streak__btn${auto ? " dev-streak__btn--on" : ""}`}
        onClick={() => {
          // Starting from the real streak would strand the cycle at an
          // arbitrary number; always begin the sweep at 0.
          if (!auto && value === null) onChange(0);
          setAuto((a) => !a);
        }}
      >
        {auto ? "❚❚ Stop" : `▶ Cycle 0–${DEV_CYCLE_MAX}`}
      </button>
      {PRESETS.map((n) => (
        <button
          key={n}
          type="button"
          className="dev-streak__btn"
          onClick={() => {
            setAuto(false);
            onChange(n);
          }}
        >
          {n}
        </button>
      ))}
      <button
        type="button"
        className="dev-streak__btn"
        onClick={() => {
          setAuto(false);
          onChange(null);
        }}
      >
        Reset
      </button>
    </div>
  );
}
