import { useLayoutEffect, useMemo, useRef } from "react";
import type { ShapeKind } from "../types";
import { Shape } from "./Shape";

// Celebration burst for the daily result reveal. Game shapes rain from the top
// of the viewport, flutter down with a sine sway, spin, and fade off the bottom.
// Modeled on ClearBurst's rAF simulator but tuned as falling streamers (no edge
// bounce). Piece count is supplied by the caller (scaled to the score), so a
// weak result gets few/none and a perfect run gets a full shower.

// Bright shape+color pairs drawn from the kit's visual identity (tokens.css).
const CONFETTI_KINDS: ReadonlyArray<{ kind: ShapeKind; colorVar: string }> = [
  { kind: "circle", colorVar: "--c-bass" },
  { kind: "square", colorVar: "--c-snare" },
  { kind: "triangle", colorVar: "--c-hat" },
  { kind: "diamond", colorVar: "--c-clap" },
  { kind: "hexagon", colorVar: "--c-tom" },
  { kind: "star", colorVar: "--c-openhat" },
  { kind: "cross", colorVar: "--c-rim" },
  { kind: "burst", colorVar: "--c-crash" },
  { kind: "heart", colorVar: "--c-pluck" },
  { kind: "bolt", colorVar: "--c-lead" },
];

interface ConfettiPiece {
  id: number;
  x: number;
  size: number;
  kind: ShapeKind;
  color: string;
  vx: number;
  vy: number;
  rot: number;
  rotVel: number;
  /** ms before this piece starts falling (staggered rain). */
  delay: number;
  /** Horizontal sway amplitude (px) and frequency (rad/s). */
  swayAmp: number;
  swayFreq: number;
}

interface ResultConfettiProps {
  /** Number of pieces to spawn; 0 renders nothing. */
  intensity: number;
  onDone: () => void;
}

const GRAVITY = 900;
const MAX_MS = 4200;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function makePieces(count: number): ConfettiPiece[] {
  const w = typeof window !== "undefined" ? window.innerWidth : 1280;
  const pieces: ConfettiPiece[] = [];
  for (let i = 0; i < count; i++) {
    const pick = CONFETTI_KINDS[(Math.random() * CONFETTI_KINDS.length) | 0];
    pieces.push({
      id: i,
      x: Math.random() * w,
      size: 16 + Math.random() * 18,
      kind: pick.kind,
      color: `var(${pick.colorVar})`,
      vx: (Math.random() - 0.5) * 90,
      vy: 60 + Math.random() * 140,
      rot: Math.random() * 360,
      rotVel: (Math.random() - 0.5) * 420,
      delay: Math.random() * 650,
      swayAmp: 14 + Math.random() * 26,
      swayFreq: 1.5 + Math.random() * 2.2,
    });
  }
  return pieces;
}

interface SimBody extends ConfettiPiece {
  simX: number;
  simY: number;
  simRot: number;
  opacity: number;
}

export function ResultConfetti({ intensity, onDone }: ResultConfettiProps) {
  const reduced = prefersReducedMotion();
  const pieces = useMemo(
    () => (reduced || intensity <= 0 ? [] : makePieces(intensity)),
    [intensity, reduced],
  );
  const refs = useRef(new Map<number, HTMLDivElement>());

  useLayoutEffect(() => {
    if (pieces.length === 0) {
      onDone();
      return;
    }

    const bodies: SimBody[] = pieces.map((p) => ({
      ...p,
      // Start just above the top edge so pieces fall into view.
      simX: p.x,
      simY: -p.size - Math.random() * 120,
      simRot: p.rot,
      opacity: 1,
    }));

    const start = performance.now();
    let last = start;
    let raf = 0;

    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.032);
      last = now;
      const elapsed = now - start;
      const h = window.innerHeight;

      for (const b of bodies) {
        if (elapsed < b.delay) continue;
        const t = (elapsed - b.delay) / 1000;

        b.vy += GRAVITY * dt;
        b.simY += b.vy * dt;
        // Base drift plus a sine sway gives a fluttering streamer feel.
        b.simX += b.vx * dt + Math.cos(t * b.swayFreq) * b.swayAmp * dt;
        b.simRot += b.rotVel * dt;

        const el = refs.current.get(b.id);
        if (!el) continue;

        el.style.transform = `translate(${b.simX}px, ${b.simY}px) rotate(${b.simRot}deg)`;

        // Fade as pieces approach and pass the bottom edge.
        if (b.simY > h - 120) {
          b.opacity = Math.max(0, 1 - (b.simY - (h - 120)) / 160);
          el.style.opacity = String(b.opacity);
        }
      }

      if (elapsed < MAX_MS) {
        raf = requestAnimationFrame(tick);
      } else {
        onDone();
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pieces, onDone]);

  if (pieces.length === 0) return null;

  return (
    <div className="result-confetti" aria-hidden="true">
      {pieces.map((p) => (
        <div
          key={p.id}
          ref={(el) => {
            if (el) refs.current.set(p.id, el);
            else refs.current.delete(p.id);
          }}
          className="result-confetti__piece"
          style={{ width: p.size, height: p.size }}
        >
          <Shape kind={p.kind} color={p.color} className="result-confetti__shape" />
        </div>
      ))}
    </div>
  );
}

/** Confetti piece count for a daily result, scaled to the score. */
export function confettiIntensity(accuracy: number): number {
  if (accuracy >= 100) return 64;
  if (accuracy >= 90) return 48;
  if (accuracy >= 75) return 28;
  if (accuracy >= 50) return 14;
  return 0;
}
