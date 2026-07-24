import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Pattern, ShapeKind, SoundId } from "../types";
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

/** How long the final-heat drumroll runs before grading starts. */
const DRUMROLL_MS = 5200;
/** Last stretch: tallies snap to real votes and the lead locks. */
const LOCK_MS = 1100;
/** Frantic flipboard cadence — digits remount every tick for the pop. */
const FLIP_MS = 48;
/** Live piece ceiling so phones stay smooth. */
const MAX_BURST_PIECES = 220;
/** How long a shape bounces before fading out (ms). */
const BOUNCE_LIFE_MIN_MS = 5500;
const BOUNCE_LIFE_MAX_MS = 8000;
/** Fade window at the end of bounce life. */
const BOUNCE_FADE_MS = 500;
/** Spawn from digits every N flipboard ticks (not every tick). */
const SPAWN_EVERY_N_FLIPS = 3;
/** Phone: same spawn density as desktop, but shorter bounce so the screen clears. */
const BOUNCE_LIFE_MIN_MS_PHONE = 2200;
const BOUNCE_LIFE_MAX_MS_PHONE = 3500;
const BURST_GRAVITY = 980;
const BURST_RESTITUTION = 0.82;
const BURST_FRICTION = 0.98;
/** ms between each robo-judge category bar — matches VersusResult pacing. */
const BAR_REVEAL_MS = 280;

interface BurstPiece {
  id: number;
  kind: ShapeKind;
  color: string;
  size: number;
  /** Position in viewport px (burst layer is position:fixed). */
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  rotVel: number;
  /** performance.now() when this piece left a digit. */
  born: number;
  /** Total bounce lifetime before fade-out (ms). */
  life: number;
}

type RevealPhase = "drumroll" | "counting" | "grading" | "crowned";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Matches `.party-drumroll` phone breakpoint — fewer shapes, stacked cards. */
function isPhoneViewport(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(max-width: 559px)").matches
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

/**
 * Feature: party champion vote-churn — frantic flipboard tallies with kit
 * shapes bursting out of the digits, then lock onto the real final-heat votes
 * before handing off to the staged grade reveal. Only mounted during the
 * drumroll phase; reduced-motion callers never see this.
 */
function FinalHeatDrumroll({
  room,
  you,
  revealedBeat,
  onLock,
  onContinue,
}: {
  room: RedactedPartyRoom;
  you: number | null;
  revealedBeat: (seat: number) => { pattern: Pattern; kit: SoundId[] } | null;
  /** Fires once when meters snap to real tallies (last beat of the drumroll). */
  onLock?: () => void;
  /** User advances past the locked final-vote beat into JUDGING. */
  onContinue?: () => void;
}) {
  const t = room.tournament;
  // Stabilize off tournament fields — room identity churns on ~2s polls and
  // would restart the drumroll rAF mid-suspense.
  const seats = useMemo(() => finalistSeats(room), [t, room.players.length]);
  const realTallies = useMemo(
    () => realTalliesFor(room, seats),
    [t, seats],
  );
  const maxReal = Math.max(1, ...realTallies);
  // Wide churn band so digits actually spin (real finals are often 3–1).
  const churnMax = Math.max(12, maxReal * 3);

  const shapePool = useMemo(() => {
    const pool: { kind: ShapeKind; color: string }[] = [];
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

  const [shown, setShown] = useState<number[]>(() => seats.map(() => 0));
  const [leader, setLeader] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);
  const [pieces, setPieces] = useState<BurstPiece[]>([]);
  const startRef = useRef(performance.now());
  const boardRef = useRef<HTMLDivElement>(null);
  const countRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const pieceEls = useRef(new Map<number, HTMLSpanElement>());
  const piecesSim = useRef<BurstPiece[]>([]);
  const nextPieceId = useRef(0);
  const lockedRef = useRef(false);
  const flipCount = useRef(0);

  const spawnBurst = useCallback(
    (colIndex: number, count: number, now: number) => {
      if (shapePool.length === 0) return;
      const countEl = countRefs.current[colIndex];
      if (!countEl) return;
      // Spawn in viewport coords so pieces can bounce around the whole screen.
      const cr = countEl.getBoundingClientRect();
      const ox = cr.left + cr.width / 2;
      const oy = cr.top + cr.height / 2;

      const roomLeft = MAX_BURST_PIECES - piecesSim.current.length;
      if (roomLeft <= 0) return;
      const n = Math.min(count, roomLeft);

      const spawned: BurstPiece[] = [];
      // Feature: party climax phone — same spray density, shorter life so pieces
      // don't pile up over the stacked cards.
      const phone = isPhoneViewport();
      const lifeMin = phone ? BOUNCE_LIFE_MIN_MS_PHONE : BOUNCE_LIFE_MIN_MS;
      const lifeMax = phone ? BOUNCE_LIFE_MAX_MS_PHONE : BOUNCE_LIFE_MAX_MS;
      for (let i = 0; i < n; i++) {
        const pick = shapePool[(nextPieceId.current + i) % shapePool.length]!;
        const angle = Math.random() * Math.PI * 2;
        const speed = 360 + Math.random() * 520;
        const size = 16 + Math.floor(Math.random() * 16);
        spawned.push({
          id: nextPieceId.current++,
          kind: pick.kind,
          color: pick.color,
          size,
          x: ox - size / 2,
          y: oy - size / 2,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 260,
          rot: Math.random() * 360,
          rotVel: (Math.random() - 0.5) * 720,
          born: now,
          // Feature: party vote-churn life — bounce, then fade out (slots free
          // for the next spray from the churning digits).
          life: lifeMin + Math.random() * (lifeMax - lifeMin),
        });
      }
      piecesSim.current = [...piecesSim.current, ...spawned];
      setPieces(piecesSim.current.slice());
    },
    [shapePool],
  );

  // Physics loop — bounce off viewport edges, then fade out and remove.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.032);
      last = now;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const live: BurstPiece[] = [];
      for (const p of piecesSim.current) {
        const age = now - p.born;
        if (age >= p.life) {
          pieceEls.current.delete(p.id);
          continue;
        }

        p.vy += BURST_GRAVITY * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.rotVel * dt;

        // Bounce on viewport edges — pieces ricochet around the screen.
        if (p.x < 0) {
          p.x = 0;
          p.vx = Math.abs(p.vx) * BURST_RESTITUTION;
        } else if (p.x + p.size > w) {
          p.x = w - p.size;
          p.vx = -Math.abs(p.vx) * BURST_RESTITUTION;
        }
        if (p.y < 0) {
          p.y = 0;
          p.vy = Math.abs(p.vy) * BURST_RESTITUTION;
        } else if (p.y + p.size > h) {
          p.y = h - p.size;
          if (Math.abs(p.vy) > 40) {
            p.vy = -Math.abs(p.vy) * BURST_RESTITUTION;
            p.vx *= BURST_FRICTION;
          } else {
            // Nudge off the floor so pieces keep bouncing instead of settling.
            p.vy = -(80 + Math.random() * 120);
            p.vx *= 0.95;
          }
        }

        const el = pieceEls.current.get(p.id);
        if (el) {
          const remaining = p.life - age;
          const fade =
            remaining < BOUNCE_FADE_MS
              ? Math.max(0, remaining / BOUNCE_FADE_MS)
              : 1;
          el.style.transform = `translate(${p.x}px, ${p.y}px) rotate(${p.rot}deg)`;
          el.style.opacity = String(fade);
        }
        live.push(p);
      }
      if (live.length !== piecesSim.current.length) {
        piecesSim.current = live;
        setPieces(live);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    startRef.current = performance.now();
    lockedRef.current = false;
    flipCount.current = 0;
    let raf = 0;
    let lastFlip = 0;

    const tick = (now: number) => {
      const elapsed = now - startRef.current;
      const lockAt = DRUMROLL_MS - LOCK_MS;

      if (elapsed >= lockAt) {
        if (!lockedRef.current) {
          lockedRef.current = true;
          // Feature: party vote-churn lock — snap to real votes + denser burst
          // so the flipboard resolves into the actual heat result.
          setShown(realTallies);
          const top = Math.max(...realTallies);
          setLeader(realTallies.indexOf(top));
          setLocked(true);
          seats.forEach((_, i) => spawnBurst(i, 10, now));
        }
        return;
      }

      if (now - lastFlip >= FLIP_MS) {
        lastFlip = now;
        flipCount.current += 1;
        const tNorm = elapsed / lockAt;
        // Inflated churn early → ease toward real tallies late.
        const next = seats.map((seat, i) => {
          const target = realTallies[i] ?? 0;
          const noise =
            (Math.sin(elapsed * 0.028 + i * 2.3) * 0.5 + 0.5) * churnMax;
          const wave = Math.sin(elapsed * 0.011 + i * 1.7) * churnMax * 0.45;
          const champBias =
            seat === t?.championSeat ? tNorm * churnMax * 0.2 : 0;
          const raw =
            noise * (1 - tNorm * 0.65) +
            wave * (0.5 - tNorm * 0.35) +
            target * (tNorm * 0.85) +
            champBias;
          return Math.max(0, Math.round(raw));
        });
        setShown(next);
        const top = Math.max(...next);
        const leaders = next
          .map((v, i) => (v === top ? i : -1))
          .filter((i) => i >= 0);
        setLeader(
          leaders.length === 0
            ? null
            : leaders[Math.floor(elapsed / 280) % leaders.length]!,
        );
        // Spray from digits on a slower cadence so each shape gets bounce time.
        if (flipCount.current % SPAWN_EVERY_N_FLIPS === 0) {
          seats.forEach((_, i) => spawnBurst(i, 3, now));
        }
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [seats, realTallies, t?.championSeat, churnMax, spawnBurst]);

  // Tell the parent when meters lock so the headline can flip to "{name} WINS".
  useEffect(() => {
    if (locked) onLock?.();
  }, [locked, onLock]);

  return (
    <div
      ref={boardRef}
      className={`party-drumroll${locked ? " party-drumroll--locked" : ""}`}
    >
      {/* Portal to body so a transform on the locked card (or any ancestor)
          can't trap position:fixed and clip shapes to the white panel. */}
      {typeof document !== "undefined" &&
        createPortal(
          <div className="party-drumroll__burst" aria-hidden="true">
            {pieces.map((p) => (
              <span
                key={p.id}
                ref={(el) => {
                  if (el) pieceEls.current.set(p.id, el);
                  else pieceEls.current.delete(p.id);
                }}
                className="party-drumroll__piece"
                style={{
                  width: p.size,
                  height: p.size,
                  transform: `translate(${p.x}px, ${p.y}px) rotate(${p.rot}deg)`,
                }}
              >
                <Shape kind={p.kind} color={p.color} />
              </span>
            ))}
          </div>,
          document.body,
        )}

      {/* Chip left; during churn a quiet status, after lock the Next CTA sits
          where "Locked" used to be so the board doesn't jump. */}
      <div className="party-drumroll__meta">
        <span className="party-drumroll__chip" aria-hidden="true">
          Final heat
        </span>
        {locked && onContinue ? (
          <button
            type="button"
            className="btn btn--primary"
            onClick={onContinue}
          >
            Next ▸
          </button>
        ) : (
          <span className="party-drumroll__status" aria-hidden="true">
            Counting votes
          </span>
        )}
      </div>

      {/* Side-by-side finalist beats — same duel chrome as VersusResult. */}
      <div
        className="versus-duel party-drumroll__board"
        style={{ ["--cols" as string]: seats.length }}
        aria-hidden="true"
      >
        {seats.map((seat, i) => {
          const p = room.players[seat];
          const isLead = leader === i;
          const votes = shown[i] ?? 0;
          const beat = revealedBeat(seat);
          return (
            <div
              key={seat}
              className={`panel versus-duel__side party-drumroll__col${
                isLead ? " party-drumroll__col--lead" : ""
              }`}
            >
              <div className="panel__head party-drumroll__head">
                <span className="party-drumroll__name">
                  {p?.name ?? "Player"}
                  {you === seat ? " (you)" : ""}
                </span>
              </div>

              {/* Bare tally digit above the grid — no "votes"/"leading" chrome. */}
              <div className="party-drumroll__vote">
                <span
                  className="party-drumroll__count-wrap"
                  ref={(el) => {
                    countRefs.current[i] = el;
                  }}
                >
                  <span key={votes} className="party-drumroll__count">
                    {votes}
                  </span>
                </span>
              </div>

              {beat ? (
                <BeatGrid
                  kit={beat.kit}
                  pattern={beat.pattern}
                  steps={room.steps}
                  playhead={-1}
                />
              ) : (
                <div className="versus-result__empty">
                  <p>No beat was submitted.</p>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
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
  /** Drumroll meters locked onto real tallies — headline flips before grading. */
  const [heatLocked, setHeatLocked] = useState(false);
  // Must be referentially stable: ResultConfetti keys its rAF simulation on
  // `onDone`, so a fresh closure each render restarts the fall from the top —
  // with polling (~2s) and the playhead ticking, the shapes never get anywhere
  // and read as frozen mid-air.
  const dismissConfetti = useCallback(() => setConfettiDone(true), []);
  const onHeatLock = useCallback(() => setHeatLocked(true), []);
  const continueFromDrumroll = useCallback(() => setPhase("counting"), []);
  /** Which standings row has its beat expanded (one at a time). */
  const [expanded, setExpanded] = useState<number | null>(null);

  const crowned = phase === "crowned";
  const gradingLive = phase === "counting" || phase === "grading" || crowned;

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
      ? heatLocked
        ? `${champName} WINS`
        : "THE FINAL"
      : phase === "counting" || phase === "grading"
        ? "JUDGING"
        : youWon
          ? "YOU WIN"
          : `${champName} WINS`;

  const subline =
    phase === "drumroll"
      ? heatLocked
        ? "Final votes are in — hit Next to score the champion."
        : "Votes are coming in…"
      : phase === "counting" || phase === "grading"
        ? "Robo-judge is scoring the champion beat…"
        : "Voted the best beat in the party.";

  return (
    <section className="party-result" data-reveal={phase}>
      {crowned && !confettiDone && (
        <ResultConfetti accuracy={youWon ? 100 : 90} onDone={dismissConfetti} />
      )}

      <div className="versus-result__headline party-result__headline">
        <b className={heatLocked && phase === "drumroll" ? "party-result__headline--lock" : undefined}>
          {headline}.
        </b>
        <span>{subline}</span>
      </div>

      {phase === "drumroll" && (
        <FinalHeatDrumroll
          room={room}
          you={you}
          revealedBeat={revealedBeat}
          onLock={onHeatLock}
          onContinue={continueFromDrumroll}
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
