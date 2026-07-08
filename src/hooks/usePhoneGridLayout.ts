import { useCallback, useEffect, useState } from "react";

/** Phone build-grid layout preference — scroll (default) or legacy 8+8 stack. */
export type PhoneGridLayout = "scroll" | "stacked";

const STORAGE_KEY = "groovle-phone-grid-layout";

function readStored(): PhoneGridLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "stacked" || raw === "scroll") return raw;
  } catch {
    /* private browsing */
  }
  return "scroll";
}

function writeStored(mode: PhoneGridLayout) {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    /* quota / private browsing */
  }
}

/** Persists the player's phone grid layout choice across sessions. */
export function usePhoneGridLayout() {
  const [mode, setModeState] = useState<PhoneGridLayout>(readStored);

  const setMode = useCallback((next: PhoneGridLayout) => {
    setModeState(next);
    writeStored(next);
  }, []);

  const toggle = useCallback(() => {
    setMode(mode === "scroll" ? "stacked" : "scroll");
  }, [mode, setMode]);

  // Cross-tab sync when another tab changes the preference.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY || e.newValue == null) return;
      if (e.newValue === "scroll" || e.newValue === "stacked") {
        setModeState(e.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return { mode, setMode, toggle };
}
