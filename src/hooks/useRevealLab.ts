import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { previewStingFile, stopRevealSting } from "../audio/revealAudio";
import { makeMelody } from "../game/melody";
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
import { useKitSandbox } from "./useKitSandbox";

// Dev-only composer for the result-reveal audio (RevealLab, #/revlab). Three
// tabs: the looping "bed" is a Sound-Lab-style 32-step grid (tap kit chips to
// add/remove rows), while "win" / "loss" pick an external sound-effect FILE
// (not the kit synths) that hits on the crown. The grid always holds the bed;
// switching tabs only changes which panel the screen shows.
//
// The grid itself lives in useKitSandbox, which Telephone shares — everything
// below is the part that is specific to authoring reveal audio.

export function useRevealLab() {
  const [slot, setSlot] = useState<RevealSlot>("bed");
  const initialBed = useRef(loadBed()).current;

  // Same fixed key as versus/SoundLab so melodic voices match battle preview.
  const melody = useMemo(
    () => makeMelody(VERSUS_MELODY_GENRE, VERSUS_STEPS, 0x51ab),
    []
  );

  const sandbox = useKitSandbox({
    catalog: ALL_SOUND_IDS,
    steps: VERSUS_STEPS,
    initialBpm: initialBed.bpm,
    initialPattern: initialBed.pattern,
    melody,
  });

  /** Brief "Saved ✓" flash on the bed Save. */
  const [justSaved, setJustSaved] = useState(false);
  /** Chosen external sting file per outcome. */
  const [stingId, setStingId] = useState<Record<StingKind, string>>(() => ({
    win: loadStingId("win"),
    loss: loadStingId("loss"),
  }));

  const { stop, reset } = sandbox.actions;

  /** Switch tabs — the grid always holds the bed, so this only stops playback. */
  const selectSlot = useCallback(
    (next: RevealSlot) => {
      stop();
      stopRevealSting();
      setSlot(next);
      setJustSaved(false);
    },
    [stop]
  );

  /** Save the bed grid (win/loss are file choices, saved on select). */
  const save = useCallback(() => {
    const beat: RevealBeat = {
      bpm: sandbox.bpm,
      pattern: sandbox.patternRef.current,
    };
    saveBed(beat);
    setJustSaved(true);
  }, [sandbox.bpm, sandbox.patternRef]);

  /** Revert the bed grid to the authored default. */
  const resetToDefault = useCallback(() => {
    resetBed();
    const def = loadBed();
    reset(def.pattern, def.bpm);
    setJustSaved(false);
  }, [reset]);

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

  useEffect(() => () => stopRevealSting(), []);

  const catalog = useMemo(() => ALL_SOUND_IDS, []);

  return {
    slot,
    bpm: sandbox.bpm,
    steps: VERSUS_STEPS,
    melody,
    pattern: sandbox.pattern,
    selected: sandbox.selected,
    playhead: sandbox.playhead,
    playing: sandbox.playing,
    /** Sounds currently on the step grid (subset of catalog). */
    sounds: sandbox.rows,
    /** Full multiplayer catalog for the kit palette. */
    catalog,
    hasHits: sandbox.hasHits,
    justSaved,
    /** Chosen external sting file id per outcome. */
    stingId,
    stingLibrary: STING_LIBRARY,
    actions: {
      play: sandbox.actions.play,
      stop: sandbox.actions.stop,
      toggleCell: sandbox.actions.toggleCell,
      stampCells: sandbox.actions.stampCells,
      clearCells: sandbox.actions.clearCells,
      undo: sandbox.actions.undo,
      toggleKitSound: sandbox.actions.toggleKitSound,
      auditionSound: sandbox.actions.auditionSound,
      clear: sandbox.actions.clear,
      setBpm: sandbox.actions.setBpm,
      selectSlot,
      save,
      resetToDefault,
      previewSting,
      selectSting,
      resetSting,
    },
  };
}
