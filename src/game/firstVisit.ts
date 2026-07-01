// First-run flag in localStorage. The "turn your sound on" hint (SoundHint) only
// shows to brand-new visitors; once a player has ever submitted a beat (daily or
// practice) we set this and the hint never returns. Storage style mirrors
// practiceProgress.ts — no-ops on private-mode / quota failures.

const STORAGE_KEY = "groovle:has-submitted";
const HINT_DISMISSED_KEY = "groovle:sound-hint-dismissed";
const HINT_SILENCED_KEY = "groovle:sound-hint-off";

/** True once the player has submitted at least one beat. */
export function hasSubmittedBefore(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Whether the sound hint was dismissed this session. Uses sessionStorage (not
 * localStorage) so the dismissal lasts the current visit only — a never-submitted
 * player who comes back later sees the nudge again.
 */
export function soundHintDismissed(): boolean {
  try {
    return sessionStorage.getItem(HINT_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Record that the player closed the sound hint for this session. */
export function dismissSoundHint(): void {
  try {
    sessionStorage.setItem(HINT_DISMISSED_KEY, "1");
  } catch {
    // Hint may reappear later this session — harmless.
  }
}

/**
 * Whether the player chose "Don't show again". Permanent (localStorage): unlike
 * the session dismiss, this suppresses the hint for good — first-run and the
 * rapid-tap re-trigger alike.
 */
export function soundHintSilenced(): boolean {
  try {
    return localStorage.getItem(HINT_SILENCED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Permanently silence the sound hint ("Don't show again"). */
export function silenceSoundHint(): void {
  try {
    localStorage.setItem(HINT_SILENCED_KEY, "1");
  } catch {
    // Hint may reappear next session — harmless.
  }
}

/** Record that the player has submitted a beat (idempotent). */
export function markSubmitted(): void {
  try {
    localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    // First-run hint may show again next session — harmless.
  }
}

/** Fired on every transport tap (play/stop) so the sound hint can react. */
export const SOUND_HINT_EVENT = "groovle:sound-hint";

/** Fired when the player taps outside the hint (e.g. tour scrim) to dismiss it. */
export const SOUND_HINT_CLICK_OUT_EVENT = "groovle:sound-hint-click-out";

/**
 * Signal a transport interaction — tapping play-the-beat, play-yours, or pause.
 * Always fires; SoundHint owns all gating (iOS, submitted, dismissed, timing). It
 * fires even for players who've submitted so a confused flurry of taps can still
 * re-nudge them.
 */
export function noteTransport(): void {
  try {
    window.dispatchEvent(new CustomEvent(SOUND_HINT_EVENT));
  } catch {
    // No window (SSR / tests) — nothing to surface.
  }
}

/** Dismiss the iOS ringer hint when the player taps the dimmed tour scrim. */
export function noteSoundHintClickOut(): void {
  try {
    window.dispatchEvent(new CustomEvent(SOUND_HINT_CLICK_OUT_EVENT));
  } catch {
    // No window (SSR / tests) — nothing to surface.
  }
}
