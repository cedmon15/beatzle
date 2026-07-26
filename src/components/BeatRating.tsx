import { useState } from "react";
import type { Genre, Pattern, SoundId } from "../types";
import { getDeviceToken } from "../game/deviceToken";
import {
  feedbackEnabled,
  hasRatedBeat,
  sendBeatRating,
  type BeatRatingPuzzle,
  type BeatRatingVote,
} from "../lib/feedback";

// Daily / Personal Challenge result: one tap tells you whether today's beat was
// good or bad, and emails the seed + #remix= link needed to recreate it. Uses the
// same Web3Forms inbox as FeedbackPanel on #/about. Desktop parks it in the result
// header (top-right); phone keeps it inline under the match stats.

interface BeatRatingProps {
  puzzle: BeatRatingPuzzle;
  seed: number;
  genre: Genre;
  bpm: number;
  steps: number;
  sounds: SoundId[];
  target: Pattern;
  accuracy: number;
  /** `top` = dark result header (desktop); `inline` = under stats (phone). */
  placement?: "top" | "inline";
}

export function BeatRating({
  puzzle,
  seed,
  genre,
  bpm,
  steps,
  sounds,
  target,
  accuracy,
  placement = "inline",
}: BeatRatingProps) {
  const enabled = feedbackEnabled();
  const [voted, setVoted] = useState<BeatRatingVote | "done" | null>(() =>
    hasRatedBeat(puzzle) ? "done" : null
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!enabled) return null;

  async function rate(vote: BeatRatingVote) {
    if (busy || voted) return;
    setError("");
    setBusy(true);
    try {
      await sendBeatRating({
        vote,
        puzzle,
        seed,
        genre,
        bpm,
        steps,
        sounds,
        target,
        accuracy,
        // Personal seed is token×date — without the token you can't regenerate it.
        ...(puzzle === "personal" ? { deviceToken: getDeviceToken() } : {}),
      });
      setVoted(vote);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Couldn't send that — try again."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`beat-rating beat-rating--${placement}`}
      role="group"
      aria-label="How was this beat"
    >
      {voted ? (
        <p className="beat-rating__status" role="status">
          Thanks!
        </p>
      ) : (
        <>
          <span className="beat-rating__prompt">How was this beat?</span>
          <div className="beat-rating__actions">
            {/* Real .btn chrome so hover/press match the rest of the result card. */}
            <button
              type="button"
              className="btn btn--sm beat-rating__btn beat-rating__btn--good"
              disabled={busy}
              onClick={() => void rate("good")}
            >
              Good
            </button>
            <button
              type="button"
              className="btn btn--sm beat-rating__btn beat-rating__btn--bad"
              disabled={busy}
              onClick={() => void rate("bad")}
            >
              Bad
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="beat-rating__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
