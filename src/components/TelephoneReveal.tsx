import type { Pattern, SoundId } from "../types";
import {
  TELEPHONE_REVEAL_ORIGIN,
  type RedactedPartyRoom,
} from "../game/partyTypes";
import type { PartyPlaying } from "../hooks/useParty";
import { BeatGrid } from "./BeatPanel";
import { formatCountdown, seatColorFor } from "./partyShared";

// The payoff. The group is walked through the chain one beat at a time — the
// generated original first, then every recreation in play order — so the drift
// lands as a sequence rather than a table nobody reads.
//
// The host drives it with Next so everyone is looking at the same beat while
// somebody says "wait, that's what you heard?". The server's per-step deadline
// is only a backstop for a host who wanders off (see TELEPHONE_REVEAL_SECONDS).

interface TelephoneRevealProps {
  room: RedactedPartyRoom;
  you: number | null;
  isHost: boolean;
  playing: PartyPlaying;
  playhead: number;
  countdown: number | null;
  busy: boolean;
  originBeat: Pattern | null;
  linkBeat: (index: number) => { pattern: Pattern; kit: SoundId[] } | null;
  onPlayOrigin: () => void;
  onPlayLink: (index: number) => void;
  onStop: () => void;
  onNext: () => void;
}

export function TelephoneReveal({
  room,
  you,
  isHost,
  playing,
  playhead,
  countdown,
  busy,
  originBeat,
  linkBeat,
  onPlayOrigin,
  onPlayLink,
  onStop,
  onNext,
}: TelephoneRevealProps) {
  const t = room.telephone;
  const links = t?.links ?? [];
  const index = t?.revealIndex ?? TELEPHONE_REVEAL_ORIGIN;
  const isOrigin = index === TELEPHONE_REVEAL_ORIGIN;
  const n = room.players.length;

  const link = isOrigin ? undefined : links[index];
  const player = link ? room.players[link.seat] : undefined;
  const beat = isOrigin
    ? originBeat && t?.origin
      ? { pattern: originBeat, kit: t.origin.kit }
      : null
    : linkBeat(index);

  const audible = isOrigin ? playing === "origin" : playing === link?.seat;
  const step = isOrigin ? 0 : index + 1;
  const total = links.length + 1;

  // Who this player was copying — the previous link, or the original.
  const heardFrom = isOrigin
    ? null
    : index === 0
      ? "the original beat"
      : (room.players[links[index - 1]?.seat ?? -1]?.name ?? "the beat before");

  const headline = isOrigin
    ? "The original."
    : `${player?.name ?? "Player"}${link?.seat === you ? " (you)" : ""}.`;

  const subline = isOrigin
    ? "This is what the chain started from. Nobody after the first player ever heard it."
    : `Heard ${heardFrom}, and played this.`;

  return (
    <section className="telephone-reveal">
      <div className="versus-result__headline telephone-reveal__headline">
        <b>{headline}</b>
        <span>{subline}</span>
      </div>

      <ol className="telephone-reveal__track" aria-label="Reveal progress">
        {Array.from({ length: total }, (_, i) => {
          const at = i - 1;
          const seat = at >= 0 ? links[at]?.seat : undefined;
          return (
            <li
              key={i}
              className={`telephone-reveal__dot${
                i === step ? " telephone-reveal__dot--now" : ""
              }${i < step ? " telephone-reveal__dot--past" : ""}`}
              style={
                seat !== undefined
                  ? { ["--seat-color" as string]: seatColorFor(seat, n) }
                  : undefined
              }
              aria-current={i === step ? "step" : undefined}
            />
          );
        })}
      </ol>

      <div className="panel telephone-reveal__stage">
        <div className="panel__head">
          <span className="label">
            {isOrigin ? "Beat 0" : `Beat ${step} of ${links.length}`}
          </span>
          {link?.accuracy !== undefined && (
            <span className="telephone-reveal__accuracy">
              {link.accuracy}% match
            </span>
          )}
        </div>

        {beat ? (
          <>
            <div className="transport">
              <button
                type="button"
                className={`btn ${audible ? "btn--ghost" : "btn--primary"}`}
                onClick={
                  audible ? onStop : isOrigin ? onPlayOrigin : () => onPlayLink(index)
                }
              >
                {audible ? "■ Stop" : "▶ Play it"}
              </button>
            </div>
            <BeatGrid
              kit={beat.kit}
              pattern={beat.pattern}
              steps={room.steps}
              playhead={audible ? playhead : -1}
            />
          </>
        ) : (
          <p className="telephone-empty">
            {player?.name ?? "This player"} ran out of time. Nothing came through.
          </p>
        )}
      </div>

      <div className="versus-result__actions telephone-reveal__actions">
        {countdown !== null && (
          <span className="versus-countdown" role="timer">
            ⏱ {formatCountdown(countdown)}
          </span>
        )}
        {isHost ? (
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy}
            onClick={onNext}
          >
            {step >= total - 1 ? "See the results ▸" : "Next ▸"}
          </button>
        ) : (
          <span className="versus-form__hint">
            Waiting for the host to move on…
          </span>
        )}
      </div>
    </section>
  );
}
