import { useCallback, useEffect, useRef, useState } from "react";
import type { Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import type { MelodyResolver } from "../game/melody";
import {
  clearCells as clearPatternCells,
  moveCells as movePatternCells,
  stampCells as stampPatternCells,
  type CellRef,
} from "../game/patternEdit";
import { ALL_SOUND_IDS } from "../game/soundIds";
import type { StampMode } from "./useGridSelection";
import { usePatternHistory } from "./usePatternHistory";

// A free-build step grid whose ROWS are chosen by the player: the grid starts
// empty and each kit chip tapped adds (or drops) one lane. That interaction was
// written for the Reveal Lab, where the full 47-sound catalog would otherwise be
// an unusable wall of rows; Telephone reuses it twice, for the waiting-room
// doodle pad and — with a much smaller catalog — for the copy grid on your turn.
//
// This hook owns the pattern, the row set, one Sequencer, undo, and transport.
// Callers layer their own purpose on top (see useRevealLab for saving, and
// TelephoneWait for the party sandbox).

export interface KitSandboxOptions {
  /** Sounds offered in the palette — a chip per entry. */
  catalog: readonly SoundId[];
  steps: number;
  initialBpm: number;
  /** Lanes present here become the starting rows. */
  initialPattern?: Pattern;
  melody?: MelodyResolver;
  /** Fires after every grid edit — persistence hook. */
  onPatternChange?: (pattern: Pattern, rows: SoundId[]) => void;
}

/** Keep only well-formed lanes; sparse on purpose so the grid can start empty. */
export function normalizePattern(pattern: Pattern, steps: number): Pattern {
  const p: Pattern = {};
  for (const id of ALL_SOUND_IDS) {
    const row = pattern[id];
    if (row && row.length === steps) p[id] = row.slice();
  }
  return p;
}

/** Grid row order = catalog order among lanes present in the pattern. */
export function rowsFromPattern(pattern: Pattern): SoundId[] {
  return ALL_SOUND_IDS.filter((id) => pattern[id] != null);
}

export function useKitSandbox({
  catalog,
  steps,
  initialBpm,
  initialPattern,
  melody,
  onPatternChange,
}: KitSandboxOptions) {
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  const seeded = useRef(normalizePattern(initialPattern ?? {}, steps)).current;

  const [bpm, setBpmState] = useState(initialBpm);
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;

  const [pattern, setPattern] = useState<Pattern>(seeded);
  const patternRef = useRef(pattern);
  patternRef.current = pattern;

  // Rows on the step grid — a subset of `catalog`, not the whole thing.
  const [rows, setRows] = useState<SoundId[]>(() => rowsFromPattern(seeded));
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const [selected, setSelected] = useState<SoundId>(
    () => rowsFromPattern(seeded)[0] ?? catalog[0] ?? "bass"
  );
  const [playhead, setPlayhead] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(playing);
  playingRef.current = playing;

  const changeRef = useRef(onPatternChange);
  changeRef.current = onPatternChange;

  useEffect(() => {
    if (playing) seqRef.current?.updatePattern(pattern);
  }, [pattern, playing]);
  useEffect(() => {
    if (playing) seqRef.current?.setBpm(bpm);
  }, [bpm, playing]);

  const stop = useCallback(() => {
    seqRef.current?.stop();
    setPlayhead(-1);
    setPlaying(false);
  }, []);

  const play = useCallback(async () => {
    await audioEngine.resume();
    seqRef.current?.stop();
    setPlaying(true);
    seqRef.current?.start(patternRef.current, steps, bpmRef.current, {
      loop: true,
      onStep: setPlayhead,
      melody,
    });
  }, [melody, steps]);

  // One write path for every grid edit: ref first (Strict Mode double-invokes
  // mount effects), then the live loop, then state.
  const applyPattern = useCallback(
    (next: Pattern) => {
      patternRef.current = next;
      if (seqRef.current?.isPlaying && playingRef.current) {
        seqRef.current.updatePattern(next);
      }
      setPattern(next);
      // Undo can resurrect a lane a chip-remove dropped; put that row back.
      let nextRows = rowsRef.current;
      if (ALL_SOUND_IDS.some((id) => next[id] != null && !nextRows.includes(id))) {
        nextRows = ALL_SOUND_IDS.filter(
          (id) => rowsRef.current.includes(id) || next[id] != null
        );
        rowsRef.current = nextRows;
        setRows(nextRows);
      }
      changeRef.current?.(next, nextRows);
    },
    []
  );

  const history = usePatternHistory({
    read: () => patternRef.current,
    apply: applyPattern,
    sounds: rows,
    steps,
  });

  const toggleCell = useCallback(
    (sound: SoundId, step: number) => {
      // Only rows on the grid are editable; ignore strays after a chip removal.
      if (!rowsRef.current.includes(sound)) return;
      history.record(patternRef.current);
      const row = (patternRef.current[sound] ?? new Array(steps).fill(false)).slice();
      const turningOn = !row[step];
      row[step] = turningOn;
      applyPattern({ ...patternRef.current, [sound]: row });
      if (turningOn && !seqRef.current?.isPlaying) void audioEngine.preview(sound);
    },
    [applyPattern, history, steps]
  );

  const stampCells = useCallback(
    (cells: CellRef[], dRow: number, dStep: number, mode: StampMode) => {
      const write = mode === "move" ? movePatternCells : stampPatternCells;
      const { pattern: next, stamped } = write(
        patternRef.current,
        rowsRef.current,
        steps,
        cells,
        dRow,
        dStep
      );
      if (next === patternRef.current) return [];
      history.record(patternRef.current, cells);
      applyPattern(next);
      return stamped;
    },
    [applyPattern, history, steps]
  );

  const clearCells = useCallback(
    (cells: CellRef[]) => {
      const next = clearPatternCells(patternRef.current, cells);
      if (next === patternRef.current) return;
      history.record(patternRef.current, cells);
      applyPattern(next);
    },
    [applyPattern, history]
  );

  const clear = useCallback(() => {
    // Wipe onsets but keep the rows, so you don't have to re-add every sound.
    history.record(patternRef.current);
    const next: Pattern = {};
    for (const id of rowsRef.current) next[id] = new Array(steps).fill(false);
    applyPattern(next);
  }, [applyPattern, history, steps]);

  /** Chip tap: add an empty lane to the grid, or drop the lane and its hits. */
  const toggleKitSound = useCallback(
    (id: SoundId) => {
      if (rowsRef.current.includes(id)) {
        const hadHits = patternRef.current[id]?.some(Boolean);
        if (hadHits) history.record(patternRef.current);
        const nextRows = rowsRef.current.filter((s) => s !== id);
        rowsRef.current = nextRows;
        setRows(nextRows);
        const rest = { ...patternRef.current };
        delete rest[id];
        applyPattern(rest);
        setSelected(nextRows[0] ?? id);
        return;
      }
      // Insert in catalog order so the grid doesn't reshuffle as rows are added.
      const nextRows = ALL_SOUND_IDS.filter(
        (s) => s === id || rowsRef.current.includes(s)
      );
      rowsRef.current = nextRows;
      setRows(nextRows);
      applyPattern({ ...patternRef.current, [id]: new Array(steps).fill(false) });
      setSelected(id);
      void audioEngine.preview(id);
    },
    [applyPattern, history, steps]
  );

  const auditionSound = useCallback((sound: SoundId) => {
    void audioEngine.preview(sound);
  }, []);

  const setBpm = useCallback((v: number) => {
    bpmRef.current = v;
    setBpmState(v);
    seqRef.current?.setBpm(v);
  }, []);

  /** Replace the whole grid (Reveal Lab's "reset to default", rejoin restore). */
  const reset = useCallback(
    (nextPattern: Pattern, nextBpm?: number) => {
      const filled = normalizePattern(nextPattern, steps);
      const nextRows = rowsFromPattern(filled);
      rowsRef.current = nextRows;
      setRows(nextRows);
      if (nextBpm !== undefined) {
        bpmRef.current = nextBpm;
        setBpmState(nextBpm);
      }
      patternRef.current = filled;
      setPattern(filled);
      setSelected(nextRows[0] ?? catalog[0] ?? "bass");
      history.reset();
    },
    [catalog, history, steps]
  );

  useEffect(() => () => seqRef.current?.stop(), []);
  useEffect(() => {
    const onWake = () => seqRef.current?.resyncClock();
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);
    return () => window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
  }, []);

  const hasHits = rows.some((id) => pattern[id]?.some(Boolean));

  return {
    bpm,
    steps,
    pattern,
    /** Sounds currently on the step grid (a subset of `catalog`). */
    rows,
    selected,
    playhead,
    playing,
    hasHits,
    /** Escape hatch for callers that need the live grid outside React state. */
    patternRef,
    seqRef,
    setSelected,
    actions: {
      play,
      stop,
      setBpm,
      toggleCell,
      stampCells,
      clearCells,
      undo: history.undo,
      clear,
      toggleKitSound,
      auditionSound,
      reset,
    },
  };
}
