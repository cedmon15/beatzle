import { useEffect, useRef, useState } from "react";

// Animated integer count-up (0 → target) for the result score reveal. Eases
// out so the number rushes up and settles. Under reduced motion it reports the
// target immediately (and still fires onDone so downstream effects run).

interface CountUpOptions {
  /** ms the climb takes. */
  duration?: number;
  /** ms before the climb starts (lets the card land first). */
  delay?: number;
  /** Fires once when the number reaches the target. */
  onDone?: () => void;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function useCountUp(target: number, opts?: CountUpOptions): number {
  const { duration = 700, delay = 250 } = opts ?? {};
  const onDoneRef = useRef(opts?.onDone);
  onDoneRef.current = opts?.onDone;
  const [value, setValue] = useState(() =>
    prefersReducedMotion() ? target : 0
  );

  useEffect(() => {
    if (prefersReducedMotion()) {
      setValue(target);
      onDoneRef.current?.();
      return;
    }
    setValue(0);
    const start = performance.now() + delay;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(Math.max((now - start) / duration, 0), 1);
      const eased = 1 - Math.pow(1 - t, 3);
      setValue(Math.round(eased * target));
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        onDoneRef.current?.();
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, delay]);

  return value;
}
