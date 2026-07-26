import { useLayoutEffect, useMemo, useRef } from "react";
import type { ShapeKind } from "../types";
import { SOUNDS } from "../game/sounds";
// Same pool as the home hero kit row and the result confetti — the
// versus-expansion voices are versus-only and shouldn't appear on the daily card.
import { SINGLE_PLAYER_SOUND_IDS } from "../game/soundIds";
import { Shape } from "./Shape";

// Daily streak badge: the current streak number with kit shapes orbiting it in
// real 3D. Longer streak = more shapes moving faster, both saturating at
// MAX_ORBIT_STREAK so a 60-day run doesn't turn into a blender.
//
// The 3D is genuine, not a painted-on ellipse: the stage is transform-style:
// preserve-3d and the number sits in it at translateZ(0), so the browser
// depth-sorts them and shapes physically pass behind and in front of the digits.
// Perspective on the wrapper handles the near/far scaling for free.

/** Streak at which both shape count and orbit speed max out. */
const MAX_ORBIT_STREAK = 15;
/** Orbit angular velocity (rad/s) at streak 1 and at MAX_ORBIT_STREAK. */
const MIN_SPEED = 0.9;
const MAX_SPEED = 3.2;
/** Per-shape tumble multiplier over the same range — a long streak whirls, not just circles. */
const MIN_SPIN = 1;
const MAX_SPIN = 3.5;

const ORBIT_POOL: ReadonlyArray<{ kind: ShapeKind; color: string }> =
  SINGLE_PLAYER_SOUND_IDS.map((id) => ({
    kind: SOUNDS[id].shape,
    color: `var(${SOUNDS[id].colorVar})`,
  }));

interface OrbitPiece {
  id: number;
  kind: ShapeKind;
  color: string;
  /** Rendered size in px at z = 0; perspective scales it with depth. */
  size: number;
  /** Ellipse radii as a fraction of the stage radius. */
  rx: number;
  ry: number;
  /** Starting angle (rad) and per-piece speed jitter (multiplier). */
  phase: number;
  speedMul: number;
  /** Orbital-plane tilt about X and yaw about Y (rad) — these create the depth. */
  tilt: number;
  yaw: number;
  spin: number;
  spinVel: number;
}

function makePieces(count: number): OrbitPiece[] {
  const pieces: OrbitPiece[] = [];
  for (let i = 0; i < count; i++) {
    // Deal the pool out in order so a long streak shows the whole kit rather
    // than a random handful, and spread phases evenly so nothing clumps.
    const pick = ORBIT_POOL[i % ORBIT_POOL.length];
    pieces.push({
      id: i,
      kind: pick.kind,
      color: pick.color,
      size: 11 + Math.random() * 7,
      rx: 0.78 + Math.random() * 0.22,
      ry: 0.6 + Math.random() * 0.3,
      phase: (i / count) * Math.PI * 2 + Math.random() * 0.6,
      speedMul: 0.8 + Math.random() * 0.45,
      // Tilt away from 0 and PI/2 so orbits read as rings in space, not as flat
      // circles (tilt 0) or edge-on lines (tilt PI/2).
      tilt: 0.35 + Math.random() * 0.75,
      yaw: Math.random() * Math.PI * 2,
      spin: Math.random() * 360,
      spinVel: (Math.random() - 0.5) * 90,
    });
  }
  return pieces;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface StreakBadgeProps {
  /** Current streak (drives shape count and speed). */
  current: number;
}

export function StreakBadge({ current }: StreakBadgeProps) {
  const reduced = prefersReducedMotion();
  const shapeCount = Math.min(Math.max(current, 0), MAX_ORBIT_STREAK);
  // Deps are a plain number, so re-renders (countdown ticks, rollovers) never
  // rebuild the pieces and restart the simulation mid-orbit.
  const pieces = useMemo(() => makePieces(shapeCount), [shapeCount]);

  const stageRef = useRef<HTMLSpanElement>(null);
  const refs = useRef(new Map<number, HTMLSpanElement>());

  useLayoutEffect(() => {
    if (pieces.length === 0) return;
    const stage = stageRef.current;
    if (!stage) return;

    // Measure once: the same simulation serves the desktop and phone badge
    // sizes without duplicating the CSS breakpoint in JS.
    const radius = stage.getBoundingClientRect().width / 2;
    if (radius <= 0) return;

    const t = shapeCount / MAX_ORBIT_STREAK;
    const speed = MIN_SPEED + t * (MAX_SPEED - MIN_SPEED);
    const spinScale = MIN_SPIN + t * (MAX_SPIN - MIN_SPIN);

    const draw = (elapsed: number) => {
      for (const p of pieces) {
        const el = refs.current.get(p.id);
        if (!el) continue;

        const a = p.phase + elapsed * speed * p.speedMul;
        const px = Math.cos(a) * p.rx * radius;
        const py = Math.sin(a) * p.ry * radius;
        // Tilt the orbital plane about X — this is what splits the circle into
        // screen-Y and depth-Z instead of a flat 2D ring.
        const y = py * Math.cos(p.tilt);
        const zTilt = py * Math.sin(p.tilt);
        // Then yaw about Y so each piece rides its own plane.
        const x = px * Math.cos(p.yaw) + zTilt * Math.sin(p.yaw);
        const z = -px * Math.sin(p.yaw) + zTilt * Math.cos(p.yaw);
        const spin = p.spin + elapsed * p.spinVel * spinScale;

        el.style.transform = `translate3d(${x}px, ${y}px, ${z}px) rotate(${spin}deg)`;
        // Depth haze on top of the perspective scaling. The far end fades most
        // of the way out — a shallow fade left background shapes reading as
        // solid clutter around the number rather than as distance.
        el.style.opacity = String(0.18 + 0.82 * ((z + radius) / (2 * radius)));
      }
    };

    if (reduced) {
      // Static ring, no animation loop at all. The global CSS reduced-motion
      // kill-switch only stops CSS animations — it can't stop a rAF loop.
      draw(0);
      return;
    }

    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      draw((now - start) / 1000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pieces, shapeCount, reduced]);

  return (
    <span className="streak-badge">
      <span className="streak-badge__orbit">
        <span className="streak-badge__stage" ref={stageRef}>
          {pieces.map((p) => (
            <span
              key={p.id}
              ref={(el) => {
                if (el) refs.current.set(p.id, el);
                else refs.current.delete(p.id);
              }}
              className="streak-badge__piece"
              style={{ width: p.size, height: p.size, margin: -p.size / 2 }}
            >
              <Shape
                kind={p.kind}
                color={p.color}
                className="streak-badge__shape"
              />
            </span>
          ))}
          {/* Streaks are uncapped (only the shape count and speed stop at
              MAX_ORBIT_STREAK), so the type has to shrink as digits accumulate
              or a 3-figure run spills out of the orbit and past the card edge.
              Saturates at 4 so a 5-digit streak reuses the smallest size. */}
          <span
            className="streak-badge__count"
            data-digits={Math.min(String(Math.max(0, current)).length, 4)}
          >
            {current}
          </span>
        </span>
      </span>
      <span className="streak-badge__label">Streak</span>
      {current === 0 && (
        <span className="streak-badge__hint">Match 90%+ to start one</span>
      )}
    </span>
  );
}
