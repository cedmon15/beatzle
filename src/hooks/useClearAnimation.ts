import { useCallback, useRef, useState } from "react";
import type { ClearParticle } from "../components/ClearBurst";
import { SOUNDS } from "../game/sounds";
import type { SoundId } from "../types";

// Physics-burst manager for a grid. Snapshots cell positions from the live DOM
// and spawns overlay ghost shapes that fall (or launch) with gravity:
//  - handleClear: wraps clear() with the classic everything-tumbles burst.
//  - spawnCellFall: every stamped glyph in a note drops on toggle-off (span-N
//    notes burst N shapes — they all share data-step=onset).
//  - collectLaunch/spawnLaunch: shapes rocket upward (submit celebration).
// Each spawn is an independent burst so several can be in flight at once.

export interface ShapeBurst {
  id: number;
  particles: ClearParticle[];
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

type ParticleMode = "drop" | "launch";

function particleFromCell(
  cell: HTMLElement,
  index: number,
  mode: ParticleMode,
  idPrefix: string
): ClearParticle | null {
  const soundId = cell.dataset.sound as SoundId | undefined;
  if (!soundId || !SOUNDS[soundId]) return null;

  const rect = cell.getBoundingClientRect();
  const size = Math.round(rect.width * 0.72);
  const x = rect.left + (rect.width - size) / 2;
  const y = rect.top + (rect.height - size) / 2;
  const sound = SOUNDS[soundId];

  // drop: small upward pop + horizontal nudge; gravity takes over from there.
  // launch: rocket upward and arc across the viewport before falling back.
  const launch = mode === "launch";
  const vx = (Math.random() - 0.5) * (launch ? 900 : 520);
  const vy = launch
    ? -(650 + Math.random() * 550)
    : -(70 + Math.random() * 160);
  const rot = (Math.random() - 0.5) * 120;
  const rotVel = (Math.random() - 0.5) * (launch ? 720 : 480);

  return {
    id: `${idPrefix}-${soundId}-${cell.dataset.step ?? index}-${index}`,
    x,
    y,
    size,
    kind: sound.shape,
    color: `var(${sound.colorVar})`,
    vx,
    vy,
    rot,
    rotVel,
    delay: index * (launch ? 20 : 35),
  };
}

function collectParticles(
  container: HTMLElement,
  mode: ParticleMode,
  idPrefix: string
): ClearParticle[] {
  const cells = container.querySelectorAll<HTMLElement>(".cell--on[data-sound]");
  const particles: ClearParticle[] = [];
  cells.forEach((cell, i) => {
    const p = particleFromCell(cell, i, mode, idPrefix);
    if (p) particles.push(p);
  });
  return particles;
}

export function useClearAnimation(clear: () => void) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [bursts, setBursts] = useState<ShapeBurst[]>([]);
  const nextIdRef = useRef(0);

  const handleClear = useCallback(() => {
    const container = gridRef.current;
    const reduced = prefersReducedMotion();

    if (!container || reduced) {
      clear();
      return;
    }

    const id = nextIdRef.current++;
    const particles = collectParticles(container, "drop", `b${id}`);
    if (particles.length === 0) {
      clear();
      return;
    }

    setBursts((prev) => [...prev, { id, particles }]);
    // Paint ghost shapes at full opacity before wiping the grid underneath.
    requestAnimationFrame(() => {
      clear();
    });
  }, [clear]);

  /** Detach and drop every stamped shape in a note. Span holds mount a glyph
      on each column, so one toggle-off must burst all of them (not just onset).
      Call BEFORE the state update that removes the shapes, while cells are in DOM. */
  const spawnCellFall = useCallback((sound: SoundId, step: number) => {
    const container = gridRef.current;
    if (!container || prefersReducedMotion()) return;
    // Span tiles share data-step=onset — querySelectorAll catches every stamp.
    const cells = container.querySelectorAll<HTMLElement>(
      `.cell--on[data-sound="${sound}"][data-step="${step}"]`
    );
    if (cells.length === 0) return;
    const id = nextIdRef.current++;
    const particles: ClearParticle[] = [];
    cells.forEach((cell, i) => {
      const particle = particleFromCell(cell, i, "drop", `b${id}`);
      if (particle) particles.push(particle);
    });
    if (particles.length === 0) return;
    setBursts((prev) => [...prev, { id, particles }]);
  }, []);

  /** Snapshot every placed shape as launch particles (empty under reduced motion).
      Call before the grid leaves the building phase; feed to spawnLaunch. */
  const collectLaunch = useCallback((): ClearParticle[] => {
    const container = gridRef.current;
    if (!container || prefersReducedMotion()) return [];
    return collectParticles(container, "launch", `l${nextIdRef.current++}`);
  }, []);

  const spawnLaunch = useCallback((particles: ClearParticle[]) => {
    if (particles.length === 0) return;
    const id = nextIdRef.current++;
    setBursts((prev) => [...prev, { id, particles }]);
  }, []);

  const dismissBurst = useCallback((id: number) => {
    setBursts((prev) => prev.filter((b) => b.id !== id));
  }, []);

  return {
    gridRef,
    handleClear,
    spawnCellFall,
    collectLaunch,
    spawnLaunch,
    bursts,
    dismissBurst,
  };
}
