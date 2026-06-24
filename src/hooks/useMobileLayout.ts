import { useEffect, useState } from "react";

/** Matches the phone breakpoint in global.css (640px). */
export const MOBILE_LAYOUT_MQ = "(max-width: 640px)";

/** True when the viewport uses the stacked phone layout (grid labels, build row, etc.). */
export function useMobileLayout(): boolean {
  const [mobile, setMobile] = useState(
    () => typeof window !== "undefined" && window.matchMedia(MOBILE_LAYOUT_MQ).matches
  );
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_LAYOUT_MQ);
    const sync = () => setMobile(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return mobile;
}
