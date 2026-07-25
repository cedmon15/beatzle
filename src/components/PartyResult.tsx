import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Pattern, SoundId } from "../types";
import {
  playRevealBed,
  playRevealSting,
  preloadRevealStings,
  stopRevealBed,
  stopRevealAudio,
} from "../audio/revealAudio";
import { SOUNDS } from "../game/sounds";
import type { RedactedPartyRoom } from "../game/partyTypes";
import type { PartyPlaying } from "../hooks/useParty";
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
import { Shape } from "./Shape";
import { seatColorFor } from "./partyShared";

// Party climax: frantic flipboard vote race (numbers churn + kit shapes burst
// from the digits), then the same staged grade reveal as VersusResult —
// count-up → category bars → Champion badge + confetti. Reduced motion skips
// straight to crowned.

interface PartyResultProps {
  room: RedactedPartyRoom;
  you: number | null;
  playing: PartyPlaying;
  playhead: number;
  revealedBeat: (seat: number) => { pattern: Pattern; kit: SoundId[] } | null;
  onPlayBeat: (seat: number) => void;
  onStop: () => void;
  onHome: () => void;
  onNewParty: () => void;
}

/** ms between each auto-judge category bar — matches VersusResult pacing. */
const BAR_REVEAL_MS = 280;

type RevealPhase = "drumroll" | "counting" | "grading" | "crowned";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Resolve which seats raced in the deciding heat (final, else last group). */
function finalistSeats(room: RedactedPartyRoom): number[] {
  const t = room.tournament;
  const n = room.players.length;
  const finalHeat =
    [...(t?.heats ?? [])].reverse().find((h) => h.stage === "final") ??
    t?.heats?.[t.heats.length - 1];
  if (finalHeat?.seats?.length) return finalHeat.seats;
  const fromStandings = t?.standings?.slice(0, Math.min(4, n)) ?? [];
  if (fromStandings.length >= 2) return fromStandings;
  return room.players.map((_, i) => i).slice(0, Math.min(4, n));
}

function realTalliesFor(
  room: RedactedPartyRoom,
  seats: number[],
): number[] {
  const t = room.tournament;
  const finalHeat =
    [...(t?.heats ?? [])].reverse().find((h) => h.stage === "final") ??
    t?.heats?.[t.heats.length - 1];
  return seats.map((seat, i) => {
    if (finalHeat?.tallies?.[i] !== undefined) return finalHeat.tallies[i]!;
    // No heat tallies on the wire — invent a spread that crowns the champ.
    const champ = t?.championSeat;
    if (champ === seat) return Math.max(3, seats.length);
    return Math.max(0, seats.length - 1 - i);
  });
}

export function PartyResult({
  room,
  you,
  playing,
  playhead,
  revealedBeat,
  onPlayBeat,
  onStop,
  onHome,
  onNewParty,
}: PartyResultProps) {
  const t = room.tournament;
  const n = room.players.length;
  const champion = t?.championSeat;
  const standings = t?.standings ?? (champion !== undefined ? [champion] : []);
  const youWon = you !== null && you === champion;

  const skip = prefersReducedMotion() || champion === undefined;
  const [phase, setPhase] = useState<RevealPhase>(() =>
    skip ? "crowned" : "drumroll",
  );
  const [barsRevealed, setBarsRevealed] = useState(() =>
    skip ? COMPONENT_ORDER.length : 0,
  );
  const [confettiDone, setConfettiDone] = useState(false);
  // Must be referentially stable: ResultConfetti keys its rAF simulation on
  // `onDone`, so a fresh closure each render restarts the fall from the top —
  // with polling (~2s) and the playhead ticking, the shapes never get anywhere
  // and read as frozen mid-air.
  const dismissConfetti = useCallback(() => setConfettiDone(true), []);
  /** Which standings row has its beat expanded (one at a time). */
  const [expanded, setExpanded] = useState<number | null>(null);

  const crowned = phase === "crowned";
  const gradingLive = phase === "counting" || phase === "grading" || crowned;

  // Feature: reveal audio — a quiet bed loops under the drumroll while the shapes
  // fly; the instant the churn ends we cut the bed and fire the win/loss sting
  // (so it lands as the score screen appears), then auto-advance. The drumroll
  // never shows the champion. Skippers fire the sting on mount; reduced-motion
  // stays silent.
  const stungRef = useRef(false);
  const fireSting = useCallback(() => {
    if (stungRef.current || prefersReducedMotion()) return;
    stungRef.current = true;
    stopRevealBed();
    playRevealSting(youWon ? "win" : "loss");
  }, [youWon]);

  // Churn ends → cut the bed, fire the sting, and auto-advance to the champion
  // score reveal. Fired from the drumroll lock, so there's no Next button and
  // the champion never shows on the churn screen.
  const continueFromDrumroll = useCallback(() => {
    fireSting();
    setPhase("counting");
  }, [fireSting]);

  useEffect(() => {
    if (!prefersReducedMotion()) preloadRevealStings();
  }, []);
  useEffect(() => {
    if (prefersReducedMotion() || skip) return;
    playRevealBed();
    return () => stopRevealAudio();
  }, [skip]);
  // Skippers mount straight at the crown — fire the sting once.
  useEffect(() => {
    if (skip) fireSting();
  }, [skip, fireSting]);

  // Stabilize drumroll props off tournament fields — room identity churns on
  // ~2s polls and would restart ScoreDrumroll mid-suspense.
  const seats = useMemo(() => finalistSeats(room), [t, room.players.length]);
  const realTallies = useMemo(() => realTalliesFor(room, seats), [t, seats]);
  const drumrollSides = useMemo((): ScoreDrumrollSide[] => {
    return seats.map((seat, i) => {
      const p = room.players[seat];
      return {
        key: seat,
        name: p?.name ?? "Player",
        isYou: you === seat,
        target: realTallies[i] ?? 0,
        beat: revealedBeat(seat),
      };
    });
  }, [seats, realTallies, room.players, you, revealedBeat]);

  const shapePool = useMemo((): ScoreDrumrollShape[] => {
    const pool: ScoreDrumrollShape[] = [];
    for (const seat of seats) {
      const kit =
        (room.kitMode === "shared" ? room.kit : room.players[seat]?.kit) ?? [];
      for (const id of kit) {
        const s = SOUNDS[id];
        if (s) pool.push({ kind: s.shape, color: `var(${s.colorVar})` });
      }
    }
    return pool;
  }, [seats, room.kitMode, room.kit, room.players]);

  const winnerBiasIndex = useMemo(() => {
    if (champion === undefined) return null;
    const idx = seats.indexOf(champion);
    return idx >= 0 ? idx : null;
  }, [champion, seats]);

  const championQuality =
    champion !== undefined ? room.players[champion]?.quality : undefined;
  const activeKeys = useMemo(
    () => (championQuality ? activeComponents(championQuality) : COMPONENT_ORDER),
    [championQuality],
  );

  const onCountDone = useCallback(() => {
    // First category lands with the phase flip so grading never idles on empty bars.
    setPhase("grading");
    setBarsRevealed(1);
  }, []);

  useEffect(() => {
    if (phase !== "grading") return;
    if (barsRevealed >= activeKeys.length) {
      setPhase("crowned");
      return;
    }
    const id = window.setTimeout(() => {
      setBarsRevealed((n) => n + 1);
    }, BAR_REVEAL_MS);
    return () => window.clearTimeout(id);
  }, [phase, barsRevealed, activeKeys.length]);

  const champName =
    champion !== undefined ? (room.players[champion]?.name ?? "Champion") : "…";
  const championBeat = champion !== undefined ? revealedBeat(champion) : null;
  const kitFor = (seat: number): SoundId[] =>
    (room.kitMode === "shared" ? room.kit : room.players[seat]?.kit) ?? [];

  /** Total votes a seat picked up across every heat. */
  const votesFor = (seat: number): number => {
    let total = 0;
    for (const heat of t?.heats ?? []) {
      const slot = heat.seats.indexOf(seat);
      if (slot >= 0) total += heat.tallies[slot] ?? 0;
    }
    return total;
  };

  const toggleRow = (seat: number) => {
    if (expanded === seat) {
      setExpanded(null);
      onStop();
      return;
    }
    setExpanded(seat);
    onPlayBeat(seat);
  };

  const headline =
    phase === "drumroll"
      ? "THE FINAL"
      : phase === "counting" || phase === "grading"
        ? "JUDGING"
        : youWon
          ? "YOU WIN"
          : `${champName} WINS`;

  const subline =
    phase === "drumroll"
      ? "Votes are coming in…"
      : phase === "counting" || phase === "grading"
        ? "Auto-judge is scoring the champion beat…"
        : "Voted the best beat in the party.";

  return (
    <section className="party-result" data-reveal={phase}>
      {crowned && !confettiDone && (
        <ResultConfetti
          // Feature: multiplayer dense — match ScoreDrumroll spray density.
          accuracy={youWon ? 100 : 90}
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
          chipLabel="Final heat"
          statusLabel="Counting votes"
          onLock={continueFromDrumroll}
        />
      )}

      {gradingLive && champion !== undefined && (
        <div
          className={`panel versus-result__side party-champion${
            crowned ? " versus-result__side--winner" : ""
          }${!skip ? " versus-result__side--reveal" : ""}`}
        >
          <div className="panel__head versus-result__head">
            <span className="label versus-result__name">
              {champName}
              {you === champion ? " (you)" : ""}
              {crowned && (
                <span className="versus-result__badge">Champion</span>
              )}
            </span>
            <button
              type="button"
              className={`btn btn--sm${playing === champion ? " btn--primary" : " btn--ghost"}`}
              disabled={!championBeat}
              onClick={
                playing === champion ? onStop : () => onPlayBeat(champion)
              }
            >
              {playing === champion ? "■ Stop" : "▶ Play the winner"}
            </button>
          </div>

          {championQuality && (
            <AlgoScore
              total={championQuality.total}
              delay={250}
              onDone={phase === "counting" ? onCountDone : undefined}
            />
          )}

          {championBeat && (
            <BeatGrid
              kit={championBeat.kit}
              pattern={championBeat.pattern}
              steps={room.steps}
              playhead={playing === champion ? playhead : -1}
            />
          )}

          {championQuality && (
            <BreakdownBars
              breakdown={championQuality}
              revealedCount={
                crowned || phase === "grading" || skip ? barsRevealed : 0
              }
            />
          )}
        </div>
      )}

      {/* No quality breakdown → still advance past counting so we don't stall. */}
      {phase === "counting" && !championQuality && (
        <CountSkip onSkip={onCountDone} />
      )}

      {crowned && standings.length > 0 && (
        <div className="panel party-standings">
          <div className="panel__head">
            <span className="label">Final standings</span>
          </div>
          <ol className="party-standings__list">
            {standings.map((seat, rank) => {
              const p = room.players[seat];
              const q = p?.quality?.total;
              const beat = revealedBeat(seat);
              const isOpen = expanded === seat;
              const votes = votesFor(seat);
              const isChamp = seat === champion;
              return (
                <li
                  className={`party-standings__row${isOpen ? " party-standings__row--open" : ""}${
                    isChamp ? " party-standings__row--champ" : ""
                  }`}
                  key={seat}
                  style={{ ["--seat-color" as string]: seatColorFor(seat, n) }}
                >
                  <div className="party-standings__main">
                    <span
                      className={`party-standings__rank${isChamp ? " party-standings__rank--champ" : ""}`}
                    >
                      {String(rank + 1).padStart(2, "0")}
                    </span>
                    <span className="party-picks__swatch" aria-hidden="true" />
                    <span className="party-standings__name">
                      {p?.name ?? "Player"}
                      {p?.you ? " (you)" : ""}
                    </span>
                    <span className="party-standings__votes">
                      {votes} vote{votes === 1 ? "" : "s"}
                    </span>
                    <span className="party-standings__kit" aria-hidden="true">
                      {kitFor(seat)
                        .slice(0, 6)
                        .map((id) => (
                          <Shape
                            key={id}
                            kind={SOUNDS[id].shape}
                            color={`var(${SOUNDS[id].colorVar})`}
                          />
                        ))}
                    </span>
                    {q !== undefined && (
                      <span className="party-standings__score">
                        {Math.round(q)}
                      </span>
                    )}
                    <button
                      type="button"
                      className={`btn btn--sm${isOpen ? " btn--primary" : " btn--ghost"}`}
                      disabled={!beat}
                      aria-expanded={isOpen}
                      aria-label={`${isOpen ? "Hide" : "Play"} ${p?.name ?? "this player"}'s beat`}
                      onClick={() => toggleRow(seat)}
                    >
                      {isOpen ? "■" : "▶"}
                    </button>
                  </div>
                  {isOpen && beat && (
                    <div className="party-standings__beat">
                      <BeatGrid
                        kit={beat.kit}
                        pattern={beat.pattern}
                        steps={room.steps}
                        playhead={playing === seat ? playhead : -1}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {crowned && <ScoringLegend />}

      {/* Defer Menu / New party until crowned so the climax isn't undercut. */}
      {crowned && (
        <div className="versus-result__actions">
          <button type="button" className="btn" onClick={onHome}>
            Menu
          </button>
          <button type="button" className="btn btn--primary" onClick={onNewParty}>
            New party ▸
          </button>
        </div>
      )}
    </section>
  );
}

/** Tiny helper: if the champ has no quality payload, don't stall on counting. */
function CountSkip({ onSkip }: { onSkip: () => void }) {
  useEffect(() => {
    const id = window.setTimeout(onSkip, 200);
    return () => window.clearTimeout(id);
  }, [onSkip]);
  return null;
}
