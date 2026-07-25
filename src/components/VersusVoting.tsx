import { useCallback, useState } from "react";
import type { Pattern, SoundId } from "../types";
import { getDeviceToken } from "../game/deviceToken";
import type { RedactedRoom } from "../game/versusTypes";
import type { VersusPlaying } from "../hooks/useVersus";
import { usePoll } from "../hooks/usePoll";
import { getVoteInfo } from "../lib/versusApi";
import { CopyButton } from "./CopyButton";
import { Grid } from "./Grid";
import { GridWrap } from "./GridWrap";
import { formatCountdown } from "./VersusBuild";

// Player-side voting screen (vote-judged rooms after both submit): share the
// public vote link, watch tallies come in live, and close the poll. Voting
// ends when BOTH players press close, or when the 3-minute hard cap hits.
//
// Feature: crowd-vote waiting grids — same full-width GridWrap + Grid stack
// as party heats so players can review both beats while the poll is open
// (voters still see anonymous A/B on the public page).

interface VersusVotingProps {
  room: RedactedRoom;
  you: 0 | 1 | null;
  voteLink: string;
  /** Seconds left until the 3-minute hard cap auto-closes the poll. */
  countdown: number | null;
  playing: VersusPlaying;
  playhead: number;
  revealedBeat: (idx: 0 | 1) => { pattern: Pattern; kit: SoundId[] } | null;
  onAudition: (id: SoundId) => void;
  onPlayBeat: (idx: 0 | 1) => void;
  onStop: () => void;
  onCloseVoting: () => void;
}

export function VersusVoting({
  room,
  you,
  voteLink,
  countdown,
  playing,
  playhead,
  revealedBeat,
  onAudition,
  onPlayBeat,
  onStop,
  onCloseVoting,
}: VersusVotingProps) {
  const [tallies, setTallies] = useState<{ a: number; b: number } | null>(null);

  const pollTallies = useCallback(async () => {
    const res = await getVoteInfo(room.id, getDeviceToken());
    setTallies(res.vote.tallies);
  }, [room.id]);
  usePoll(pollTallies, 4_000);

  const totalVotes = tallies ? tallies.a + tallies.b : 0;
  const meClosed = you !== null && room.players[you]?.closedVoting;
  const opponentClosed =
    you !== null && room.players[(1 - you) as 0 | 1]?.closedVoting;

  return (
    <>
      <div className="build-prompt">
        <b>The crowd decides.</b>
        <span>Send the link — listeners hear both beats blind and vote.</span>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="label">Public vote</span>
          {countdown !== null && (
            <span
              className={`versus-countdown${countdown <= 30 ? " versus-countdown--urgent" : ""}`}
              role="timer"
              aria-label={`${countdown} seconds left in the poll`}
            >
              ⏱ {formatCountdown(countdown)}
            </span>
          )}
          <CopyButton text={voteLink} label="Copy vote link" />
        </div>
        <div className="versus-tally" role="status">
          <b>{totalVotes}</b>
          <span> vote{totalVotes === 1 ? "" : "s"} so far</span>
        </div>
        <p className="versus-form__hint">
          Beats are anonymous A/B for voters. Names are revealed when voting
          closes. Open the vote link in another tab (or your phone) — the join
          link from the lobby won&apos;t work here.
        </p>
      </div>

      {/* Same party-heat rows as Beat Party — named for the players, not A/B. */}
      <div className="party-heat">
        {([0, 1] as const).map((idx) => {
          const beat = revealedBeat(idx);
          const isPlaying = playing === idx;
          const isMine = room.players[idx]?.you;
          const label = isMine
            ? "Your beat"
            : (room.players[idx]?.name ?? "Their beat");
          return (
            <div className="panel party-heat__beat" key={idx}>
              <div className="panel__head party-heat__head">
                <button
                  type="button"
                  className={`btn party-heat__play${
                    isPlaying ? " btn--primary" : " btn--ghost"
                  }`}
                  disabled={!beat}
                  onClick={isPlaying ? onStop : () => onPlayBeat(idx)}
                >
                  {isPlaying ? "■ Stop" : "▶ Play"}
                </button>
                <span className="label party-heat__label">
                  {label}
                  {isMine && <span className="party-heat__yours">yours</span>}
                </span>
                {/* Invisible twin of party Vote — keeps Play | label centered. */}
                <button
                  type="button"
                  className="btn party-heat__vote"
                  disabled
                  tabIndex={-1}
                  aria-hidden="true"
                  style={{ visibility: "hidden" }}
                >
                  Vote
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
                    onSoundPreview={onAudition}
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

      {you !== null && (
        <div className="panel">
          <div className="panel__head">
            <span className="label">Close the poll</span>
          </div>
          <p className="versus-form__hint">
            Either of you can close early once <b>both</b> agree — or the poll
            auto-ends at 3:00.{" "}
            {opponentClosed
              ? "Your rival has already closed — you decide when it ends."
              : "Your rival hasn't closed yet."}
          </p>
          <button
            type="button"
            className="btn btn--primary versus-form__cta"
            disabled={!!meClosed}
            onClick={onCloseVoting}
          >
            {meClosed ? "Waiting for your rival…" : "Close voting ✓"}
          </button>
        </div>
      )}
    </>
  );
}
