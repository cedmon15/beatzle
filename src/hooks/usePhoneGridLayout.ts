import { useCallback, useEffect, useState } from "react";

/** Phone / wide-grid layout preference — scroll (one row) or stacked bars. */
export type PhoneGridLayout = "scroll" | "stacked";

const DEFAULT_STORAGE_KEY = "groovle-phone-grid-layout";

export interface PhoneGridLayoutOptions {
  /** Persist separately from single-player (e.g. versus 32-step default). */
  storageKey?: string;
  /** Used when nothing is stored yet. */
  defaultMode?: PhoneGridLayout;
}

function readStored(
  storageKey: string,
  defaultMode: PhoneGridLayout
): PhoneGridLayout {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw === "stacked" || raw === "scroll") return raw;
  } catch {
    /* private browsing */
  }
  return defaultMode;
}

function writeStored(storageKey: string, mode: PhoneGridLayout) {
  try {
    localStorage.setItem(storageKey, mode);
  } catch {
    /* quota / private browsing */
  }
}

/** Persists the player's grid layout choice across sessions. */
export function usePhoneGridLayout(options?: PhoneGridLayoutOptions) {
  const storageKey = options?.storageKey ?? DEFAULT_STORAGE_KEY;
  const defaultMode = options?.defaultMode ?? "scroll";

  const [mode, setModeState] = useState<PhoneGridLayout>(() =>
    readStored(storageKey, defaultMode)
  );

  const setMode = useCallback(
    (next: PhoneGridLayout) => {
      setModeState(next);
      writeStored(storageKey, next);
    },
    [storageKey]
  );

  const toggle = useCallback(() => {
    setMode(mode === "scroll" ? "stacked" : "scroll");
  }, [mode, setMode]);

  // Cross-tab sync when another tab changes the preference.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== storageKey || e.newValue == null) return;
      if (e.newValue === "scroll" || e.newValue === "stacked") {
        setModeState(e.newValue);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [storageKey]);

  return { mode, setMode, toggle };
}
