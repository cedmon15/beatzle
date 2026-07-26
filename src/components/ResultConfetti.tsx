import { useLayoutEffect, useMemo, useRef } from "react";
import type { ShapeKind } from "../types";
import { SOUNDS } from "../game/sounds";
// Confetti draws from the single-player 16 only — the versus-expansion voices
// are versus-only, so they should not rain on single-player result screens.
import { SINGLE_PLAYER_SOUND_IDS } from "../game/soundIds";
import { Shape } from "./Shape";

// Celebration burst for the result reveal. Every kit shape+color rains from the top
// of the viewport, flutter down with a sine sway, spin, and fade off the bottom.
// Modeled on ClearBurst's rAF simulator but tuned as falling streamers (no edge
// bounce). Piece count and spawn strategy scale with the score — weak results get
// few/none; good runs guarantee one of each sound before random fill.

/** Single-player kit palette (the original 16) — versus-only voices are excluded. */
const CONFETTI_POOL: ReadonlyArray<{ kind: ShapeKind; color: string }> =
  SINGLE_PLAYER_SOUND_IDS.map((id) => ({
    kind: SOUNDS[id].shape,
    color: `var(${SOUNDS[id].colorVar})`,
  }));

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
  /** Match accuracy (0–100); drives piece count and balanced full-kit spawn. */
  accuracy: number;
  onDone: () => void;
  /**
   * Feature: multiplayer climax — same short burst timing as single-player,
   * just more pieces so it keeps up with ScoreDrumroll's spray.
   */
  dense?: boolean;
}

const GRAVITY = 900;
const MAX_MS = 4200;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function randomPick(): { kind: ShapeKind; color: string } {
  return CONFETTI_POOL[(Math.random() * CONFETTI_POOL.length) | 0];
}

function pieceFromPick(
  id: number,
  pick: { kind: ShapeKind; color: string },
  w: number,
): ConfettiPiece {
  return {
    id,
    x: Math.random() * w,
    size: 16 + Math.random() * 18,
    kind: pick.kind,
    color: pick.color,
    vx: (Math.random() - 0.5) * 90,
    vy: 60 + Math.random() * 140,
    rot: Math.random() * 360,
    rotVel: (Math.random() - 0.5) * 420,
    delay: Math.random() * 650,
    swayAmp: 14 + Math.random() * 26,
    swayFreq: 1.5 + Math.random() * 2.2,
  };
}

function makePieces(count: number, balanced: boolean): ConfettiPiece[] {
  if (count <= 0) return [];
  const w = typeof window !== "undefined" ? window.innerWidth : 1280;
  const pieces: ConfettiPiece[] = [];

  // Good scores: seed one of every sound so the full kit is visible in the rain.
  if (balanced) {
    for (const pick of CONFETTI_POOL) {
      pieces.push(pieceFromPick(pieces.length, pick, w));
    }
  }

  while (pieces.length < count) {
    pieces.push(pieceFromPick(pieces.length, randomPick(), w));
  }

  return pieces;
}

interface SimBody extends ConfettiPiece {
  simX: number;
  simY: number;
  simRot: number;
  opacity: number;
  /** Feature: submit jank — stop style writes once fully faded. */
  dead: boolean;
}

/** Confetti piece count for a result, scaled to the score. */
export function confettiIntensity(accuracy: number, dense = false): number {
  // Feature: multiplayer dense — more shapes in the same short burst window.
  if (dense) {
    if (accuracy >= 100) return 220;
    if (accuracy >= 90) return 170;
    if (accuracy >= 75) return 130;
    if (accuracy >= 50) return 80;
    return 0;
  }
  // Feature: submit jank — half the prior single-player caps so the rain still
  // reads as a full-kit celebration without stacking ~100 SVG sims on open.
  if (accuracy >= 100) return 48;
  if (accuracy >= 90) return 28;
  if (accuracy >= 75) return 18;
  if (accuracy >= 50) return 8;
  return 0;
}

export function ResultConfetti({
  accuracy,
  onDone,
  dense = false,
}: ResultConfettiProps) {
  const reduced = prefersReducedMotion();
  const count = confettiIntensity(accuracy, dense);
  const balanced = accuracy >= 75;
  const pieces = useMemo(
    () => (reduced || count <= 0 ? [] : makePieces(count, balanced)),
    [count, balanced, reduced],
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
      dead: false,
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
        if (b.dead || elapsed < b.delay) continue;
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
          const next = Math.max(0, 1 - (b.simY - (h - 120)) / 160);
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
