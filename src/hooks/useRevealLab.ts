import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { previewStingFile, stopRevealSting } from "../audio/revealAudio";
import { Sequencer } from "../audio/Sequencer";
import { makeMelody } from "../game/melody";
import {
  clearCells as clearPatternCells,
  moveCells as movePatternCells,
  stampCells as stampPatternCells,
  type CellRef,
} from "../game/patternEdit";
import type { StampMode } from "./useGridSelection";
import { ALL_SOUND_IDS } from "../game/soundIds";
import { VERSUS_MELODY_GENRE, VERSUS_STEPS } from "../game/versusTypes";
import {
  loadBed,
  saveBed,
  resetBed,
  loadStingId,
  saveStingId,
  resetStingId,
  STING_LIBRARY,
  type RevealBeat,
  type RevealSlot,
  type StingKind,
} from "../game/revealStore";
import { usePatternHistory } from "./usePatternHistory";

// Dev-only composer for the result-reveal audio (RevealLab, #/revlab). Three
// tabs: the looping "bed" is a Sound-Lab-style 32-step grid (tap kit chips to
// add/remove rows), while "win" / "loss" pick an external sound-effect FILE
// (not the kit synths) that hits on the crown. The grid always holds the bed;
// switching tabs only changes which panel the screen shows.

/** Copy only well-formed lanes — sparse on purpose so the grid kit can start empty. */
function normalize(pattern: Pattern): Pattern {
  const p: Pattern = {};
  for (const id of ALL_SOUND_IDS) {
    const row = pattern[id];
    if (row && row.length === VERSUS_STEPS) p[id] = row.slice();
  }
  return p;
}

/** Grid row order = catalog order among lanes present in the pattern. */
function kitFromPattern(pattern: Pattern): SoundId[] {
  return ALL_SOUND_IDS.filter((id) => pattern[id] != null);
}

export function useRevealLab() {
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  const [slot, setSlot] = useState<RevealSlot>("bed");
  const initialBed = useRef(loadBed()).current;
  const [bpm, setBpm] = useState(initialBed.bpm);
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  const [pattern, setPattern] = useState<Pattern>(() =>
    normalize(initialBed.pattern)
  );
  const patternRef = useRef(pattern);
  patternRef.current = pattern;
  // Rows on the step grid — tap a kit chip to add/remove (not every catalog voice).
  const [kit, setKit] = useState<SoundId[]>(() =>
    kitFromPattern(normalize(initialBed.pattern))
  );
  const kitRef = useRef(kit);
  kitRef.current = kit;
  const [selected, setSelected] = useState<SoundId>(
    () => kitFromPattern(normalize(initialBed.pattern))[0] ?? "bass"
  );
  const [playhead, setPlayhead] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  /** Brief "Saved ✓" flash on the bed Save. */
  const [justSaved, setJustSaved] = useState(false);
  /** Chosen external sting file per outcome. */
  const [stingId, setStingId] = useState<Record<StingKind, string>>(() => ({
    win: loadStingId("win"),
    loss: loadStingId("loss"),
  }));

  // Same fixed key as versus/SoundLab so melodic voices match battle preview.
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

  // The bed loops (it underscores the whole reveal).
  const play = useCallback(async () => {
    await audioEngine.resume();
    seqRef.current?.stop();
    setPlaying(true);
    seqRef.current?.start(patternRef.current, VERSUS_STEPS, bpmRef.current, {
      loop: true,
      onStep: setPlayhead,
      melody,
    });
  }, [melody]);

  // One write path for every grid edit: ref first (Strict Mode), then the live
  // loop, then state — mirrors useSoundLab.
  const applyPattern = useCallback((next: Pattern) => {
    patternRef.current = next;
    if (seqRef.current?.isPlaying && playingRef.current) {
      seqRef.current.updatePattern(next);
    }
    setPattern(next);
    // Undo can resurrect a lane after a kit-remove; put that row back on the grid.
    if (ALL_SOUND_IDS.some((id) => next[id] != null && !kitRef.current.includes(id))) {
      const nextKit = ALL_SOUND_IDS.filter(
        (id) => kitRef.current.includes(id) || next[id] != null
      );
      kitRef.current = nextKit;
      setKit(nextKit);
    }
  }, []);

  const history = usePatternHistory({
    read: () => patternRef.current,
    apply: applyPattern,
    sounds: kit,
    steps: VERSUS_STEPS,
  });

  const toggleCell = useCallback(
    (sound: SoundId, step: number) => {
      // Only kit rows are on the grid; ignore stray calls if a chip was just removed.
      if (!kitRef.current.includes(sound)) return;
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

  const stampCells = useCallback(
    (cells: CellRef[], dRow: number, dStep: number, mode: StampMode) => {
      const write = mode === "move" ? movePatternCells : stampPatternCells;
      const { pattern: next, stamped } = write(
        patternRef.current,
        kitRef.current,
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
    // Wipe onsets but keep the kit rows so you don't have to re-add sounds.
    history.record(patternRef.current);
    const next: Pattern = {};
    for (const id of kitRef.current) {
      next[id] = new Array(VERSUS_STEPS).fill(false);
    }
    applyPattern(next);
  }, [applyPattern, history]);

  /** Kit chip tap: add an empty lane to the grid, or drop the lane (and its hits). */
  const toggleKitSound = useCallback(
    (id: SoundId) => {
      const onGrid = kitRef.current.includes(id);
      if (onGrid) {
        const hadHits = patternRef.current[id]?.some(Boolean);
        if (hadHits) history.record(patternRef.current);
        const nextKit = kitRef.current.filter((s) => s !== id);
        kitRef.current = nextKit;
        setKit(nextKit);
        const rest = { ...patternRef.current };
        delete rest[id];
        applyPattern(rest);
        setSelected(nextKit[0] ?? id);
      } else {
        // Insert in catalog order so the grid doesn't reshuffle as you build the kit.
        const nextKit = ALL_SOUND_IDS.filter(
          (s) => s === id || kitRef.current.includes(s)
        );
        kitRef.current = nextKit;
        setKit(nextKit);
        applyPattern({
          ...patternRef.current,
          [id]: new Array(VERSUS_STEPS).fill(false),
        });
        setSelected(id);
        void audioEngine.preview(id);
      }
    },
    [applyPattern, history]
  );

  const auditionSound = useCallback((sound: SoundId) => {
    void audioEngine.preview(sound);
  }, []);

  /** Switch tabs — the grid always holds the bed, so this only stops playback. */
  const selectSlot = useCallback((next: RevealSlot) => {
    seqRef.current?.stop();
    stopRevealSting();
    setPlaying(false);
    setPlayhead(-1);
    setSlot(next);
    setJustSaved(false);
  }, []);

  /** Save the bed grid (win/loss are file choices, saved on select). */
  const save = useCallback(() => {
    const beat: RevealBeat = { bpm: bpmRef.current, pattern: patternRef.current };
    saveBed(beat);
    setJustSaved(true);
  }, []);

  /** Revert the bed grid to the authored default. */
  const resetToDefault = useCallback(() => {
    resetBed();
    const def = loadBed();
    setBpm(def.bpm);
    bpmRef.current = def.bpm;
    const filled = normalize(def.pattern);
    const nextKit = kitFromPattern(filled);
    kitRef.current = nextKit;
    setKit(nextKit);
    applyPattern(filled);
    setSelected(nextKit[0] ?? "bass");
    history.reset();
    setJustSaved(false);
  }, [applyPattern, history]);

  // ---- Sting (external file) selection --------------------------------------
  const previewSting = useCallback((src: string) => {
    previewStingFile(src);
  }, []);

  const selectSting = useCallback((kind: StingKind, id: string) => {
    saveStingId(kind, id);
    setStingId((prev) => ({ ...prev, [kind]: id }));
    const file = STING_LIBRARY[kind].find((f) => f.id === id);
    if (file) previewStingFile(file.src);
  }, []);

  const resetSting = useCallback((kind: StingKind) => {
    resetStingId(kind);
    setStingId((prev) => ({ ...prev, [kind]: loadStingId(kind) }));
  }, []);

  // Clear the "Saved ✓" flash shortly after it shows.
  useEffect(() => {
    if (!justSaved) return;
    const t = window.setTimeout(() => setJustSaved(false), 1400);
    return () => window.clearTimeout(t);
  }, [justSaved]);

  useEffect(
    () => () => {
      seqRef.current?.stop();
      stopRevealSting();
    },
    []
  );
  useEffect(() => {
    const onWake = () => seqRef.current?.resyncClock();
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);
    return () => window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
  }, []);

  const catalog = useMemo(() => ALL_SOUND_IDS, []);
  const hasHits = kit.some((id) => pattern[id]?.some(Boolean));

  return {
    slot,
    bpm,
    steps: VERSUS_STEPS,
    melody,
    pattern,
    selected,
    playhead,
    playing,
    /** Sounds currently on the step grid (subset of catalog). */
    sounds: kit,
    /** Full multiplayer catalog for the kit palette. */
    catalog,
    hasHits,
    justSaved,
    /** Chosen external sting file id per outcome. */
    stingId,
    stingLibrary: STING_LIBRARY,
    actions: {
      play,
      stop,
      toggleCell,
      stampCells,
      clearCells,
      undo: history.undo,
      toggleKitSound,
      auditionSound,
      clear,
      setBpm,
      selectSlot,
      save,
      resetToDefault,
      previewSting,
      selectSting,
      resetSting,
    },
  };
}
