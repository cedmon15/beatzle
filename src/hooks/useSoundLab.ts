import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { makeMelody } from "../game/melody";
import {
  clearCells as clearPatternCells,
  moveCells as movePatternCells,
  stampCells as stampPatternCells,
  type CellRef,
} from "../game/patternEdit";
import type { StampMode } from "./useGridSelection";
// Dev Sound Lab: full multiplayer catalog so every versus-expansion voice can
// be auditioned on a free-build grid (sandbox stays single-player 16).
import { ALL_SOUND_IDS } from "../game/soundIds";
import {
  VERSUS_DEFAULT_BPM,
  VERSUS_MELODY_GENRE,
  VERSUS_STEPS,
} from "../game/versusTypes";
import { usePatternHistory } from "./usePatternHistory";

function emptyPattern(): Pattern {
  const p: Pattern = {};
  for (const id of ALL_SOUND_IDS) p[id] = new Array(VERSUS_STEPS).fill(false);
  return p;
}

/** Dev-only free-build with every versus sound — mirrors useSandbox transport. */
export function useSoundLab() {
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  const [bpm, setBpm] = useState(VERSUS_DEFAULT_BPM);
  const [pattern, setPattern] = useState<Pattern>(emptyPattern);
  const patternRef = useRef(pattern);
  patternRef.current = pattern;
  const [selected, setSelected] = useState<SoundId>("bass");
  const [playhead, setPlayhead] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(playing);
  playingRef.current = playing;

  // Same fixed key as versus so melodic expansion voices match battle preview.
  const melody = useMemo(
    () => makeMelody(VERSUS_MELODY_GENRE, VERSUS_STEPS, 0x51ab),
    []
  );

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
    seqRef.current?.start(pattern, VERSUS_STEPS, bpm, {
      loop: true,
      onStep: setPlayhead,
      melody,
    });
  }, [pattern, bpm, melody]);

  // One write path for every grid edit: ref first (Strict Mode), then the live
  // loop (~25ms scan, so an edit must not wait for the play effect), then state.
  const applyPattern = useCallback((next: Pattern) => {
    patternRef.current = next;
    if (seqRef.current?.isPlaying && playingRef.current) {
      seqRef.current.updatePattern(next);
    }
    setPattern(next);
  }, []);

  const history = usePatternHistory({
    read: () => patternRef.current,
    apply: applyPattern,
    sounds: ALL_SOUND_IDS,
    steps: VERSUS_STEPS,
  });

  const toggleCell = useCallback(
    (sound: SoundId, step: number) => {
      history.record(patternRef.current);
      const row = (
        patternRef.current[sound] ?? new Array(VERSUS_STEPS).fill(false)
      ).slice();
      const turningOn = !row[step];
      row[step] = turningOn;
      applyPattern({ ...patternRef.current, [sound]: row });
      if (turningOn && !seqRef.current?.isPlaying) {
        void audioEngine.preview(sound);
      }
    },
    [applyPattern, history]
  );

  // Desktop marquee tool — move a selected block (a drag) or repeat it (Ctrl+V).
  // The written cells go back to the overlay so the block keeps the selection.
  const stampCells = useCallback(
    (cells: CellRef[], dRow: number, dStep: number, mode: StampMode) => {
      const write = mode === "move" ? movePatternCells : stampPatternCells;
      const { pattern: next, stamped } = write(
        patternRef.current,
        ALL_SOUND_IDS,
        VERSUS_STEPS,
        cells,
        dRow,
        dStep
      );
      if (next === patternRef.current) return [];
      history.record(patternRef.current, cells);
      applyPattern(next);
      return stamped;
    },
    [applyPattern, history]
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
    history.record(patternRef.current);
    applyPattern(emptyPattern());
  }, [applyPattern, history]);

  const selectSound = useCallback((id: SoundId) => {
    setSelected(id);
  }, []);

  const auditionSound = useCallback((sound: SoundId) => {
    void audioEngine.preview(sound);
  }, []);

  useEffect(() => () => seqRef.current?.stop(), []);

  useEffect(() => {
    const onWake = () => seqRef.current?.resyncClock();
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);
    return () => window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
  }, []);

  const sounds = useMemo(() => ALL_SOUND_IDS, []);
  const hasHits = sounds.some((id) => pattern[id]?.some(Boolean));

  return {
    bpm,
    steps: VERSUS_STEPS,
    melody,
    pattern,
    selected,
    playhead,
    playing,
    sounds,
    hasHits,
    actions: {
      play,
      stop,
      toggleCell,
      stampCells,
      clearCells,
      undo: history.undo,
      selectSound,
      auditionSound,
      clear,
      setBpm,
    },
  };
}
