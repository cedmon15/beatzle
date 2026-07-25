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

/** ms between each robo-judge category bar filling in lockstep across both sides. */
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
  const isAlgo = !!result?.breakdown;
  const isVote = !!result?.votes;
  // Drumroll needs numbers to churn — forfeit / empty result / reduced motion skip.
  const skipReveal =
    prefersReducedMotion() ||
    !!result?.byForfeit ||
    (!isAlgo && !isVote);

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
  // reveal (bars for algo, crown for vote). Fired from the drumroll's lock, so
  // there is no Next button and the winner never shows on the churn screen.
  const continueFromDrumroll = useCallback(() => {
    fireSting();
    if (isAlgo) {
      setPhase("grading");
      setBarsRevealed(1);
    } else {
      setPhase("crowned");
    }
  }, [isAlgo, fireSting]);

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

  const drumrollSides = useMemo((): ScoreDrumrollSide[] => {
    return ([0, 1] as const).map((idx) => {
      const player = room.players[idx];
      const target = isAlgo
        ? (result?.breakdown?.[idx]?.total ?? 0)
        : result?.votes
          ? voteCountFor(idx, room, result.votes)
          : 0;
      return {
        key: idx,
        name: player?.name ?? "Player",
        isYou: !!player?.you,
        target,
        beat: revealedBeat(idx),
      };
    });
  }, [room, result?.breakdown, result?.votes, isAlgo, revealedBeat]);

  const shapePool = useMemo((): ScoreDrumrollShape[] => {
    const pool: ScoreDrumrollShape[] = [];
    for (const idx of [0, 1] as const) {
      const beat = revealedBeat(idx);
      if (!beat) continue;
      for (const id of beat.kit) {
        const s = SOUNDS[id];
        if (s) pool.push({ kind: s.shape, color: `var(${s.colorVar})` });
      }
    }
    return pool;
  }, [revealedBeat]);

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
      ? isVote
        ? "THE CROWD"
        : "JUDGING"
      : phase === "grading"
        ? "JUDGING"
        : finalHeadline;

  const subline =
    phase === "drumroll"
      ? isVote
        ? "Votes are coming in…"
        : "Robo-judge is scoring both beats…"
      : phase === "grading"
        ? "Robo-judge is scoring both beats…"
        : result?.byForfeit
          ? "Won by walkover — the other player never submitted."
          : result?.votes
            ? `The crowd has spoken: ${result.votes.a + result.votes.b} votes.`
            : "Robo-judged on pure groove.";

  return (
    <section className="versus-result" data-reveal={phase}>
      {celebrate && (
        <ResultConfetti
          // Versus reuses puzzle confetti by mapping outcome to an accuracy tier.
          // Deferred until phase === "crowned" so climax isn't buried under it.
          accuracy={youWon ? 100 : 80}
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
          chipLabel={isVote ? "Crowd vote" : "Robo-judge"}
          statusLabel={isVote ? "Counting votes" : "Scoring beats"}
          onLock={continueFromDrumroll}
        />
      )}

      {gradingLive && (
        <div className="versus-duel versus-result__duel">
          {([0, 1] as const).map((idx) => {
            const player = room.players[idx];
            const beat = revealedBeat(idx);
            const breakdown = result?.breakdown?.[idx];
            const isWinner = winner === idx;
            const showCrown = crowned && isWinner;
            return (
              <div
                className={`panel versus-duel__side versus-result__side${
                  showCrown ? " versus-result__side--winner" : ""
                }${isAlgo && !skipReveal ? " versus-result__side--reveal" : ""}`}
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
                  <AlgoScore
                    total={breakdown.total}
                    delay={0}
                    animate={false}
                  />
                )}
                {result?.votes && (
                  <div className="versus-result__score score-readout">
                    <b>
                      {/* Tally sides are anonymized A/B server-side; map by seat. */}
                      {voteCountFor(idx, room, result.votes)}
                    </b>
                    <span> votes</span>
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

      {result?.breakdown && crowned && <ScoringLegend />}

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
  room: RedactedRoom,
  votes: { a: number; b: number },
): number {
  const aIdx = hashString(`groovle-vote-${room.id}`) % 2;
  return idx === aIdx ? votes.a : votes.b;
}
