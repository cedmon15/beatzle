import { useCallback, useMemo, useRef } from "react";
import type { Pattern, SoundId } from "../types";
import { removedOnsets, type CellRef } from "../game/patternEdit";

// Ctrl+Z for a build grid. Every screen that edits a pattern (daily/practice,
// Remix, Sound Lab, versus, party) records the pre-edit grid here before it
// mutates, and one press walks back one edit — a cell click, a marquee stamp, a
// Ctrl+V repeat, Delete on a selection, Clear, Generate/Fill/Variation.
//
// Refs only, no state: the grid re-renders at 60fps during a drag, and an undo
// stack that lived in state would re-render every one of its consumers on every
// recorded edit. Patterns are immutable by convention across src/game (each
// mutation builds a new object with sliced rows), so an entry is a cheap
// structural snapshot, not a deep copy.

/** Deepest stack we keep. Beyond this the oldest edits fall off the bottom. */
const MAX_ENTRIES = 60;

interface UndoEntry {
  pattern: Pattern;
  /** Selection to restore when this entry is undone (marquee edits only). */
  selection?: CellRef[];
}

interface Options {
  /** The live grid, read at record/undo time (never a stale render closure). */
  read: () => Pattern;
  /** Push a pattern back into the screen — same path a normal edit takes. */
  apply: (pattern: Pattern) => void;
  sounds: SoundId[];
  steps: number;
}

export interface PatternHistory {
  /** Snapshot `pattern` (the grid BEFORE the edit about to happen). */
  record: (pattern: Pattern, selection?: CellRef[]) => void;
  /**
   * Walk back one edit. `onRemoved` is called synchronously with the notes the
   * undo takes away, BEFORE the pattern is applied, so a caller can snapshot
   * their cells for the fall animation while they are still in the DOM.
   * Returns the selection to restore, or null.
   */
  undo: (onRemoved?: (cells: CellRef[]) => void) => CellRef[] | null;
  /** Drop the stack — the grid was replaced by something that isn't an edit. */
  reset: () => void;
}

export function usePatternHistory({
  read,
  apply,
  sounds,
  steps,
}: Options): PatternHistory {
  const stackRef = useRef<UndoEntry[]>([]);
  // Options are re-created every render by every call site; refs keep the
  // returned callbacks stable so screens can pass them straight to <Grid>.
  const readRef = useRef(read);
  readRef.current = read;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const soundsRef = useRef(sounds);
  soundsRef.current = sounds;
  const stepsRef = useRef(steps);
  stepsRef.current = steps;

  const record = useCallback((pattern: Pattern, selection?: CellRef[]) => {
    stackRef.current.push({ pattern, selection });
    if (stackRef.current.length > MAX_ENTRIES) stackRef.current.shift();
  }, []);

  const undo = useCallback((onRemoved?: (cells: CellRef[]) => void) => {
    const entry = stackRef.current.pop();
    if (!entry) return null;
    const current = readRef.current();
    // Report first: the burst measures cells that this apply() is about to
    // unmount, so the DOM has to still hold them.
    onRemoved?.(
      removedOnsets(current, entry.pattern, soundsRef.current, stepsRef.current)
    );
    applyRef.current(entry.pattern);
    // Only cells that actually came back can be re-selected — an entry recorded
    // before a stamp lists the source cells, which always survive.
    const alive = entry.selection?.filter((c) => entry.pattern[c.sound]?.[c.step]);
    return alive && alive.length > 0 ? alive : null;
  }, []);

  const reset = useCallback(() => {
    stackRef.current = [];
  }, []);

  // Stable identity: call sites list this in effect deps (the reset-on-new-kit
  // effects), and a fresh object each render would re-fire them every render.
  return useMemo(() => ({ record, undo, reset }), [record, undo, reset]);
}
