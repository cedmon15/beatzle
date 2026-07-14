import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { Pattern, SoundId } from "../types";
import {
  COMPONENT_HELP,
  COMPONENT_LABELS,
  type QualityBreakdown,
  type QualityComponentKey,
} from "../game/quality";
import { hashString } from "../game/rng";
import type { RedactedRoom } from "../game/versusTypes";
import { useCountUp } from "../hooks/useCountUp";
import type { PhoneGridLayout } from "../hooks/usePhoneGridLayout";
import type { VersusPlaying } from "../hooks/useVersus";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { Grid } from "./Grid";
import { ResultConfetti } from "./ResultConfetti";

// Post-match reveal: both beats side by side. Algo matches get a staged grading
// climax (count-up → component bars → winner + confetti); forfeit/vote skip
// straight to the crowned layout.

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
  /** Layout snapshot from build submit, so phone reveal mirrors submitted grid. */
  submittedPhoneLayout?: PhoneGridLayout;
}

const COMPONENT_ORDER: QualityComponentKey[] = [
  "foundation",
  "vibe",
  "timekeeping",
  "groove",
  "density",
  "coverage",
];

/** ms between each robo-judge category bar filling in lockstep across both sides. */
const BAR_REVEAL_MS = 280;
/** Extra delay before the rival score starts counting (your side leads). */
const RIVAL_COUNT_STAGGER_MS = 180;

type RevealPhase = "counting" | "grading" | "crowned";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Keys with a non-zero max for this kit (draft can exclude whole categories). */
function activeComponents(breakdown: QualityBreakdown): QualityComponentKey[] {
  return COMPONENT_ORDER.filter((key) => breakdown.max[key] > 0);
}

function BreakdownBars({
  breakdown,
  /** How many leading categories are filled; Infinity = all (settled / vote skip). */
  revealedCount,
}: {
  breakdown: QualityBreakdown;
  revealedCount: number;
}) {
  const active = activeComponents(breakdown);
  return (
    <div className="versus-breakdown">
      {active.map((key, i) => {
        const max = breakdown.max[key];
        const value = breakdown.components[key];
        const shown = i < revealedCount;
        const pct = shown ? Math.round((value / max) * 100) : 0;
        return (
          <div
            className={`versus-breakdown__row${shown ? " versus-breakdown__row--in" : ""}`}
            key={key}
          >
            <span
              className="versus-breakdown__label"
              title={COMPONENT_HELP[key]}
            >
              {COMPONENT_LABELS[key]}
            </span>
            <span className="versus-breakdown__bar" aria-hidden="true">
              <i style={{ width: `${pct}%` }} />
            </span>
            <span className="versus-breakdown__value">
              {shown ? `${Math.round(value)}/${max}` : "—"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** One-time legend explaining what each robo-judge category rewards. */
function ScoringLegend() {
  return (
    <details className="panel versus-legend">
      <summary className="versus-legend__summary">How the robo-judge scores</summary>
      <dl className="versus-legend__list">
        {COMPONENT_ORDER.map((key) => (
          <div className="versus-legend__item" key={key}>
            <dt>{COMPONENT_LABELS[key]}</dt>
            <dd>{COMPONENT_HELP[key]}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** Algo score hero — useCountUp handles reduced-motion (snaps to total + onDone). */
function AlgoScore({
  total,
  delay,
  onDone,
}: {
  total: number;
  delay: number;
  onDone?: () => void;
}) {
  const shown = useCountUp(total, { duration: 700, delay, onDone });
  return (
    <div className="versus-result__score score-readout">
      <b>{shown}</b>
      <span>/100</span>
    </div>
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
  submittedPhoneLayout,
}: VersusResultProps) {
  const mobile = useMobileLayout();
  // No live toggle on review — phone mirrors the layout frozen at submit;
  // desktop/tablet auto-wrap as usual.
  const resultPhoneLayout = mobile ? submittedPhoneLayout : undefined;

  const result = room.result;
  const winner = result?.winner ?? -1;
  const youWon = you !== null && winner === you;
  const tie = winner === -1;
  // Climactic sequence is algo-only (component breakdown present).
  const isAlgo = !!result?.breakdown;
  const skipReveal = !isAlgo || prefersReducedMotion();

  // counting → grading → crowned. Non-algo / reduced-motion start crowned so
  // winner chrome + confetti (if any) fire immediately without fake grading.
  const [phase, setPhase] = useState<RevealPhase>(() =>
    skipReveal ? "crowned" : "counting",
  );
  const [barsRevealed, setBarsRevealed] = useState(() =>
    skipReveal ? COMPONENT_ORDER.length : 0,
  );
  const [confettiDone, setConfettiDone] = useState(false);
  const dismissConfetti = useCallback(() => setConfettiDone(true), []);

  const crowned = phase === "crowned";
  // Confetti waits for the crown beat on algo; forfeit/vote celebrate immediately.
  const celebrate = (youWon || tie) && crowned && !confettiDone;

  const activeKeys = useMemo(() => {
    const bd = result?.breakdown?.[0];
    return bd ? activeComponents(bd) : COMPONENT_ORDER;
  }, [result?.breakdown]);

  // After both score count-ups finish, stage bars one category at a time.
  const [countsDone, setCountsDone] = useState(0);
  const onSideCountDone = useCallback(() => {
    setCountsDone((n) => n + 1);
  }, []);

  useEffect(() => {
    if (phase !== "counting" || countsDone < 2) return;
    // First category lands with the phase flip so grading never idles on empty bars.
    setPhase("grading");
    setBarsRevealed(1);
  }, [phase, countsDone]);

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

  const finalHeadline = tie
    ? "DEAD HEAT"
    : you === null
      ? `${room.players[winner]?.name ?? "Player"} WINS`
      : youWon
        ? "YOU WIN"
        : `${room.players[winner]?.name ?? "Rival"} WINS`;

  const headline =
    isAlgo && !crowned ? "JUDGING" : finalHeadline;

  const subline =
    isAlgo && !crowned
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
          // Deferred until phase === "crowned" so algo climax isn't buried under it.
          accuracy={youWon ? 100 : 80}
          onDone={dismissConfetti}
        />
      )}

      <div className="versus-result__headline">
        <b>{headline}.</b>
        <span>{subline}</span>
      </div>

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
                <AlgoScore
                  total={breakdown.total}
                  delay={250 + idx * RIVAL_COUNT_STAGGER_MS}
                  // onDone only while counting — grading advances from countsDone.
                  onDone={
                    phase === "counting" ? onSideCountDone : undefined
                  }
                />
              )}
              {result?.votes && (
                <div className="versus-result__score score-readout">
                  <b>
                    {/* Tally sides are anonymized A/B server-side; map by winner. */}
                    {voteCountFor(idx, room, result.votes)}
                  </b>
                  <span> votes</span>
                </div>
              )}

              {beat ? (
                // Frame wraps the scroll container so a non-scrolling beige strip
                // (frame ::before) can cover the gutter left of the sticky row
                // labels — external to overflow:auto, so scrolled cells can't peek.
                <div className="versus-result__grid-frame">
                  <div className="grid-wrap versus-result__grid">
                    <Grid
                      sounds={beat.kit}
                      pattern={beat.pattern}
                      steps={room.steps}
                      playhead={playing === idx ? playhead : -1}
                      readOnly
                      phoneLayout={resultPhoneLayout}
                      // Passive mirror of the submitted layout — no scroll chrome.
                      hidePhoneScrollChrome
                      forceWrap8={mobile && !resultPhoneLayout}
                    />
                  </div>
                </div>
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

      {result?.breakdown && crowned && <ScoringLegend />}

      <div className="versus-result__actions">
        <button type="button" className="btn" onClick={onHome}>
          Menu
        </button>
        <button type="button" className="btn btn--primary" onClick={onNewMatch}>
          New battle ▸
        </button>
      </div>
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
