import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GamePhase, Pattern, Score, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { generateDailyPattern, generatePattern } from "../game/generator";
import { getDailyLevel, getLevel, levelSeed } from "../game/levels";
import {
  loadPracticeProgress,
  savePracticeProgress,
} from "../game/practiceProgress";
import { scorePattern } from "../game/scoring";

export type PlaySource = "target" | "player" | null;

/** Layer peeks granted per puzzle attempt (mini-crossword style hints). */
export const MAX_PEEKS = 2;

/** Target pattern filtered to the active isolation set (multi-layer peek). */
function filterPattern(target: Pattern, sounds: Iterable<SoundId>): Pattern {
  const p: Pattern = {};
  for (const sound of sounds) {
    if (target[sound]) p[sound] = target[sound];
  }
  return p;
}

/**
 * What puzzle this game instance is running. "level" walks the campaign and
 * supports Next; "daily" is the single date-seeded puzzle (no Next). App picks
 * one when routing to a mode; switching modes remounts the screen.
 */
export type Puzzle =
  | { kind: "level"; level: number }
  | { kind: "daily" };

/** Build an all-false grid for the given sounds/steps (the player starts empty). */
function emptyPattern(sounds: SoundId[], steps: number): Pattern {
  const p: Pattern = {};
  for (const id of sounds) p[id] = new Array(steps).fill(false);
  return p;
}

/**
 * Central game state machine driving the "Hear It, Recreate It" loop.
 * Phases: intro -> building -> result. Owns one Sequencer for both previewing
 * the target beat and auditioning the player's grid; the UI (App + components)
 * reads this state and calls the returned actions.
 */
export function useGame(puzzle: Puzzle = { kind: "level", level: 1 }) {
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  const isDaily = puzzle.kind === "daily";
  // Practice reads browser storage once on mount so returning players jump back
  // to their last level; daily ignores this entirely.
  const savedPractice = useMemo(
    () => (puzzle.kind === "level" ? loadPracticeProgress() : null),
    [puzzle.kind]
  );
  const [level, setLevel] = useState(() =>
    puzzle.kind === "level" ? savedPractice!.level : 0
  );
  // Daily skips intro (home CTA committed them). Resumed practice skips intro too.
  const [phase, setPhase] = useState<GamePhase>(() => {
    if (isDaily) return "building";
    if (
      savedPractice &&
      (savedPractice.hasBegun || savedPractice.level > 1)
    ) {
      return "building";
    }
    return "intro";
  });
  const [player, setPlayer] = useState<Pattern>({});
  const playerRef = useRef(player);
  playerRef.current = player;
  const [selected, setSelected] = useState<SoundId>("bass");
  const [playhead, setPlayhead] = useState(-1);
  const [source, setSource] = useState<PlaySource>(null);
  const sourceRef = useRef<PlaySource>(null);
  sourceRef.current = source;
  const [score, setScore] = useState<Score | null>(null);
  // Layer peek: unlocked instruments and active isolation set while target plays.
  const [peekedSounds, setPeekedSounds] = useState<Set<SoundId>>(() => new Set());
  const [isolatedSounds, setIsolatedSounds] = useState<Set<SoundId>>(() => new Set());
  const peekedSoundsRef = useRef(peekedSounds);
  peekedSoundsRef.current = peekedSounds;
  const isolatedSoundsRef = useRef(isolatedSounds);
  isolatedSoundsRef.current = isolatedSounds;

  // The daily puzzle is fixed for the session (seeded by today's date). Computing
  // it once keeps config/seed stable across renders.
  const daily = useMemo(() => getDailyLevel(), []);
  const config = useMemo(
    () => (isDaily ? daily : getLevel(level)),
    [isDaily, daily, level]
  );
  const seed = isDaily ? daily.seed : levelSeed(level);
  // Target is derived deterministically from the seed so it's stable and
  // shareable; regenerated only when the puzzle (config/seed) changes.
  const target = useMemo(
    () =>
      isDaily
        ? generateDailyPattern(seed, config.genre, config.steps, config.sounds)
        : generatePattern(seed, config.genre, config.steps, config.sounds),
    [isDaily, seed, config]
  );
  const targetRef = useRef(target);
  targetRef.current = target;

  const peeksRemaining = MAX_PEEKS - peekedSounds.size;
  const canPeek = config.sounds.length > 1;

  const resetPeeks = useCallback(() => {
    setPeekedSounds(new Set());
    setIsolatedSounds(new Set());
  }, []);

  // Reset the working grid and selection whenever we move to a new level.
  useEffect(() => {
    const empty = emptyPattern(config.sounds, config.steps);
    playerRef.current = empty;
    setPlayer(empty);
    setSelected(config.sounds[0]);
    setScore(null);
    resetPeeks();
  }, [config, resetPeeks]);

  const stop = useCallback(() => {
    seqRef.current?.stop();
    setPlayhead(-1);
    setSource(null);
    setIsolatedSounds(new Set());
  }, []);

  const playPattern = useCallback(
    async (which: "target" | "player", pattern: Pattern) => {
      await audioEngine.resume();
      seqRef.current?.stop();
      setSource(which);
      seqRef.current?.start(pattern, config.steps, config.bpm, {
        loop: true,
        onStep: setPlayhead,
      });
    },
    [config]
  );

  const playTarget = useCallback(() => {
    setIsolatedSounds(new Set());
    playPattern("target", target);
  }, [playPattern, target]);

  const playPlayer = useCallback(() => {
    setIsolatedSounds(new Set());
    playPattern("player", player);
  }, [playPattern, player]);

  // Layer peek: toggle target instruments in/out of the active isolation set.
  const isolateLayer = useCallback(
    (sound: SoundId) => {
      if (sourceRef.current !== "target" || !canPeek) return;

      const t = targetRef.current;
      const current = isolatedSoundsRef.current;

      if (current.has(sound)) {
        const next = new Set(current);
        next.delete(sound);
        setIsolatedSounds(next);
        seqRef.current?.updatePattern(
          next.size === 0 ? t : filterPattern(t, next)
        );
        return;
      }

      const alreadyPeeked = peekedSoundsRef.current.has(sound);
      const remaining = MAX_PEEKS - peekedSoundsRef.current.size;
      if (!alreadyPeeked && remaining <= 0) return;

      if (!alreadyPeeked) {
        setPeekedSounds((prev) => new Set([...prev, sound]));
      }
      const next = new Set([...current, sound]);
      setIsolatedSounds(next);
      seqRef.current?.updatePattern(filterPattern(t, next));
    },
    [canPeek]
  );

  // Live editing: push grid changes into a running "Play yours" loop so edits
  // are heard on the next pass without stopping and restarting playback.
  useEffect(() => {
    if (source === "player") seqRef.current?.updatePattern(player);
  }, [player, source]);

  // Toggle a single (sound, step) cell and give immediate audio feedback so
  // placing a shape always makes the sound it represents.
  const toggleCell = useCallback(
    (sound: SoundId, step: number) => {
      // Read live grid from ref (not inside setState). Strict Mode double-invokes
      // updaters; mutating a outer `turningOn` there flips true→false and silences re-adds.
      const row = (playerRef.current[sound] ?? []).slice();
      const turningOn = !row[step];
      row[step] = turningOn;
      playerRef.current = { ...playerRef.current, [sound]: row };
      // Sync the sequencer immediately so the edit is not lost between setState
      // and the live-editing effect (scheduler scans every ~25ms while playing).
      if (seqRef.current?.isPlaying && sourceRef.current === "player") {
        seqRef.current.updatePattern(playerRef.current);
      }
      setPlayer((prev) => {
        const r = (prev[sound] ?? []).slice();
        r[step] = turningOn;
        return { ...prev, [sound]: r };
      });
      if (turningOn) {
        // Preview on placement only when idle — suppress while any loop plays
        // so reference + placement don't stack into noise.
        const loopPlaying = seqRef.current?.isPlaying;
        if (!loopPlaying) {
          void audioEngine.preview(sound);
        }
      }
    },
    []
  );

  const begin = useCallback(() => {
    void audioEngine.resume();
    setPhase("building");
    if (!isDaily) {
      savePracticeProgress({ level, hasBegun: true });
    }
  }, [isDaily, level]);

  const check = useCallback(() => {
    stop();
    setScore(scorePattern(target, player, config.sounds, config.steps));
    setPhase("result");
  }, [stop, target, player, config]);

  const clear = useCallback(() => {
    stop();
    const empty = emptyPattern(config.sounds, config.steps);
    playerRef.current = empty;
    setPlayer(empty);
  }, [stop, config]);

  const retry = useCallback(() => {
    stop();
    setScore(null);
    setPhase("building");
    resetPeeks();
    // Daily retry keeps the grid so players can tweak and resubmit; practice
    // still wipes the board for a fresh attempt at the level.
    if (!isDaily) {
      const empty = emptyPattern(config.sounds, config.steps);
      playerRef.current = empty;
      setPlayer(empty);
    }
  }, [stop, config, isDaily, resetPeeks]);

  const nextLevel = useCallback(() => {
    stop();
    setLevel((l) => {
      const next = l + 1;
      savePracticeProgress({ level: next, hasBegun: true });
      return next;
    });
    setPhase("building");
  }, [stop]);

  // Tidy up the scheduler if the component tree unmounts mid-loop.
  useEffect(() => () => seqRef.current?.stop(), []);

  // iPhone lock/unlock: resync the look-ahead scheduler when audio wakes.
  useEffect(() => {
    const onWake = () => seqRef.current?.resyncClock();
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);
    return () => window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
  }, []);

  return {
    level,
    config,
    phase,
    isDaily,
    target,
    player,
    selected,
    playhead,
    source,
    score,
    isPlaying: source !== null,
    peekedSounds,
    peeksRemaining,
    isolatedSounds,
    canPeek,
    actions: {
      begin,
      playTarget,
      playPlayer,
      stop,
      toggleCell,
      selectSound: setSelected,
      isolateLayer,
      check,
      clear,
      retry,
      nextLevel,
    },
  };
}
