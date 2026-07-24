import type { Pattern, SoundId } from "../types";
import { spanOf } from "./generator";

// Bulk grid edits for the desktop marquee tool (select a block of shapes, then
// drag it somewhere else, or Ctrl+V it along in time). Pure and DOM-free like
// the rest of src/game — the React hooks own the side effects (sequencer sync,
// storage mirrors); this module only maps a pattern + a set of cells to a new
// pattern.

/** One placed shape: which lane it lives in and which step it starts on. */
export interface CellRef {
  sound: SoundId;
  step: number;
}

/**
 * Multi-cell sounds (Roll/Tom Run/Keys/Organ/Hat Fill) store one onset bit at a
 * multiple of their span; the grid renders a note by reading `row[onset]`. A bit
 * written off that lattice would be invisible AND unclickable, so every stamped
 * step is pulled back to its lane's onset.
 */
function quantizeToLane(sound: SoundId, step: number): number {
  const span = spanOf(sound);
  return span > 1 ? Math.floor(step / span) * span : step;
}

const key = (c: CellRef) => `${c.sound}:${c.step}`;

/**
 * Where one shape lands when the block is offset by (`dRow`, `dStep`), or null
 * when it has nowhere to go: off the end of the kit, or off the grid.
 */
function destinationOf(
  sounds: SoundId[],
  steps: number,
  cell: CellRef,
  dRow: number,
  dStep: number,
): CellRef | null {
  const srcRow = sounds.indexOf(cell.sound);
  if (srcRow < 0) return null;
  const dest = sounds[srcRow + dRow];
  if (!dest) return null;
  const step = quantizeToLane(dest, cell.step + dStep);
  if (step < 0 || step >= steps) return null;
  return { sound: dest, step };
}

/**
 * Write `cells` again at (`dRow` lanes down, `dStep` steps right), leaving the
 * originals in place. This is the Ctrl+V half of the tool — dragging the block
 * moves it (see moveCells); pasting is how you repeat it.
 *
 * Destinations that fall off the kit or off the grid are dropped; two sources
 * that quantize onto the same onset merge into one bit. `stamped` is the set of
 * cells actually written, so the caller can re-select the fresh copy and chain
 * another paste from there.
 */
export function stampCells(
  pattern: Pattern,
  sounds: SoundId[],
  steps: number,
  cells: CellRef[],
  dRow: number,
  dStep: number,
): { pattern: Pattern; stamped: CellRef[] } {
  const touched = new Map<SoundId, boolean[]>();
  const stamped: CellRef[] = [];
  const seen = new Set<string>();

  for (const cell of cells) {
    const ref = destinationOf(sounds, steps, cell, dRow, dStep);
    if (!ref) continue;

    let row = touched.get(ref.sound);
    if (!row) {
      row = (pattern[ref.sound] ?? new Array(steps).fill(false)).slice();
      touched.set(ref.sound, row);
    }
    row[ref.step] = true;

    const k = key(ref);
    if (!seen.has(k)) {
      seen.add(k);
      stamped.push(ref);
    }
  }

  if (touched.size === 0) return { pattern, stamped };
  const next: Pattern = { ...pattern };
  for (const [id, row] of touched) next[id] = row;
  return { pattern: next, stamped };
}

/**
 * Pick the block up and put it down at the offset — what a drag does. Ctrl+V
 * covers repeating a figure, so a drag is free to mean the other thing: nudge
 * the punch you already placed onto the beat instead of leaving a trail of
 * copies to clean up.
 *
 * Two rules keep a move from eating shapes:
 *  - A source with nowhere to go (dragged past the last step, or off the end of
 *    the kit) stays exactly where it is rather than being deleted.
 *  - A source that is also somebody's destination is never vacated, so
 *    overlapping slides — [0,4] moved by +4 — keep the shape just written.
 */
export function moveCells(
  pattern: Pattern,
  sounds: SoundId[],
  steps: number,
  cells: CellRef[],
  dRow: number,
  dStep: number,
): { pattern: Pattern; stamped: CellRef[] } {
  const written = stampCells(pattern, sounds, steps, cells, dRow, dStep);
  if (written.stamped.length === 0) return written;

  const landed = new Set(written.stamped.map(key));
  const vacate = cells.filter(
    (c) =>
      destinationOf(sounds, steps, c, dRow, dStep) !== null && !landed.has(key(c)),
  );
  return { pattern: clearCells(written.pattern, vacate), stamped: written.stamped };
}

/**
 * The notes an edit took away: onsets present in `before` and gone in `after`.
 * Undo feeds this straight to the shape-fall burst, so it counts onsets only —
 * a bit mid-hold isn't a note, and its tiles fall with their onset anyway.
 */
export function removedOnsets(
  before: Pattern,
  after: Pattern,
  sounds: SoundId[],
  steps: number,
): CellRef[] {
  const gone: CellRef[] = [];
  for (const sound of sounds) {
    const src = before[sound];
    if (!src) continue;
    const dst = after[sound];
    const span = spanOf(sound);
    for (let step = 0; step < steps; step++) {
      if (!src[step] || dst?.[step]) continue;
      if (span > 1 && step % span !== 0) continue;
      gone.push({ sound, step });
    }
  }
  return gone;
}

/** Every real onset in `lanes`, sorted, de-duplicated across lanes. */
function onsetsIn(
  pattern: Pattern,
  lanes: SoundId[],
  steps: number,
): number[] {
  const hits = new Set<number>();
  for (const sound of lanes) {
    const row = pattern[sound];
    if (!row) continue;
    const span = spanOf(sound);
    for (let step = 0; step < steps; step++) {
      // A bit mid-hold isn't a note — only the onset column renders.
      if (row[step] && (span === 1 || step % span === 0)) hits.add(step);
    }
  }
  return [...hits].sort((a, b) => a - b);
}

/** The gap that at least half the intervals in `sorted` agree on. */
function dominantGap(sorted: number[], minIntervals: number): number | null {
  if (sorted.length <= minIntervals) return null;
  const counts = new Map<number, number>();
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i] - sorted[i - 1];
    counts.set(gap, (counts.get(gap) ?? 0) + 1);
  }
  let best = 0;
  let bestCount = 0;
  let total = 0;
  for (const [gap, n] of counts) {
    total += n;
    if (n > bestCount) {
      bestCount = n;
      best = gap;
    }
  }
  return best > 0 && bestCount / total >= 0.5 ? best : null;
}

/**
 * How far a copy has to travel to stay *in time* with the beat that's already
 * on the grid — the one thing the overlay lights up for. Answered in step units,
 * or null when the grid says nothing about timing.
 *
 * Four readings, most specific first:
 *  1. The block's own rhythm. Three shapes a step apart want to land one step
 *     after the last of them, so the two groups read as one run: gap × count.
 *  2. The lanes it came from. A kick already on 0 and 8 wants its copy every 8.
 *  3. The whole grid, when the block's own lanes are too sparse to say.
 *  4. Nothing placed yet — fall back to the beat, so the very first shape can
 *     still be walked across the bar.
 *
 * This is a *phase*, not a paste offset: a wide / odd multi-lane selection can
 * report a period shorter than the block itself. Ctrl+V goes through
 * `repeatOffset`, which lifts that period to the next slot the whole block fits.
 */
export function phaseInterval(
  pattern: Pattern,
  sounds: SoundId[],
  steps: number,
  cells: CellRef[],
  stepsPerBeat: number,
): number | null {
  const own = [...new Set(cells.map((c) => c.step))].sort((a, b) => a - b);
  if (own.length >= 2) {
    const gap = own[1] - own[0];
    const even = own.every((s, i) => i === 0 || s - own[i - 1] === gap);
    if (even && gap > 0) return gap * own.length;
  }

  const lanes = [...new Set(cells.map((c) => c.sound))];
  const laneGap = dominantGap(onsetsIn(pattern, lanes, steps), 1);
  if (laneGap) return laneGap;

  const gridGap = dominantGap(onsetsIn(pattern, sounds, steps), 3);
  if (gridGap) return gridGap;

  return stepsPerBeat > 0 ? stepsPerBeat : null;
}

/**
 * Inclusive step span of the block, counting multi-cell holds so a paste that
 * clears onsets still clears the painted selection box.
 */
function blockWidth(cells: CellRef[]): number {
  let min = Infinity;
  let maxEnd = -Infinity;
  for (const c of cells) {
    min = Math.min(min, c.step);
    maxEnd = Math.max(maxEnd, c.step + spanOf(c.sound) - 1);
  }
  return Number.isFinite(min) ? maxEnd - min + 1 : 0;
}

/**
 * How far Ctrl+V should shift the block. Always clears the selection box — a
 * phase reading shorter than the block (common with odd two-row marquees) is
 * raised to the next in-time multiple that fits; with no phase at all, the
 * fallback is one block width so the copy sits immediately after the original.
 */
export function repeatOffset(
  pattern: Pattern,
  sounds: SoundId[],
  steps: number,
  cells: CellRef[],
  stepsPerBeat: number,
): number | null {
  if (cells.length === 0) return null;
  const width = blockWidth(cells);
  if (width <= 0) return null;

  const period = phaseInterval(pattern, sounds, steps, cells, stepsPerBeat);
  if (period && period > 0) {
    // Smallest positive multiple of the phase that the whole block fits into.
    return Math.ceil(width / period) * period;
  }
  // No rhythm on the grid: park the copy one block over rather than on itself.
  return width;
}

/** Turn every listed cell off (Delete on a selection — copy + delete = a move). */
export function clearCells(pattern: Pattern, cells: CellRef[]): Pattern {
  const touched = new Map<SoundId, boolean[]>();
  for (const cell of cells) {
    const src = pattern[cell.sound];
    if (!src || cell.step < 0 || cell.step >= src.length) continue;
    let row = touched.get(cell.sound);
    if (!row) {
      row = src.slice();
      touched.set(cell.sound, row);
    }
    row[cell.step] = false;
  }
  if (touched.size === 0) return pattern;
  const next: Pattern = { ...pattern };
  for (const [id, row] of touched) next[id] = row;
  return next;
}
