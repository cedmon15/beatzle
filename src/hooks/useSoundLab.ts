import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { makeMelody } from "../game/melody";
// Dev Sound Lab: full multiplayer catalog so every versus-expansion voice can
// be auditioned on a free-build grid (sandbox stays single-player 16).
import { ALL_SOUND_IDS } from "../game/soundIds";
import {
  VERSUS_DEFAULT_BPM,
  VERSUS_MELODY_GENRE,
  VERSUS_STEPS,
} from "../game/versusTypes";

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

  const toggleCell = useCallback((sound: SoundId, step: number) => {
    const row = (
      patternRef.current[sound] ?? new Array(VERSUS_STEPS).fill(false)
    ).slice();
    const turningOn = !row[step];
    row[step] = turningOn;
    patternRef.current = { ...patternRef.current, [sound]: row };
    // Keep the live loop in sync between setState and the play effect (~25ms scan).
    if (seqRef.current?.isPlaying && playingRef.current) {
      seqRef.current.updatePattern(patternRef.current);
    }
    setPattern((prev) => {
      const r = (prev[sound] ?? new Array(VERSUS_STEPS).fill(false)).slice();
      r[step] = turningOn;
      return { ...prev, [sound]: r };
    });
    if (turningOn && !seqRef.current?.isPlaying) {
      void audioEngine.preview(sound);
    }
  }, []);

  const clear = useCallback(() => setPattern(emptyPattern()), []);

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
      selectSound,
      auditionSound,
      clear,
      setBpm,
    },
  };
}
