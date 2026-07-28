import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Genre, Pattern, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
// Sandbox is single-player, so it uses the original-16 catalog — the
// versus-expansion voices must not appear in the free-build palette or its
// Generate/Fill/Variation tools.
import { SINGLE_PLAYER_SOUND_IDS } from "../game/soundIds";
import {
  fillLayer,
  generateDailyPattern,
  generatePattern,
  mutatePattern,
} from "../game/generator";
import { getDailyLevel } from "../game/levels";
import { makeMelody } from "../game/melody";
import {
  clearCells as clearPatternCells,
  moveCells as movePatternCells,
  stampCells as stampPatternCells,
  type CellRef,
} from "../game/patternEdit";
import type { StampMode } from "./useGridSelection";
import { decodeRemix, encodeRemix } from "../game/share";
import type { PlaySource } from "./useGame";
import { usePatternHistory } from "./usePatternHistory";
import { formatHash } from "./useRoute";

// State machine for the Remix screen (reached from the daily's Remix button, or
// a shared #remix= link). It's a free-build grid seeded with the carried-over
// beat, plus today's daily beat reconstructed deterministically so players can
// A/B their remix against it ("Play the beat") with no score or submit. Reuses
// the shared AudioEngine + Sequencer; the procedural generator helpers remain
// available for future tools.

const STEPS = 16;

function emptyPattern(): Pattern {
  const p: Pattern = {};
  for (const id of SINGLE_PLAYER_SOUND_IDS) p[id] = new Array(STEPS).fill(false);
  return p;
}

/** Force every lane to exactly STEPS (pad/truncate) so the grid stays uniform. */
function normalize(pattern: Pattern): Pattern {
  const out: Pattern = {};
  for (const id of SINGLE_PLAYER_SOUND_IDS) {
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
  // result rather than repeating the same beat. Also feeds makeMelody so the
  // listen-share link can recreate the pitches the player heard.
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 0xffffffff));
  const seedRef = useRef(seed);
  seedRef.current = seed;
  const nextSeed = useCallback(() => {
    const n = (seedRef.current + 0x9e3779b1) >>> 0;
    seedRef.current = n;
    setSeed(n);
    return n;
  }, []);

  const [genre, setGenre] = useState<Genre>("boombap");
  const [bpm, setBpm] = useState(100);
  const [pattern, setPattern] = useState<Pattern>(emptyPattern);
  const patternRef = useRef(pattern);
  patternRef.current = pattern;
  const [selected, setSelected] = useState<SoundId>("bass");
  const [playhead, setPlayhead] = useState(-1);
  // Which loop is live: the player's remix, today's daily beat, or nothing.
  const [source, setSource] = useState<PlaySource>(null);
  const sourceRef = useRef<PlaySource>(source);
  sourceRef.current = source;

  // Today's daily, reconstructed deterministically from the date seed so the
  // remix screen can play "the beat" for comparison without storing it in the
  // link. The melody is keyed off the daily seed so both the daily and the
  // player's remix sound exactly as they did in the puzzle.
  const daily = useMemo(() => getDailyLevel(), []);
  const dailyTarget = useMemo(
    () =>
      generateDailyPattern(daily.seed, daily.genre, daily.steps, daily.sounds),
    [daily]
  );
  const dailyMelody = useMemo(
    () => makeMelody(daily.genre, daily.steps, daily.seed),
    [daily]
  );
  // Player loop + WAV/listen shares use the sandbox genre + seed so pitches
  // match what "Play yours" / Share encode — not today's daily key.
  const playerMelody = useMemo(
    () => makeMelody(genre, STEPS, seed),
    [genre, seed]
  );

  // Load a shared beat from the remix code (parsed from the URL by the router)
  // on first mount. This is how remix links open straight into a playable copy
  // with no server.
  useEffect(() => {
    if (!remixCode) return;
    const state = decodeRemix(remixCode);
    if (!state) return;
    setGenre(state.genre);
    setBpm(state.bpm);
    const loaded = normalize(state.pattern);
    patternRef.current = loaded;
    setPattern(loaded);
    // Arriving with a shared beat isn't an edit — there's nothing behind it to
    // undo back to.
    history.reset();
    // Mount-only: later edits must not be clobbered by re-applying the link.
  }, []);

  // Live editing: push grid/tempo changes into the running "Play yours" loop so
  // edits and the BPM slider are heard immediately without snapping the playhead
  // back. The daily ("target") loop is fixed, so it ignores these.
  useEffect(() => {
    if (source === "player") seqRef.current?.updatePattern(pattern);
  }, [pattern, source]);
  useEffect(() => {
    if (source === "player") seqRef.current?.setBpm(bpm);
  }, [bpm, source]);

  const stop = useCallback(() => {
    seqRef.current?.stop();
    setPlayhead(-1);
    setSource(null);
  }, []);

  // Play the player's remix at the slider tempo (sandbox genre+seed melody so
  // Share's listen link / WAV match what they hear here).
  const playPlayer = useCallback(async () => {
    await audioEngine.resume();
    seqRef.current?.stop();
    setSource("player");
    seqRef.current?.start(pattern, STEPS, bpm, {
      loop: true,
      onStep: setPlayhead,
      melody: playerMelody,
    });
  }, [pattern, bpm, playerMelody]);

  // Play today's daily beat for comparison, at its own canonical tempo.
  const playTarget = useCallback(async () => {
    await audioEngine.resume();
    seqRef.current?.stop();
    setSource("target");
    seqRef.current?.start(dailyTarget, STEPS, daily.bpm, {
      loop: true,
      onStep: setPlayhead,
      melody: dailyMelody,
    });
  }, [dailyTarget, daily.bpm, dailyMelody]);

  // One write path for every grid edit: ref first (Strict Mode double-invokes
  // setState updaters), then the live loop, then state.
  const applyPattern = useCallback((next: Pattern) => {
    patternRef.current = next;
    // Sync the sequencer immediately so the edit is not lost between setState
    // and the live-editing effect (scheduler scans every ~25ms while playing).
    // Only while playing the remix — never push edits into the daily loop.
    if (seqRef.current?.isPlaying && sourceRef.current === "player") {
      seqRef.current.updatePattern(next);
    }
    setPattern(next);
  }, []);

  const history = usePatternHistory({
    read: () => patternRef.current,
    apply: applyPattern,
    sounds: SINGLE_PLAYER_SOUND_IDS,
    steps: STEPS,
  });

  const toggleCell = useCallback(
    (sound: SoundId, step: number) => {
      history.record(patternRef.current);
      const row = (patternRef.current[sound] ?? new Array(STEPS).fill(false)).slice();
      const turningOn = !row[step];
      row[step] = turningOn;
      applyPattern({ ...patternRef.current, [sound]: row });
      if (turningOn) {
        // Preview on placement only when idle — the running loop already plays hits.
        if (!seqRef.current?.isPlaying) {
          void audioEngine.preview(sound);
        }
      }
    },
    [applyPattern, history]
  );

  // Desktop marquee tool: move a selected block (a drag) or repeat it (Ctrl+V).
  // The written cells go back to the overlay so the block keeps the selection.
  const stampCells = useCallback(
    (cells: CellRef[], dRow: number, dStep: number, mode: StampMode) => {
      const write = mode === "move" ? movePatternCells : stampPatternCells;
      const { pattern: next, stamped } = write(
        patternRef.current,
        SINGLE_PLAYER_SOUND_IDS,
        STEPS,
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

  // Fill the whole grid with a fresh good-sounding beat for the current genre.
  const generate = useCallback(() => {
    history.record(patternRef.current);
    applyPattern(
      normalize(generatePattern(nextSeed(), genre, STEPS, SINGLE_PLAYER_SOUND_IDS))
    );
  }, [applyPattern, genre, history, nextSeed]);

  // Replace just the selected lane with a genre-appropriate part for that sound.
  const fillSelected = useCallback(() => {
    history.record(patternRef.current);
    applyPattern({
      ...patternRef.current,
      [selected]: fillLayer(selected, genre, STEPS, nextSeed()),
    });
  }, [applyPattern, selected, genre, history, nextSeed]);

  // Small musical tweaks to whatever is currently on the grid.
  const variation = useCallback(() => {
    history.record(patternRef.current);
    applyPattern(
      normalize(
        mutatePattern(patternRef.current, SINGLE_PLAYER_SOUND_IDS, STEPS, nextSeed())
      )
    );
  }, [applyPattern, history, nextSeed]);

  const clear = useCallback(() => {
    history.record(patternRef.current);
    applyPattern(emptyPattern());
  }, [applyPattern, history]);

  const selectSound = useCallback((id: SoundId) => {
    setSelected(id);
    // Palette auditions on chip click — avoid duplicate resume/trigger here.
  }, []);

  /** Row-label audition — preview that instrument only (matches puzzle labels). */
  const auditionSound = useCallback((sound: SoundId) => {
    void audioEngine.preview(sound);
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

  const sounds = useMemo(() => SINGLE_PLAYER_SOUND_IDS, []);
  const hasHits = sounds.some((id) => pattern[id]?.some(Boolean));

  return {
    genre,
    bpm,
    steps: STEPS,
    seed,
    melody: playerMelody,
    pattern,
    selected,
    playhead,
    source,
    sounds,
    hasHits,
    actions: {
      playTarget,
      playPlayer,
      stop,
      toggleCell,
      stampCells,
      clearCells,
      undo: history.undo,
      selectSound,
      auditionSound,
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
