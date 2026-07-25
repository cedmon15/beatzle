import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Pattern, SoundId } from "../types";
import {
  playRevealBed,
  playRevealSting,
  preloadRevealStings,
  stopRevealBed,
  stopRevealAudio,
} from "../audio/revealAudio";
import { hashString } from "../game/rng";
import { SOUNDS } from "../game/sounds";
import type { RedactedRoom } from "../game/versusTypes";
import type { VersusPlaying } from "../hooks/useVersus";
import {
  activeComponents,
  AlgoScore,
  BeatGrid,
  BreakdownBars,
  COMPONENT_ORDER,
  ScoringLegend,
} from "./BeatPanel";
import { ResultConfetti } from "./ResultConfetti";
import {
  ScoreDrumroll,
  type ScoreDrumrollShape,
  type ScoreDrumrollSide,
} from "./ScoreDrumroll";

// Post-match reveal: ScoreDrumroll (churning votes or 0–100) → for algo,
// category bars → winner + confetti. Forfeit / reduced-motion skip to crowned.

interface VersusResultProps {
  room: RedactedRoom;
  you: 0 | 1 | null;
  playing: VersusPlaying;
  playhead: number;
  revealedBeat: (idx: 0 | 1) => { pattern: Pattern; kit: SoundId[] } | null;
  onPlayBeat: (idx: 0 | 1) => void;
  onStop: () => void;
  onHome: () => void;
  onNewMatch: () => void;
}

/** ms between each auto-judge category bar filling in lockstep across both sides. */
const BAR_REVEAL_MS = 280;

type RevealPhase = "drumroll" | "grading" | "crowned";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function VersusResult({
  room,
  you,
  playing,
  playhead,
  revealedBeat,
  onPlayBeat,
  onStop,
  onHome,
  onNewMatch,
}: VersusResultProps) {
  // Results always use the horizontal scroll view (never the 16+16 stack) on
  // every viewport — one continuous 32-step row that scrolls. Span capsules are
  // sized from the real cell box (see .cell--span-start::before) so they stay
  // aligned regardless of cell width.

  const result = room.result;
  const winner = result?.winner ?? -1;
  const youWon = you !== null && winner === you;
  const tie = winner === -1;
  // Crowd-vote tie-break ships both votes + breakdown; treat that like algo
  // chrome (scores/bars) so we don't hero a misleading fat "0 votes".
  const isRoboBreak =
    result?.resolvedBy === "robo" && !!result.breakdown;
  const hasBreakdown = !!result?.breakdown;
  const isCrowdWin = !!result?.votes && !isRoboBreak;
  const isVote = !!result?.votes;
  // Drumroll needs numbers to churn — forfeit / empty result / reduced motion skip.
  const skipReveal =
    prefersReducedMotion() ||
    !!result?.byForfeit ||
    (!hasBreakdown && !isVote);

  // drumroll → (algo: grading → crowned | vote: crowned). Skippers start crowned.
  const [phase, setPhase] = useState<RevealPhase>(() =>
    skipReveal ? "crowned" : "drumroll",
  );
  const [barsRevealed, setBarsRevealed] = useState(() =>
    skipReveal ? COMPONENT_ORDER.length : 0,
  );
  const [confettiDone, setConfettiDone] = useState(false);
  const dismissConfetti = useCallback(() => setConfettiDone(true), []);

  const crowned = phase === "crowned";
  const gradingLive = phase === "grading" || crowned;
  // Confetti waits for the crown beat; forfeit celebrates immediately (already crowned).
  const celebrate = (youWon || tie) && crowned && !confettiDone;

  // Feature: reveal audio — a quiet bed loops under the drumroll while the
  // shapes fly; the instant the churn ends we cut the bed and fire the win/loss
  // sting (so it lands as the score screen appears, not seconds later), then
  // auto-advance. The drumroll never shows the winner. Skippers (forfeit) fire
  // the sting on mount; reduced-motion stays silent.
  const stungRef = useRef(false);
  const fireSting = useCallback(() => {
    if (stungRef.current || prefersReducedMotion()) return;
    stungRef.current = true;
    stopRevealBed();
    // A dead heat isn't a loss → celebratory.
    playRevealSting(youWon || tie ? "win" : "loss");
  }, [youWon, tie]);

  // Warm the sting decode cache on mount so it fires without fetch latency.
  useEffect(() => {
    if (!prefersReducedMotion()) preloadRevealStings();
  }, []);
  useEffect(() => {
    if (prefersReducedMotion() || skipReveal) return;
    playRevealBed();
    return () => stopRevealAudio();
  }, [skipReveal]);
  // Forfeit / empty skippers mount straight at the crown — fire the sting once.
  useEffect(() => {
    if (skipReveal) fireSting();
  }, [skipReveal, fireSting]);

  const activeKeys = useMemo(() => {
    const bd = result?.breakdown?.[0];
    return bd ? activeComponents(bd) : COMPONENT_ORDER;
  }, [result?.breakdown]);

  // Churn ends → cut the bed, fire the sting, and auto-advance to the score
  // reveal (bars when we have a breakdown, crown-only for a clean crowd win).
  // Fired from the drumroll's lock, so there is no Next button and the winner
  // never shows on the churn screen.
  const continueFromDrumroll = useCallback(() => {
    fireSting();
    if (hasBreakdown) {
      setPhase("grading");
      setBarsRevealed(1);
    } else {
      setPhase("crowned");
    }
  }, [hasBreakdown, fireSting]);

  useEffect(() => {
    if (phase !== "grading") return;
    if (barsRevealed >= activeKeys.length) {
      // Last bar has settled — punchline: headline flip, winner badge, confetti.
      setPhase("crowned");
      return;
    }
    const t = window.setTimeout(() => {
      setBarsRevealed((n) => n + 1);
    }, BAR_REVEAL_MS);
    return () => window.clearTimeout(t);
  }, [phase, barsRevealed, activeKeys.length]);

  // Stabilize drumroll inputs off primitives — a fresh `room` object each poll
  // must not remount ScoreDrumroll mid-suspense (same contract as PartyResult).
  // Friend / draft / queue all share this climax; lobby type is not a branch.
  const name0 = room.players[0]?.name ?? "Player";
  const name1 = room.players[1]?.name ?? "Player";
  const you0 = !!room.players[0]?.you;
  const you1 = !!room.players[1]?.you;
  const total0 = result?.breakdown?.[0]?.total ?? 0;
  const total1 = result?.breakdown?.[1]?.total ?? 0;
  const votesA = result?.votes?.a ?? 0;
  const votesB = result?.votes?.b ?? 0;
  const roomId = room.id;

  const drumrollSides = useMemo((): ScoreDrumrollSide[] => {
    return ([0, 1] as const).map((idx) => {
      // Robo tie-break + algo: churn the /100 totals. Clean crowd win: votes.
      const target = hasBreakdown
        ? (idx === 0 ? total0 : total1)
        : result?.votes
          ? voteCountFor(idx, roomId, { a: votesA, b: votesB })
          : 0;
      return {
        key: idx,
        name: idx === 0 ? name0 : name1,
        isYou: idx === 0 ? you0 : you1,
        target,
        beat: revealedBeat(idx),
      };
    });
  }, [
    hasBreakdown,
    total0,
    total1,
    votesA,
    votesB,
    roomId,
    name0,
    name1,
    you0,
    you1,
    result?.votes,
    revealedBeat,
  ]);

  // Kit shapes only — identity of `revealedBeat` must not restart the spray.
  const kit0 = revealedBeat(0)?.kit;
  const kit1 = revealedBeat(1)?.kit;
  const shapePool = useMemo((): ScoreDrumrollShape[] => {
    const pool: ScoreDrumrollShape[] = [];
    for (const kit of [kit0, kit1]) {
      if (!kit) continue;
      for (const id of kit) {
        const s = SOUNDS[id];
        if (s) pool.push({ kind: s.shape, color: `var(${s.colorVar})` });
      }
    }
    return pool;
  }, [kit0, kit1]);

  const winnerBiasIndex = winner === 0 || winner === 1 ? winner : null;

  const finalHeadline = tie
    ? "DEAD HEAT"
    : you === null
      ? `${room.players[winner]?.name ?? "Player"} WINS`
      : youWon
        ? "YOU WIN"
        : `${room.players[winner]?.name ?? "Rival"} WINS`;

  const headline =
    phase === "drumroll"
      ? isRoboBreak
        ? "TIE-BREAK"
        : isCrowdWin
          ? "THE CROWD"
          : "JUDGING"
      : phase === "grading"
        ? "JUDGING"
        : finalHeadline;

  const tiedVotes = result?.votes
    ? result.votes.a + result.votes.b
    : 0;
  const subline =
    phase === "drumroll"
      ? isRoboBreak
        ? `Crowd tied ${result?.votes?.a ?? 0}–${result?.votes?.b ?? 0} — auto-judge deciding…`
        : isCrowdWin
          ? "Votes are coming in…"
          : "Auto-judge is scoring both beats…"
      : phase === "grading"
        ? isRoboBreak
          ? "Votes tied — scoring both beats…"
          : "Auto-judge is scoring both beats…"
        : result?.byForfeit
          ? "Won by walkover — the other player never submitted."
          : isRoboBreak
            ? `Votes tied ${result?.votes?.a ?? 0}–${result?.votes?.b ?? 0} — auto-judge broke the deadlock.`
            : isCrowdWin
              ? `The crowd has spoken: ${tiedVotes} vote${tiedVotes === 1 ? "" : "s"}.`
              : "Auto-judged on pure groove.";

  return (
    <section className="versus-result" data-reveal={phase}>
      {celebrate && (
        <ResultConfetti
          // Versus reuses puzzle confetti by mapping outcome to an accuracy tier.
          // Deferred until phase === "crowned" so climax isn't buried under it.
          // Feature: multiplayer dense — match ScoreDrumroll spray density.
          accuracy={youWon ? 100 : 80}
          dense
          onDone={dismissConfetti}
        />
      )}

      <div className="versus-result__headline party-result__headline">
        <b>{headline}.</b>
        <span>{subline}</span>
      </div>

      {phase === "drumroll" && (
        <ScoreDrumroll
          sides={drumrollSides}
          steps={room.steps}
          shapePool={shapePool}
          winnerBiasIndex={winnerBiasIndex}
          chipLabel={
            isRoboBreak ? "Auto-judge" : isCrowdWin ? "Crowd vote" : "Auto-judge"
          }
          statusLabel={
            isRoboBreak
              ? "Breaking the tie"
              : isCrowdWin
                ? "Counting votes"
                : "Scoring beats"
          }
          onLock={continueFromDrumroll}
        />
      )}

      {gradingLive && (
        // Clean crowd win: stack full-width (no bars → side-by-side is empty).
        // Algo + robo tie-break keep the two-up duel so scores + bars fit.
        <div
          className={`versus-duel versus-result__duel${
            isCrowdWin ? " versus-result__duel--vote" : ""
          }`}
        >
          {([0, 1] as const).map((idx) => {
            const player = room.players[idx];
            const beat = revealedBeat(idx);
            const breakdown = result?.breakdown?.[idx];
            const isWinner = winner === idx;
            const showCrown = crowned && isWinner;
            const seatVotes = result?.votes
              ? voteCountFor(idx, roomId, result.votes)
              : 0;
            return (
              <div
                className={`panel versus-duel__side versus-result__side${
                  showCrown ? " versus-result__side--winner" : ""
                }${hasBreakdown && !skipReveal ? " versus-result__side--reveal" : ""}`}
                key={idx}
              >
                <div className="panel__head versus-result__head">
                  <span className="label versus-result__name">
                    {player?.name ?? "Player"}
                    {player?.you ? " (you)" : ""}
                    {showCrown && (
                      <span className="versus-result__badge">Winner</span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="btn btn--sm btn--ghost"
                    disabled={!beat}
                    onClick={playing === idx ? onStop : () => onPlayBeat(idx)}
                  >
                    {playing === idx ? "■ Stop" : "▶ Play"}
                  </button>
                </div>

                {breakdown && (
                  // Feature: versus post-drumroll — totals already locked on
                  // ScoreDrumroll; show static /100 while bars stage in.
                  // Also used for crowd-vote robo tie-breaks.
                  <AlgoScore
                    total={breakdown.total}
                    delay={0}
                    animate={false}
                  />
                )}
                {isCrowdWin && (
                  <div className="versus-result__score score-readout">
                    <b>{seatVotes}</b>
                    <span> votes</span>
                  </div>
                )}
                {isRoboBreak && (
                  // Small tied-ballot note under the grade — not the hero number.
                  <div className="versus-result__tied-votes">
                    Crowd: {seatVotes} vote{seatVotes === 1 ? "" : "s"} (tied)
                  </div>
                )}

                {beat ? (
                  <BeatGrid
                    kit={beat.kit}
                    pattern={beat.pattern}
                    steps={room.steps}
                    playhead={playing === idx ? playhead : -1}
                  />
                ) : (
                  <div className="versus-result__empty">
                    <p>No beat was submitted.</p>
                  </div>
                )}

                {breakdown && (
                  <BreakdownBars
                    breakdown={breakdown}
                    revealedCount={
                      crowned || phase === "grading" || skipReveal
                        ? barsRevealed
                        : 0
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {hasBreakdown && crowned && <ScoringLegend />}

      {crowned && (
        <div className="versus-result__actions">
          <button type="button" className="btn" onClick={onHome}>
            Menu
          </button>
          <button type="button" className="btn btn--primary" onClick={onNewMatch}>
            New battle ▸
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * result.votes is stored on the anonymized A/B axis. The A-side seat is a pure
 * hash of the room id (same formula as the server's aSideIndex), so we can map
 * tallies back to seats exactly.
 */
function voteCountFor(
  idx: 0 | 1,
  roomId: string,
  votes: { a: number; b: number },
): number {
  const aIdx = hashString(`groovle-vote-${roomId}`) % 2;
  return idx === aIdx ? votes.a : votes.b;
}
