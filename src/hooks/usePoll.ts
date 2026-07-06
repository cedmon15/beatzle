import { useEffect, useRef, useState } from "react";

// Generic interval poller for the versus backend. setTimeout chain (not
// setInterval) so a slow request never overlaps the next tick; failures back
// off exponentially (to 8s) and flip `unreachable` so screens can show a
// "reconnecting" state; hidden tabs slow to 5s to save function invocations.

const MAX_BACKOFF_MS = 8_000;
const HIDDEN_MS = 5_000;

export function usePoll(
  fn: (() => Promise<void>) | null,
  intervalMs: number
): { unreachable: boolean } {
  const [unreachable, setUnreachable] = useState(false);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const enabled = fn !== null && intervalMs > 0;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: number | undefined;
    let failures = 0;

    const tick = async () => {
      if (cancelled) return;
      const call = fnRef.current;
      if (call) {
        try {
          await call();
          if (cancelled) return;
          failures = 0;
          setUnreachable(false);
        } catch {
          if (cancelled) return;
          failures++;
          setUnreachable(failures >= 2);
        }
      }
      if (cancelled) return;
      const backoff = Math.min(MAX_BACKOFF_MS, intervalMs * 2 ** failures);
      const delay = document.hidden
        ? Math.max(backoff, HIDDEN_MS)
        : failures > 0
          ? backoff
          : intervalMs;
      timer = window.setTimeout(() => void tick(), delay);
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [enabled, intervalMs]);

  return { unreachable: enabled ? unreachable : false };
}
