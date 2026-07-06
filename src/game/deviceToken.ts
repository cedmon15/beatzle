// Anonymous device identity for versus mode. There are no accounts: a random
// token minted on first use is this browser's identity for room seats, queue
// entries, and vote dedup. Same try/catch localStorage style as
// practiceProgress.ts; if storage is unavailable (private mode, quota) the
// token lives in memory for the session so multiplayer still works — you just
// can't reclaim a seat after a refresh.

const TOKEN_KEY = "groovle-device-token";
const NAME_KEY = "groovle-player-name";

export const MAX_PLAYER_NAME = 16;

let memoryToken: string | null = null;

function mintToken(): string {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return crypto.randomUUID();
    }
  } catch {
    // fall through to the manual fallback
  }
  // Identity only — never a generation path, so Math.random is fine here.
  return Array.from({ length: 4 }, () =>
    Math.random().toString(36).slice(2, 10)
  ).join("-");
}

/** This browser's stable anonymous token (minted and persisted on first call). */
export function getDeviceToken(): string {
  if (memoryToken) return memoryToken;
  try {
    const existing = localStorage.getItem(TOKEN_KEY);
    if (existing) {
      memoryToken = existing;
      return existing;
    }
    const token = mintToken();
    localStorage.setItem(TOKEN_KEY, token);
    memoryToken = token;
    return token;
  } catch {
    memoryToken = mintToken();
    return memoryToken;
  }
}

/** The display name the player last used, or "" if none saved. */
export function loadPlayerName(): string {
  try {
    return (localStorage.getItem(NAME_KEY) ?? "").slice(0, MAX_PLAYER_NAME);
  } catch {
    return "";
  }
}

export function savePlayerName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name.trim().slice(0, MAX_PLAYER_NAME));
  } catch {
    // Name simply won't stick for this session.
  }
}
