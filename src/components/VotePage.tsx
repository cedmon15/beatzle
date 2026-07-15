import { useCallback, useMemo, useRef, useState } from "react";
import { track } from "@vercel/analytics";
import type { Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { getDeviceToken } from "../game/deviceToken";
import { makeMelody } from "../game/melody";
import { decodeVersusPattern } from "../game/versusCodec";
import { VERSUS_MELODY_GENRE, type VoteInfo } from "../game/versusTypes";
import { usePoll } from "../hooks/usePoll";
import { ApiError, castVote, getVoteInfo } from "../lib/versusApi";
import { useEffect } from "react";
import { Grid } from "./Grid";
import { Header } from "./Header";

// Public listen-and-vote page (mode === "vote", reached via a shared link).
// Two anonymous beats, big play buttons (which double as the audio-unlock
// gesture), one vote per device. Tallies show after you vote; names and the
// winner appear once both players close the poll.

interface VotePageProps {
  roomId?: string;
  onHome: () => void;
}

type Side = "a" | "b";

function applyOptimisticCast(vote: VoteInfo, side: Side): VoteInfo {
  return {
    ...vote,
    youVoted: true,
    tallies: {
      ...vote.tallies,
      [side]: vote.tallies[side] + 1,
    },
  };
}

function shouldKeepOptimisticVote(
  server: VoteInfo,
  opt: VoteInfo,
  side: Side
): boolean {
  if (!server.youVoted && opt.youVoted) return true;
  return opt.tallies[side] > server.tallies[side];
}

export function VotePage({ roomId, onHome }: VotePageProps) {
  const voterToken = useMemo(getDeviceToken, []);
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  const [vote, setVote] = useState<VoteInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<Side | null>(null);
  const [playhead, setPlayhead] = useState(-1);
  const [justVoted, setJustVoted] = useState(false);
  // In-flight cast — polls must not rewind the ballot before the POST returns.
  const voteInFlightRef = useRef<Side | null>(null);
  const optimisticVoteRef = useRef<VoteInfo | null>(null);

  const applyServerVote = useCallback((serverVote: VoteInfo) => {
    const inFlight = voteInFlightRef.current;
    const opt = optimisticVoteRef.current;
    if (inFlight && opt && shouldKeepOptimisticVote(serverVote, opt, inFlight)) {
      setVote(opt);
    } else {
      optimisticVoteRef.current = null;
      setVote(serverVote);
    }
  }, []);

  const pollVote = useCallback(async () => {
    if (!roomId) return;
    try {
      const res = await getVoteInfo(roomId, voterToken);
      applyServerVote(res.vote);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status !== 0) {
        setError(
          err.status === 404
            ? "This vote doesn't exist or has expired."
            : err.message
        );
        return;
      }
      throw err;
    }
  }, [roomId, voterToken, applyServerVote]);
  usePoll(roomId && !error ? pollVote : null, vote?.open === false ? 0 : 4_000);

  const melody = useMemo(
    () => (vote ? makeMelody(VERSUS_MELODY_GENRE, vote.steps, vote.seed) : undefined),
    [vote?.steps, vote?.seed] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const beatFor = useCallback(
    (side: Side): { pattern: Pattern; kit: SoundId[] } | null => {
      if (!vote) return null;
      const kit = vote.kits[side];
      const decoded = decodeVersusPattern(vote.beats[side], kit, vote.steps);
      return decoded ? { pattern: decoded, kit } : null;
    },
    [vote]
  );

  const stop = useCallback(() => {
    seqRef.current?.stop();
    setPlaying(null);
    setPlayhead(-1);
  }, []);

  const play = useCallback(
    async (side: Side) => {
      if (!vote) return;
      const beat = beatFor(side);
      if (!beat) return;
      await audioEngine.resume(); // the tap that unlocks audio on mobile
      seqRef.current?.stop();
      setPlaying(side);
      // Each beat plays at the tempo its creator chose.
      seqRef.current?.start(beat.pattern, vote.steps, vote.bpms[side], {
        loop: true,
        onStep: setPlayhead,
        melody,
      });
    },
    [vote, beatFor, melody]
  );

  const doVote = useCallback(
    async (side: Side) => {
      if (!roomId || !vote?.open || vote.youVoted || voteInFlightRef.current) return;
      const optimistic = applyOptimisticCast(vote, side);
      voteInFlightRef.current = side;
      optimisticVoteRef.current = optimistic;
      setVote(optimistic);
      setJustVoted(true);
      try {
        const res = await castVote(roomId, voterToken, side);
        track("versus_vote");
        voteInFlightRef.current = null;
        optimisticVoteRef.current = null;
        setVote((prev) =>
          prev
            ? {
                ...prev,
                youVoted: true,
                tallies: res.tallies,
              }
            : prev
        );
      } catch (err) {
        voteInFlightRef.current = null;
        optimisticVoteRef.current = null;
        setJustVoted(false);
        try {
          const res = await getVoteInfo(roomId, voterToken);
          applyServerVote(res.vote);
        } catch {
          /* poll loop will reconcile */
        }
        if (err instanceof ApiError) {
          setError(err.message);
          return;
        }
        throw err;
      }
    },
    [roomId, vote, voterToken, applyServerVote]
  );

  useEffect(() => () => seqRef.current?.stop(), []);
  useEffect(() => {
    const onWake = () => seqRef.current?.resyncClock();
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);
    return () => window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
  }, []);

  const showTallies = Boolean(vote && (vote.youVoted || justVoted || !vote.open));
  const total = vote ? vote.tallies.a + vote.tallies.b : 0;

  return (
    <>
      <Header mode="vote" onHome={onHome} />
      <main className="stage">
        {!roomId || error ? (
          <div className="panel versus-status-card">
            <div className="versus-status-card__title">Nothing to vote on</div>
            <p className="versus-form__hint">
              {error ?? "This link is missing its room code."}
            </p>
            <button type="button" className="btn btn--primary" onClick={onHome}>
              Explore Beatzle
            </button>
          </div>
        ) : !vote ? (
          <div className="panel versus-status-card">
            <div className="versus-status-card__title">Loading the beats…</div>
            <span className="versus-spinner" aria-hidden="true" />
          </div>
        ) : (
          <>
            <div className="build-prompt">
              <b>{vote.open ? "Which beat is better?" : "Voting closed."}</b>
              <span>
                Two beats, same rules — listen to both
                {vote.open ? ", then pick a winner." : "."}
              </span>
            </div>

            <div className="versus-duel">
              {(["a", "b"] as const).map((side) => {
                const beat = beatFor(side);
                const tally = vote.tallies[side];
                const isWinner = !vote.open && vote.outcome === side;
                const name = vote.names?.[side];
                return (
                  <div
                    className={`panel versus-duel__side${isWinner ? " versus-duel__side--winner" : ""}`}
                    key={side}
                  >
                    <div className="panel__head">
                      <span className="label">
                        {name ?? `Beat ${side.toUpperCase()}`}
                        {isWinner ? " 🏆" : ""}
                      </span>
                      <button
                        type="button"
                        className="btn btn--sm btn--ghost"
                        disabled={!beat}
                        onClick={playing === side ? stop : () => void play(side)}
                      >
                        {playing === side ? "■ Stop" : "▶ Play"}
                      </button>
                    </div>

                    {showTallies && (
                      <div className="versus-duel__score">
                        <b>{tally}</b>
                        <span> vote{tally === 1 ? "" : "s"}</span>
                      </div>
                    )}

                    {beat && (
                      <div className="grid-wrap result__feedback-wrap">
                        <Grid
                          sounds={beat.kit}
                          pattern={beat.pattern}
                          steps={vote.steps}
                          playhead={playing === side ? playhead : -1}
                          readOnly
                          forceWrap8
                        />
                      </div>
                    )}

                    {vote.open && (
                      <button
                        type="button"
                        className="btn btn--primary versus-form__cta"
                        disabled={vote.youVoted || justVoted}
                        onClick={() => void doVote(side)}
                      >
                        {vote.youVoted || justVoted
                          ? "Vote cast ✓"
                          : `Vote ${side.toUpperCase()} 🗳`}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {showTallies && (
              <div className="versus-tally versus-tally--page" role="status">
                <b>{total}</b>
                <span> total vote{total === 1 ? "" : "s"}</span>
                {vote.open && (vote.youVoted || justVoted) && (
                  <span> — thanks for voting!</span>
                )}
                {!vote.open && vote.outcome === "tie" && <span> — dead heat!</span>}
              </div>
            )}
          </>
        )}
      </main>
    </>
  );
}
