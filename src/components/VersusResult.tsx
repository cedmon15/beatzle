import { useCallback, useState } from "react";
import type { Pattern, SoundId } from "../types";
import {
  COMPONENT_HELP,
  COMPONENT_LABELS,
  type QualityBreakdown,
  type QualityComponentKey,
} from "../game/quality";
import { hashString } from "../game/rng";
import type { RedactedRoom } from "../game/versusTypes";
import type { PhoneGridLayout } from "../hooks/usePhoneGridLayout";
import type { VersusPlaying } from "../hooks/useVersus";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { Grid } from "./Grid";
import { ResultConfetti } from "./ResultConfetti";

// Post-match reveal: both beats side by side (stacked on phone), play buttons,
// and either the robo-judge component breakdown or the vote tallies. Confetti
// for the winner; dead heats celebrate both.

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
  "timekeeping",
  "groove",
  "density",
  "coverage",
];

function BreakdownBars({ breakdown }: { breakdown: QualityBreakdown }) {
  return (
    <div className="versus-breakdown">
      {COMPONENT_ORDER.map((key) => {
        const max = breakdown.max[key];
        if (max <= 0) return null; // role not draftable-in this kit: excluded
        const value = breakdown.components[key];
        return (
          <div className="versus-breakdown__row" key={key}>
            <span className="versus-breakdown__label" title={COMPONENT_HELP[key]}>
              {COMPONENT_LABELS[key]}
            </span>
            <span className="versus-breakdown__bar" aria-hidden="true">
              <i style={{ width: `${Math.round((value / max) * 100)}%` }} />
            </span>
            <span className="versus-breakdown__value">
              {Math.round(value)}/{max}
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
  // Keep phone results faithful to what was submitted; fallback stays wrapped.
  const resultPhoneLayout = mobile ? submittedPhoneLayout : undefined;

  const [confettiDone, setConfettiDone] = useState(false);
  const dismissConfetti = useCallback(() => setConfettiDone(true), []);

  const result = room.result;
  const winner = result?.winner ?? -1;
  const youWon = you !== null && winner === you;
  const tie = winner === -1;
  const celebrate = (youWon || tie) && !confettiDone;

  const headline = tie
    ? "DEAD HEAT"
    : you === null
      ? `${room.players[winner]?.name ?? "Player"} WINS`
      : youWon
        ? "YOU WIN"
        : `${room.players[winner]?.name ?? "Rival"} WINS`;

  const subline = result?.byForfeit
    ? "Won by walkover — the other player never submitted."
    : result?.votes
      ? `The crowd has spoken: ${result.votes.a + result.votes.b} votes.`
      : "Robo-judged on pure groove.";

  return (
    <>
      {celebrate && (
        <ResultConfetti
          // Versus reuses puzzle confetti by mapping outcome to an accuracy tier.
          accuracy={youWon ? 100 : 80}
          onDone={dismissConfetti}
        />
      )}

      <div className="build-prompt">
        <b>{headline}.</b>
        <span>{subline}</span>
      </div>

      <div className="versus-duel">
        {([0, 1] as const).map((idx) => {
          const player = room.players[idx];
          const beat = revealedBeat(idx);
          const breakdown = result?.breakdown?.[idx];
          const isWinner = winner === idx;
          return (
            <div
              className={`panel versus-duel__side${isWinner ? " versus-duel__side--winner" : ""}`}
              key={idx}
            >
              <div className="panel__head">
                <span className="label">
                  {player?.name ?? "Player"}
                  {player?.you ? " (you)" : ""}
                  {isWinner ? " 🏆" : ""}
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
                <div className="versus-duel__score">
                  <b>{breakdown.total}</b>
                  <span>/100</span>
                </div>
              )}
              {result?.votes && (
                <div className="versus-duel__score">
                  <b>
                    {/* Tally sides are anonymized A/B server-side; map by winner. */}
                    {voteCountFor(idx, room, result.votes)}
                  </b>
                  <span> votes</span>
                </div>
              )}

              {beat ? (
                <div className="grid-wrap result__feedback-wrap">
                  <Grid
                    sounds={beat.kit}
                    pattern={beat.pattern}
                    steps={room.steps}
                    playhead={playing === idx ? playhead : -1}
                    readOnly
                    phoneLayout={resultPhoneLayout}
                    // Beat reveal keeps submitted layout but hides mobile swipe hint/fade chrome.
                    hidePhoneScrollChrome
                    forceWrap8={mobile && !resultPhoneLayout}
                  />
                </div>
              ) : (
                <p className="versus-form__hint">No beat was submitted.</p>
              )}

              {breakdown && <BreakdownBars breakdown={breakdown} />}
            </div>
          );
        })}
      </div>

      {result?.breakdown && <ScoringLegend />}

      <div className="versus-result__actions">
        <button type="button" className="btn" onClick={onHome}>
          Menu
        </button>
        <button type="button" className="btn btn--primary" onClick={onNewMatch}>
          New battle ▸
        </button>
      </div>
    </>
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
  votes: { a: number; b: number }
): number {
  const aIdx = hashString(`groovle-vote-${room.id}`) % 2;
  return idx === aIdx ? votes.a : votes.b;
}
