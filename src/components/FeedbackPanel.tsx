import { useEffect, useRef, useState } from "react";
import {
  COUNT_VISIBLE_AT,
  MAX_FEEDBACK,
  MAX_REPLY_EMAIL,
  MIN_FEEDBACK,
  cooldownLeft,
  feedbackEnabled,
  sendFeedback,
} from "../lib/feedback";

// Feedback CTA that sits above the FAQs copy on #/about. Collapsed it's a single
// button; opening reveals the app's only <form>. Sending goes straight to
// Web3Forms from the browser — see src/lib/feedback.ts for the trade-offs.

export function FeedbackPanel() {
  const enabled = feedbackEnabled();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const messageRef = useRef<HTMLTextAreaElement>(null);

  // Focus the message on open, but never yank the page around on a phone.
  useEffect(() => {
    if (open) messageRef.current?.focus({ preventScroll: true });
  }, [open]);

  const trimmed = message.trim();
  const left = MAX_FEEDBACK - message.length;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (trimmed.length < MIN_FEEDBACK) {
      setError("Tell me a little more first.");
      return;
    }
    if (cooldownLeft() > 0) {
      setError("Just sent one — give it a minute, then send another.");
      return;
    }
    setBusy(true);
    try {
      // The honeypot lives in the DOM only; read it straight off the form.
      const form = e.currentTarget as HTMLFormElement;
      const bot = form.elements.namedItem("botcheck");
      const botcheck = bot instanceof HTMLInputElement && bot.checked;
      await sendFeedback({ message, email, botcheck });
      setSent(true);
      setOpen(false);
      setMessage("");
      setEmail("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Couldn't send that — try again."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="feedback" aria-labelledby="feedback-heading">
      <div className="feedback__head">
        <h2 className="about__heading" id="feedback-heading">
          Got feedback?
        </h2>
        <p className="feedback__blurb">
          Found a bug, have an idea, or want to report a beat that was hot garbage? 
        </p>
      </div>

      {sent ? (
        <p className="feedback__status" role="status">
          ✓ Thank you!
        </p>
      ) : !open ? (
        <>
          <button
            type="button"
            className="btn btn--primary feedback__open"
            onClick={() => setOpen(true)}
            disabled={!enabled}
          >
            Send feedback ▸
          </button>
          {!enabled && (
            <p className="versus-form__hint" role="status">
              Feedback is temporarily unavailable — try again later.
            </p>
          )}
        </>
      ) : (
        <form className="feedback__form" onSubmit={submit} noValidate>
          <div className="feedback__field">
            <label className="label" htmlFor="feedback-message">
              Your feedback
            </label>
            <textarea
              id="feedback-message"
              ref={messageRef}
              className="versus-input feedback__message"
              rows={5}
              maxLength={MAX_FEEDBACK}
              placeholder="What's on your mind?"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            {left <= COUNT_VISIBLE_AT && (
              <span className="feedback__count">{left} characters left</span>
            )}
          </div>

          <div className="feedback__field">
            <label className="label" htmlFor="feedback-email">
              Your email <span className="feedback__optional">(optional)</span>
            </label>
            <input
              id="feedback-email"
              className="versus-input feedback__email"
              type="email"
              autoComplete="email"
              maxLength={MAX_REPLY_EMAIL}
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <span className="feedback__hint">
              Only if you want a reply — nothing else is collected.
            </span>
          </div>

          {/* Honeypot: offscreen rather than display:none, which some bots skip. */}
          <input
            type="checkbox"
            name="botcheck"
            className="feedback__botcheck"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
          />

          <div className="feedback__actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={busy || trimmed.length < MIN_FEEDBACK}
            >
              {busy ? "Sending…" : "Send ▸"}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                setOpen(false);
                setError("");
              }}
            >
              Cancel
            </button>
          </div>

          {error && (
            <p className="versus-form__hint feedback__error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
