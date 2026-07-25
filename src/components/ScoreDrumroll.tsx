import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Pattern, ShapeKind, SoundId } from "../types";
import { BeatGrid } from "./BeatPanel";
import { Shape } from "./Shape";

// Feature: shared score drumroll — frantic flipboard numbers with kit shapes
// bursting from the digits, then lock onto real targets before the parent
// advances (party final-heat votes, versus vote tallies / 0–100 quality).
// Reuses `.party-drumroll*` CSS; reduced-motion callers never mount this.

/** How long the drumroll runs before meters lock. */
const DRUMROLL_MS = 10200;
/** Last stretch: numbers snap to real targets and the lead locks. */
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

export interface ScoreDrumrollSide {
  key: string | number;
  name: string;
  isYou: boolean;
  /** Final number the flipboard locks onto (votes or 0–100 quality). */
  target: number;
  beat: { pattern: Pattern; kit: SoundId[] } | null;
}

export interface ScoreDrumrollShape {
  kind: ShapeKind;
  color: string;
}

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

/** Matches `.party-drumroll` phone breakpoint — shorter bounce life. */
function isPhoneViewport(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(max-width: 559px)").matches
  );
}

export interface ScoreDrumrollProps {
  sides: ScoreDrumrollSide[];
  steps: number;
  shapePool: ScoreDrumrollShape[];
  /** Side index that gets a mild upward bias while churning (winner seat). */
  winnerBiasIndex?: number | null;
  chipLabel: string;
  statusLabel: string;
  /** Fires once when meters snap to real targets (last beat of the drumroll). */
  onLock?: () => void;
  /** User advances past the locked beat into the next reveal phase. */
  onContinue?: () => void;
}

/**
 * Feature: score drumroll — mode-agnostic flipboard + shape spray used by
 * PartyResult (final-heat votes) and VersusResult (votes or quality totals).
 */
export function ScoreDrumroll({
  sides,
  steps,
  shapePool,
  winnerBiasIndex = null,
  chipLabel,
  statusLabel,
  onLock,
  onContinue,
}: ScoreDrumrollProps) {
  // Stabilize targets off a joined key — parent room identity churns on polls
  // and would restart the drumroll rAF mid-suspense.
  const sideKey = sides.map((s) => `${s.key}:${s.target}`).join("|");
  const targets = useMemo(
    () => sideKey.split("|").map((pair) => Number(pair.split(":")[1] ?? 0)),
    [sideKey],
  );
  const sideCount = sides.length;
  const maxReal = Math.max(1, ...targets);
  // Wide churn band so digits actually spin (real vote finals are often 3–1).
  const churnMax = Math.max(12, maxReal * 3);

  const [shown, setShown] = useState<number[]>(() => sides.map(() => 0));
  const [leader, setLeader] = useState<number | null>(null);
  const [locked, setLocked] = useState(false);
  const [pieces, setPieces] = useState<BurstPiece[]>([]);
  const startRef = useRef(performance.now());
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
      // Feature: drumroll phone — same spray density, shorter life so pieces
      // don't pile up over stacked cards.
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
          // Feature: drumroll piece life — bounce, then fade out (slots free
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
          // Feature: drumroll lock — snap to real targets + denser burst so
          // the flipboard resolves into the actual result.
          setShown(targets);
          const top = Math.max(...targets);
          setLeader(targets.indexOf(top));
          setLocked(true);
          for (let i = 0; i < sideCount; i++) spawnBurst(i, 10, now);
        }
        return;
      }

      if (now - lastFlip >= FLIP_MS) {
        lastFlip = now;
        flipCount.current += 1;
        const tNorm = elapsed / lockAt;
        // Inflated churn early → ease toward real targets late.
        const next = targets.map((target, i) => {
          const noise =
            (Math.sin(elapsed * 0.028 + i * 2.3) * 0.5 + 0.5) * churnMax;
          const wave = Math.sin(elapsed * 0.011 + i * 1.7) * churnMax * 0.45;
          const champBias =
            i === winnerBiasIndex ? tNorm * churnMax * 0.2 : 0;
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
          for (let i = 0; i < sideCount; i++) spawnBurst(i, 3, now);
        }
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [targets, sideCount, winnerBiasIndex, churnMax, spawnBurst]);

  // Tell the parent when meters lock so the headline can flip to "{name} WINS".
  useEffect(() => {
    if (locked) onLock?.();
  }, [locked, onLock]);

  return (
    <div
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
          where status was so the board doesn't jump. */}
      <div className="party-drumroll__meta">
        <span className="party-drumroll__chip" aria-hidden="true">
          {chipLabel}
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
            {statusLabel}
          </span>
        )}
      </div>

      {/* Side-by-side beats — same duel chrome as VersusResult. */}
      <div
        className="versus-duel party-drumroll__board"
        style={{ ["--cols" as string]: sideCount }}
        aria-hidden="true"
      >
        {sides.map((side, i) => {
          const isLead = leader === i;
          const value = shown[i] ?? 0;
          return (
            <div
              key={side.key}
              className={`panel versus-duel__side party-drumroll__col${
                isLead ? " party-drumroll__col--lead" : ""
              }`}
            >
              <div className="panel__head party-drumroll__head">
                <span className="party-drumroll__name">
                  {side.name}
                  {side.isYou ? " (you)" : ""}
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
                  <span key={value} className="party-drumroll__count">
                    {value}
                  </span>
                </span>
              </div>

              {side.beat ? (
                <BeatGrid
                  kit={side.beat.kit}
                  pattern={side.beat.pattern}
                  steps={steps}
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
