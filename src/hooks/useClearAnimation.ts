import { useCallback, useRef, useState } from "react";
import type { ClearParticle } from "../components/ClearBurst";
import { SOUNDS } from "../game/sounds";
import type { SoundId } from "../types";

// Wraps a grid clear() with a falling-shapes burst. Snapshots active cell
// positions from the live DOM, spawns overlay ghosts, then clears pattern state.

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function collectParticles(container: HTMLElement): ClearParticle[] {
  const cells = container.querySelectorAll<HTMLElement>(".cell--on[data-sound]");
  const particles: ClearParticle[] = [];

  cells.forEach((cell, i) => {
    const soundId = cell.dataset.sound as SoundId | undefined;
    if (!soundId || !SOUNDS[soundId]) return;

    const rect = cell.getBoundingClientRect();
    const size = Math.round(rect.width * 0.72);
    const x = rect.left + (rect.width - size) / 2;
    const y = rect.top + (rect.height - size) / 2;
    const sound = SOUNDS[soundId];

    // Small upward pop + horizontal nudge; gravity takes over from there.
    const vx = (Math.random() - 0.5) * 520;
    const vy = -(70 + Math.random() * 160);
    const rot = (Math.random() - 0.5) * 120;
    const rotVel = (Math.random() - 0.5) * 480;

    particles.push({
      id: `${soundId}-${cell.dataset.step ?? i}-${i}`,
      x,
      y,
      size,
      kind: sound.shape,
      color: `var(${sound.colorVar})`,
      vx,
      vy,
      rot,
      rotVel,
      delay: i * 35,
    });
  });

  return particles;
}

export function useClearAnimation(clear: () => void) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [burst, setBurst] = useState<ClearParticle[] | null>(null);

  const handleClear = useCallback(() => {
    const container = gridRef.current;
    const reduced = prefersReducedMotion();

    if (!container || reduced) {
      clear();
      return;
    }

    const particles = collectParticles(container);
    if (particles.length === 0) {
      clear();
      return;
    }

    setBurst(particles);
    // Paint ghost shapes at full opacity before wiping the grid underneath.
    requestAnimationFrame(() => {
      clear();
    });
  }, [clear]);

  const dismissBurst = useCallback(() => setBurst(null), []);

  return { gridRef, handleClear, burst, dismissBurst };
}
