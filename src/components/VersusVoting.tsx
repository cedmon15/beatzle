import { useCallback, useState } from "react";
import { getDeviceToken } from "../game/deviceToken";
import type { RedactedRoom } from "../game/versusTypes";
import type { VersusPlaying } from "../hooks/useVersus";
import { usePoll } from "../hooks/usePoll";
import { getVoteInfo } from "../lib/versusApi";
import { CopyButton } from "./CopyButton";

// Player-side voting screen (vote-judged rooms after both submit): share the
// public vote link, watch tallies come in live, and close the poll. Voting
// ends when BOTH players press close (or the 24h deadline hits).

interface VersusVotingProps {
  room: RedactedRoom;
  you: 0 | 1 | null;
  voteLink: string;
  busy: boolean;
  playing: VersusPlaying;
  onPlayBeat: (idx: 0 | 1) => void;
  onStop: () => void;
  onCloseVoting: () => void;
}

export function VersusVoting({
  room,
  you,
  voteLink,
  busy,
  playing,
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
          <CopyButton text={voteLink} label="Copy vote link" />
        </div>
        <div className="versus-tally" role="status">
          <b>{totalVotes}</b>
          <span> vote{totalVotes === 1 ? "" : "s"} so far</span>
        </div>
        <p className="versus-form__hint">
          Beats are anonymous A/B for voters. Names are revealed when voting
          closes.
        </p>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="label">Listen back</span>
        </div>
        <div className="transport">
          {([0, 1] as const).map((idx) => (
            <button
              key={idx}
              type="button"
              className="btn btn--ghost"
              onClick={playing === idx ? onStop : () => onPlayBeat(idx)}
            >
              {playing === idx
                ? "■ Stop"
                : `▶ ${room.players[idx]?.you ? "Your beat" : room.players[idx]?.name ?? "Their beat"}`}
            </button>
          ))}
        </div>
      </div>

      {you !== null && (
        <div className="panel">
          <div className="panel__head">
            <span className="label">Close the poll</span>
          </div>
          <p className="versus-form__hint">
            Voting ends when <b>both</b> players close it.{" "}
            {opponentClosed
              ? "Your rival has already closed — you decide when it ends."
              : "Your rival hasn't closed yet."}
          </p>
          <button
            type="button"
            className="btn btn--primary versus-form__cta"
            disabled={busy || !!meClosed}
            onClick={onCloseVoting}
          >
            {meClosed ? "Waiting for your rival…" : "Close voting ✓"}
          </button>
        </div>
      )}
    </>
  );
}
