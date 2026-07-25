// Feedback relay. The form posts straight from the browser to Web3Forms, which
// forwards the message to the inbox tied to the access key — no backend, no
// database, nothing added to api/. That means the key ships in the JS bundle and
// is publicly scrapable by design; if it ever attracts spam, rotate it in the
// Web3Forms dashboard and set the new VITE_WEB3FORMS_KEY in Vercel. Abuse guards
// are therefore all client-side and best-effort: a honeypot field, length caps,
// and a short cooldown.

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

export async function sendFeedback({
  message,
  email,
  botcheck,
}: FeedbackInput): Promise<void> {
  if (!feedbackEnabled()) {
    throw new Error("Feedback isn't set up right now — sorry!");
  }
  // Silent success: don't burn a submission on a bot, and don't tell it why.
  if (botcheck) return;

  const body = message.trim().slice(0, MAX_FEEDBACK);
  if (body.length < MIN_FEEDBACK) {
    throw new Error("Tell me a little more first.");
  }
  const replyto = email.trim().slice(0, MAX_REPLY_EMAIL);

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
        subject: "Beatzle feedback",
        from_name: "Beatzle",
        message: body,
        ...(looksLikeEmail(replyto) ? { replyto } : {}),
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
  noteSent();
}
