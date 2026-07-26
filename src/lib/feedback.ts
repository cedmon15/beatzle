// Feedback relay. The form posts straight from the browser to Web3Forms, which
// forwards the message to the inbox tied to the access key — no backend, no
// database, nothing added to api/. That means the key ships in the JS bundle and
// is publicly scrapable by design; if it ever attracts spam, rotate it in the
// Web3Forms dashboard and set the new VITE_WEB3FORMS_KEY in Vercel. Abuse guards
// are therefore all client-side and best-effort: a honeypot field, length caps,
// and a short cooldown.
//
// Beat ratings on the daily/personal result screen ride the same endpoint — one
// Good/Bad tap emails the seed + remix link needed to recreate that puzzle.

import type { Genre, Pattern, SoundId } from "../types";
import { dailyDateKey } from "../game/dailyProgress";
import { encodeRemix, GENRE_LABEL, SHARE_URL } from "../game/share";

const ENDPOINT = "https://api.web3forms.com/submit";

// In dev the panel stays exercisable without a real key (e2e mocks the endpoint
// entirely). A production build with no key reports itself unavailable instead of
// firing doomed requests.
const ACCESS_KEY =
  ((import.meta.env.VITE_WEB3FORMS_KEY as string | undefined) ?? "") ||
  (import.meta.env.DEV ? "dev-placeholder-key" : "");

export const MAX_FEEDBACK = 2000;
export const MAX_REPLY_EMAIL = 120;
/** Shortest message worth sending — filters stray taps. */
export const MIN_FEEDBACK = 4;
/** Show the character counter only once the cap is in sight. */
export const COUNT_VISIBLE_AT = 200;

const COOLDOWN_KEY = "groovle-feedback-sent";
const COOLDOWN_MS = 60_000;
/** One rating per challenge puzzle per calendar day — stops double-taps / reloads. */
const BEAT_RATING_KEY = "groovle-beat-rating";

export function feedbackEnabled(): boolean {
  return ACCESS_KEY.length > 0;
}

/** Ms left on the local send cooldown (0 when clear). */
export function cooldownLeft(): number {
  try {
    const last = Number(localStorage.getItem(COOLDOWN_KEY) ?? 0);
    if (!Number.isFinite(last) || last <= 0) return 0;
    return Math.max(0, COOLDOWN_MS - (Date.now() - last));
  } catch {
    return 0; // private mode / storage disabled — don't block the send
  }
}

function noteSent(): void {
  try {
    localStorage.setItem(COOLDOWN_KEY, String(Date.now()));
  } catch {
    /* storage disabled; the cooldown is a nicety, not a gate */
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Loose shape check — the field is optional, so this only decides Reply-To. */
export function looksLikeEmail(raw: string): boolean {
  return EMAIL_RE.test(raw.trim());
}

export interface FeedbackInput {
  message: string;
  /** Optional — becomes Reply-To when it parses as an address. */
  email: string;
  /** Honeypot: bots tick it, humans never see it. */
  botcheck: boolean;
}

async function postWeb3Forms(fields: {
  subject: string;
  message: string;
  replyto?: string;
}): Promise<void> {
  if (!feedbackEnabled()) {
    throw new Error("Feedback isn't set up right now — sorry!");
  }

  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        access_key: ACCESS_KEY,
        subject: fields.subject,
        from_name: "Beatzle",
        message: fields.message,
        ...(fields.replyto ? { replyto: fields.replyto } : {}),
        botcheck: false,
      }),
    });
  } catch {
    throw new Error("Couldn't reach the feedback service — connection okay?");
  }

  let payload: { success?: boolean; message?: string } = {};
  try {
    payload = (await res.json()) as typeof payload;
  } catch {
    /* non-JSON body; the status check below still catches it */
  }
  if (!res.ok || payload.success !== true) {
    // Their errors ("Access key is invalid") mean nothing to a player — keep the
    // detail in the console and show something human.
    if (import.meta.env.DEV) {
      console.warn("[feedback] send failed", res.status, payload);
    }
    throw new Error("Couldn't send that — try again in a moment.");
  }
}

export async function sendFeedback({
  message,
  email,
  botcheck,
}: FeedbackInput): Promise<void> {
  // Silent success: don't burn a submission on a bot, and don't tell it why.
  if (botcheck) return;

  const body = message.trim().slice(0, MAX_FEEDBACK);
  if (body.length < MIN_FEEDBACK) {
    throw new Error("Tell me a little more first.");
  }
  const replyto = email.trim().slice(0, MAX_REPLY_EMAIL);

  await postWeb3Forms({
    subject: "Beatzle feedback",
    message: body,
    ...(looksLikeEmail(replyto) ? { replyto } : {}),
  });
  noteSent();
}

export type BeatRatingVote = "good" | "bad";
export type BeatRatingPuzzle = "daily" | "personal";

export interface BeatRatingInput {
  vote: BeatRatingVote;
  puzzle: BeatRatingPuzzle;
  /** Numeric seed from getDailyLevel / getPersonalLevel — regenerates the target. */
  seed: number;
  genre: Genre;
  bpm: number;
  steps: number;
  sounds: SoundId[];
  /** The target pattern — encoded into a #remix= link so you can hear it immediately. */
  target: Pattern;
  /** Player's final accuracy, for context only. */
  accuracy: number;
  /**
   * Personal Challenge only: the device token the seed was derived from. Needed
   * with the date to call getPersonalLevel(token, date) on your end.
   */
  deviceToken?: string;
}

function beatRatingStorageKey(puzzle: BeatRatingPuzzle, dateKey: string): string {
  return `${BEAT_RATING_KEY}:${puzzle}:${dateKey}`;
}

/** True once this browser has already rated today's daily/personal puzzle. */
export function hasRatedBeat(puzzle: BeatRatingPuzzle, date = new Date()): boolean {
  try {
    return localStorage.getItem(beatRatingStorageKey(puzzle, dailyDateKey(date))) != null;
  } catch {
    return false;
  }
}

function noteBeatRated(puzzle: BeatRatingPuzzle, vote: BeatRatingVote): void {
  try {
    localStorage.setItem(
      beatRatingStorageKey(puzzle, dailyDateKey()),
      vote
    );
  } catch {
    /* storage disabled — they can rate again next open; rare */
  }
}

/** Build the plain-text body: seed + recreate notes + a clickable remix link. */
export function formatBeatRatingMessage(input: BeatRatingInput): string {
  const now = new Date();
  const dateKey = dailyDateKey(now);
  // dateKey is unpadded YYYY-M-D and not Date-parseable — ship Y/M/D separately.
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const remix = encodeRemix({
    genre: input.genre,
    steps: input.steps,
    bpm: input.bpm,
    pattern: input.target,
  });
  const remixUrl = `${SHARE_URL}#remix=${remix}`;
  const lines = [
    `Rating: ${input.vote}`,
    `Puzzle: ${input.puzzle}`,
    `Date: ${dateKey} (local Y=${y} M=${m} D=${d})`,
    `Seed: ${input.seed}`,
    `Genre: ${input.genre} (${GENRE_LABEL[input.genre]})`,
    `BPM: ${input.bpm}`,
    `Steps: ${input.steps}`,
    `Kit: ${input.sounds.join(", ")}`,
    `Player score: ${input.accuracy}% match`,
    "",
    "Hear the target beat (open in Sandbox):",
    remixUrl,
    "",
  ];
  if (input.puzzle === "daily") {
    lines.push(
      "Recreate:",
      `- const date = new Date(${y}, ${m - 1}, ${d})`,
      `- getDailyLevel(date) → seed ${input.seed}`,
      `- generateDailyPattern(seed, genre, steps, sounds)`
    );
  } else {
    lines.push(
      "Recreate:",
      `- deviceToken: ${input.deviceToken ?? "(missing)"}`,
      `- const date = new Date(${y}, ${m - 1}, ${d})`,
      `- getPersonalLevel(deviceToken, date) → seed ${input.seed}`,
      `- generateDailyPattern(seed, genre, steps, sounds)`
    );
  }
  return lines.join("\n");
}

/**
 * Result-screen Good/Bad vote. Same Web3Forms inbox as #/about feedback; once per
 * puzzle per day so a reload can't spam the same beat.
 */
export async function sendBeatRating(input: BeatRatingInput): Promise<void> {
  if (hasRatedBeat(input.puzzle)) return;

  const message = formatBeatRatingMessage(input);
  await postWeb3Forms({
    subject: `Beatzle beat: ${input.vote} (${input.puzzle})`,
    message,
  });
  noteBeatRated(input.puzzle, input.vote);
  // Share the about-form cooldown so a rating + typed feedback can't double-fire.
  noteSent();
}
