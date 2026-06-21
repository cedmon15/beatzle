import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Genre, Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { ALL_SOUND_IDS } from "../game/sounds";
import { fillLayer, generatePattern, mutatePattern } from "../game/generator";
import { makeMelody } from "../game/melody";
import { decodeRemix, encodeRemix } from "../game/share";
import { formatHash } from "./useRoute";

// State machine for the free-build Sandbox (no target, no scoring). Reuses the
// shared AudioEngine + Sequencer and the procedural generator so players get
// real beat-making tools: Generate a whole groove, Fill one selected layer,
// add a Variation, or build by hand - then share the result as a remix link.

const STEPS = 16;

function emptyPattern(): Pattern {
  const p: Pattern = {};
  for (const id of ALL_SOUND_IDS) p[id] = new Array(STEPS).fill(false);
  return p;
}

/** Force every lane to exactly STEPS (pad/truncate) so the grid stays uniform. */
function normalize(pattern: Pattern): Pattern {
  const out: Pattern = {};
  for (const id of ALL_SOUND_IDS) {
    const src = pattern[id] ?? [];
    const row = new Array(STEPS).fill(false);
    for (let i = 0; i < STEPS; i++) row[i] = !!src[i];
    out[id] = row;
  }
  return out;
}

export function useSandbox(remixCode?: string) {
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();
  // Advancing seed gives each Generate/Fill/Variation a fresh-but-deterministic
  // result rather than repeating the same beat.
  const seedRef = useRef(Math.floor(Math.random() * 0xffffffff));
  const nextSeed = useCallback(
    () => (seedRef.current = (seedRef.current + 0x9e3779b1) >>> 0),
    []
  );

  const [genre, setGenre] = useState<Genre>("boombap");
  const [bpm, setBpm] = useState(100);
  const [pattern, setPattern] = useState<Pattern>(emptyPattern);
  const patternRef = useRef(pattern);
  patternRef.current = pattern;
  const [selected, setSelected] = useState<SoundId>("bass");
  const [playhead, setPlayhead] = useState(-1);
  const [playing, setPlaying] = useState(false);

  // Genre melody resolver for the three melodic voices. A fixed seed per genre
  // keeps each genre's melodic flavour consistent across the free-build session.
  const melody = useMemo(() => makeMelody(genre, STEPS, 1), [genre]);

  // Load a shared beat from the remix code (parsed from the URL by the router)
  // on first mount. This is how remix links open straight into a playable copy
  // with no server.
  useEffect(() => {
    if (!remixCode) return;
    const state = decodeRemix(remixCode);
    if (!state) return;
    setGenre(state.genre);
    setBpm(state.bpm);
    setPattern(normalize(state.pattern));
    // Mount-only: later edits must not be clobbered by re-applying the link.
  }, []);

  // Live editing: push pattern/tempo changes into a running loop so edits and
  // the BPM slider are heard immediately without snapping the playhead back.
  useEffect(() => {
    if (playing) seqRef.current?.updatePattern(pattern);
  }, [pattern, playing]);
  useEffect(() => {
    if (playing) seqRef.current?.setBpm(bpm);
  }, [bpm, playing]);
  useEffect(() => {
    if (playing) seqRef.current?.setMelody(melody);
  }, [melody, playing]);

  const stop = useCallback(() => {
    seqRef.current?.stop();
    setPlayhead(-1);
    setPlaying(false);
  }, []);

  const play = useCallback(async () => {
    await audioEngine.resume();
    seqRef.current?.stop();
    setPlaying(true);
    seqRef.current?.start(pattern, STEPS, bpm, {
      loop: true,
      onStep: setPlayhead,
      melody,
    });
  }, [pattern, bpm, melody]);

  const toggleCell = useCallback((sound: SoundId, step: number) => {
    const row = (patternRef.current[sound] ?? new Array(STEPS).fill(false)).slice();
    const turningOn = !row[step];
    row[step] = turningOn;
    patternRef.current = { ...patternRef.current, [sound]: row };
    // Sync the sequencer immediately so the edit is not lost between setState
    // and the live-editing effect (scheduler scans every ~25ms while playing).
    if (seqRef.current?.isPlaying) {
      seqRef.current.updatePattern(patternRef.current);
    }
    setPattern((prev) => {
      const r = (prev[sound] ?? new Array(STEPS).fill(false)).slice();
      r[step] = turningOn;
      return { ...prev, [sound]: r };
    });
    if (turningOn) {
      // Preview on placement only when idle — the running loop already plays hits.
      if (!seqRef.current?.isPlaying) {
        void audioEngine.preview(sound);
      }
    }
  }, []);

  // Fill the whole grid with a fresh good-sounding beat for the current genre.
  const generate = useCallback(() => {
    setPattern(
      normalize(generatePattern(nextSeed(), genre, STEPS, ALL_SOUND_IDS))
    );
  }, [genre, nextSeed]);

  // Replace just the selected lane with a genre-appropriate part for that sound.
  const fillSelected = useCallback(() => {
    setPattern((prev) => ({
      ...prev,
      [selected]: fillLayer(selected, genre, STEPS, nextSeed()),
    }));
  }, [selected, genre, nextSeed]);

  // Small musical tweaks to whatever is currently on the grid.
  const variation = useCallback(() => {
    setPattern((prev) =>
      normalize(mutatePattern(prev, ALL_SOUND_IDS, STEPS, nextSeed()))
    );
  }, [nextSeed]);

  const clear = useCallback(() => setPattern(emptyPattern()), []);

  const selectSound = useCallback((id: SoundId) => {
    setSelected(id);
    // Palette auditions on chip click — avoid duplicate resume/trigger here.
  }, []);

  // Build a self-contained remix link and reflect it in the address bar so the
  // page can be bookmarked/shared without a backend.
  const buildLink = useCallback(() => {
    const code = encodeRemix({ genre, steps: STEPS, bpm, pattern });
    const hash = formatHash({ mode: "sandbox", remix: code });
    const url = `${window.location.origin}${window.location.pathname}${hash}`;
    try {
      // replaceState (not location.hash) so reflecting the link in the address
      // bar adds no history entry and fires no hashchange — the live sandbox
      // state is preserved and not reloaded from the link we just wrote.
      window.history.replaceState(null, "", hash);
    } catch {
      /* ignore: history may be unavailable in some embeds */
    }
    return url;
  }, [genre, bpm, pattern]);

  // Tidy up the scheduler if the sandbox unmounts mid-loop.
  useEffect(() => () => seqRef.current?.stop(), []);

  // iPhone lock/unlock: resync the look-ahead scheduler when audio wakes.
  useEffect(() => {
    const onWake = () => seqRef.current?.resyncClock();
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);
    return () => window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
  }, []);

  const sounds = useMemo(() => ALL_SOUND_IDS, []);
  const hasHits = sounds.some((id) => pattern[id]?.some(Boolean));

  return {
    genre,
    bpm,
    steps: STEPS,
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
      generate,
      fillSelected,
      variation,
      clear,
      setGenre,
      setBpm,
      buildLink,
    },
  };
}
