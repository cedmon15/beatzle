import { useLayoutEffect, useRef } from "react";
import type { ShapeKind } from "../types";
import { Shape } from "./Shape";

// Clear animation overlay: ghost shapes drop with gravity and bounce only when
// they hit a viewport edge. Physics runs in rAF — no CSS slide keyframes.

export interface ClearParticle {
  id: string;
  x: number;
  y: number;
  size: number;
  kind: ShapeKind;
  color: string;
  /** Initial horizontal velocity (px/s). */
  vx: number;
  /** Initial vertical velocity (px/s); negative = upward pop. */
  vy: number;
  rot: number;
  /** Spin speed (deg/s). */
  rotVel: number;
  /** ms before this particle starts simulating. */
  delay: number;
}

interface ClearBurstProps {
  particles: ClearParticle[];
  onDone: () => void;
}

const GRAVITY = 2400;
const RESTITUTION = 0.62;
const FRICTION = 0.93;
const MAX_MS = 2800;

interface SimBody extends ClearParticle {
  simX: number;
  simY: number;
  simRot: number;
  opacity: number;
  /** Feature: submit jank — stop style writes once fully faded. */
  dead: boolean;
}

export function ClearBurst({ particles, onDone }: ClearBurstProps) {
  const refs = useRef(new Map<string, HTMLDivElement>());
  // Ref-stable completion callback: parents render bursts from a list with
  // inline closures, and re-render constantly while a loop plays. The sim must
  // key off its (stable) particles only — never restart mid-flight.
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useLayoutEffect(() => {
    const bodies: SimBody[] = particles.map((p) => ({
      ...p,
      simX: p.x,
      simY: p.y,
      simRot: p.rot,
      opacity: 1,
      dead: false,
    }));

    let start = performance.now();
    let last = start;
    let raf = 0;

    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.032);
      last = now;
      const elapsed = now - start;
      const w = window.innerWidth;
      const h = window.innerHeight;

      for (const b of bodies) {
        if (b.dead || elapsed < b.delay) continue;

        b.vy += GRAVITY * dt;
        b.simX += b.vx * dt;
        b.simY += b.vy * dt;
        b.simRot += b.rotVel * dt;

        // Bounce only on viewport edges — not mid-air.
        if (b.simX < 0) {
          b.simX = 0;
          b.vx = Math.abs(b.vx) * RESTITUTION;
        } else if (b.simX + b.size > w) {
          b.simX = w - b.size;
          b.vx = -Math.abs(b.vx) * RESTITUTION;
        }

        if (b.simY < 0) {
          b.simY = 0;
          b.vy = Math.abs(b.vy) * RESTITUTION;
        } else if (b.simY + b.size > h) {
          b.simY = h - b.size;
          if (Math.abs(b.vy) > 40) {
            b.vy = -Math.abs(b.vy) * RESTITUTION;
            b.vx *= FRICTION;
          } else {
            // Settle on the floor instead of micro-bouncing forever.
            b.vy = 0;
            b.vx *= 0.88;
          }
        }

        const el = refs.current.get(b.id);
        if (!el) continue;

        // One compositor-friendly transform (same look as left/top + rotate).
        el.style.transform = `translate(${b.simX}px, ${b.simY}px) rotate(${b.simRot}deg)`;

        // Fade shapes that have fallen off-screen, and everything as the sim
        // winds down so settled shapes dissolve instead of blinking away.
        if (
          b.simY > h + 30 ||
          b.simX < -b.size - 20 ||
          b.simX > w + 20 ||
          elapsed > MAX_MS - 300
        ) {
          const next = Math.max(0, b.opacity - dt * 3.5);
          if (next !== b.opacity) {
            b.opacity = next;
            el.style.opacity = String(b.opacity);
          }
          if (b.opacity <= 0) b.dead = true;
        }
      }

      if (elapsed < MAX_MS) {
        raf = requestAnimationFrame(tick);
      } else {
        onDoneRef.current();
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [particles]);

  return (
    <div className="clear-burst" aria-hidden="true">
      {particles.map((p) => (
        <div
          key={p.id}
          ref={(el) => {
            if (el) refs.current.set(p.id, el);
            else refs.current.delete(p.id);
          }}
          className="clear-burst__particle"
          style={{
            // Origin at 0,0 — sim drives position via translate (see tick).
            width: p.size,
            height: p.size,
            transform: `translate(${p.x}px, ${p.y}px) rotate(${p.rot}deg)`,
          }}
        >
          <Shape kind={p.kind} color={p.color} className="clear-burst__shape" />
        </div>
      ))}
    </div>
  );
}
