import type { Pattern, SoundId } from "../types";
import type { RedactedPartyRoom } from "../game/partyTypes";
import type { PartyPlaying } from "../hooks/useParty";
import { Grid } from "./Grid";
import { GridWrap } from "./GridWrap";
import { formatCountdown } from "./partyShared";

// The voting tournament: one *heat* of 3–4 beats at a time, judged by the whole
// party. Beats are anonymous (BEAT A / B / C) so nobody votes for a friend, your
// own is marked and locked out, and tallies stay hidden until you commit. The
// heat settles the moment everyone has voted (or the timer runs out) and the
// winner is announced above the next heat. The two strongest heat winners meet
// in a 1v1 final; the champion is crowned on PartyResult.
//
// Each beat gets a full-width row rendered with the same GridWrap + Grid the
// build screen uses — you judge a beat on the grid you actually played on, at
// full cell size with readable row labels, not a shrunken review card. The row
// stays in overflow (clipped) via lockScroll so page scroll isn't eaten by a pan.

interface PartyVotingProps {
  room: RedactedPartyRoom;
  you: number | null;
  countdown: number | null;
  playhead: number;
  playing: PartyPlaying;
  /** Same kit audition as the build screen — also paints the white row-label chrome. */
  onAudition: (id: SoundId) => void;
  revealedBeat: (seat: number) => { pattern: Pattern; kit: SoundId[] } | null;
  onPlayBeat: (seat: number) => void;
  onStop: () => void;
  onVote: (heat: number, seat: number) => void;
  /** Pull a cast while the heat is still open so the player can change their mind. */
  onUnvote: (heat: number) => void;
}

const LETTERS = ["A", "B", "C", "D"];

export function PartyVoting({
  room,
  you,
  countdown,
  playhead,
  playing,
  onAudition,
  revealedBeat,
  onPlayBeat,
  onStop,
  onVote,
  onUnvote,
}: PartyVotingProps) {
  const t = room.tournament;
  // A room created before the heats rollout has no `heats` — let it lapse
  // rather than crash (party rooms carry a 3h TTL).
  if (!t?.heats?.length) return null;

  const heat = t.heats[t.heatIndex];
  if (!heat) return null;

  const groupCount = t.heats.filter((h) => h.stage === "group").length;
  const isFinal = heat.stage === "final";
  const myVote = heat.myVote;
  const voted = myVote !== undefined;
  const previous = t.heatIndex > 0 ? t.heats[t.heatIndex - 1] : undefined;
  const previousWinner =
    previous?.winner !== undefined
      ? room.players[previous.winner]?.name
      : undefined;

  return (
    <>
      <div className="build-prompt">
        <b>{isFinal ? "The final." : "The crowd decides."}</b>
        <span>
          {isFinal
            ? groupCount > 2
              ? "The two strongest heat winners advance. Pick who wins the party."
              : "Heat winners, head to head. Pick the beat that wins the party."
            : "Listen to every beat, then vote for your favourite — you can't pick your own."}
        </span>
      </div>

      <div className="panel party-heat-progress">
        <span className="label">
          {isFinal ? "Final" : `Heat ${t.heatIndex + 1} of ${groupCount}`}
        </span>
        {countdown !== null && (
          <span
            className={`versus-countdown${countdown <= 8 ? " versus-countdown--urgent" : ""}`}
            role="timer"
            aria-label={`${countdown} seconds left in this heat`}
          >
            ⏱ {formatCountdown(countdown)}
          </span>
        )}
        <span className="versus-rival" role="status">
          {you === null
            ? "Spectating — the players are voting."
            : voted
              ? "Voted ✓ — Cancel to change your mind while the heat is open."
              : "Pick a beat"}
        </span>
        {previousWinner && (
          <span className="party-heat-progress__last">
            Last heat: <b>{previousWinner}</b> went through.
          </span>
        )}
      </div>

      <div className="party-heat">
        {heat.seats.map((seat, i) => {
          const beat = revealedBeat(seat);
          const isMine = you === seat;
          const isPlaying = playing === seat;
          const votedThis = myVote === seat;
          const label = `Beat ${LETTERS[i] ?? i + 1}`;
          return (
            <div
              className={`panel party-heat__beat${
                votedThis ? " party-heat__beat--picked" : ""
              }`}
              key={seat}
            >
              {/* Same panel__head chrome as the build step grid; Play | label | Vote. */}
              <div className="panel__head party-heat__head">
                <button
                  type="button"
                  className={`btn party-heat__play${
                    isPlaying ? " btn--primary" : " btn--ghost"
                  }`}
                  disabled={!beat}
                  onClick={isPlaying ? onStop : () => onPlayBeat(seat)}
                >
                  {isPlaying ? "■ Stop" : "▶ Play"}
                </button>
                <span className="label party-heat__label">
                  {label}
                  {isMine && <span className="party-heat__yours">yours</span>}
                  {/* Tallies stay hidden until you commit — no bandwagon. */}
                  {voted && (
                    <span className="party-heat__tally">
                      {heat.tallies[i]}
                      <small> vote{heat.tallies[i] === 1 ? "" : "s"}</small>
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  className={`btn party-heat__vote${
                    votedThis ? " btn--primary" : ""
                  }`}
                  // Own beat locked; other Vote buttons stay off until Cancel.
                  disabled={isMine || you === null || (voted && !votedThis)}
                  onClick={() =>
                    votedThis ? onUnvote(t.heatIndex) : onVote(t.heatIndex, seat)
                  }
                >
                  {isMine ? "Your beat" : votedThis ? "Cancel" : "Vote"}
                </button>
              </div>

              {beat ? (
                <GridWrap>
                  <Grid
                    sounds={beat.kit}
                    pattern={beat.pattern}
                    steps={room.steps}
                    playhead={isPlaying ? playhead : -1}
                    readOnly
                    // Build-screen label chrome (white card, not beige paper-2).
                    onSoundPreview={onAudition}
                    // Same overflow row as build — large cells; user can't pan,
                    // but playhead follow still scrolls during Play.
                    phoneLayout="scroll"
                    lockScroll
                    followPlayhead
                  />
                </GridWrap>
              ) : (
                <div className="versus-result__empty">
                  <p>No beat was submitted.</p>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
