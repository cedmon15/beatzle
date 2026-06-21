import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GamePhase, Pattern, Score, SoundId } from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { generateDailyPattern, generatePattern } from "../game/generator";
import { makeMelody } from "../game/melody";
import { isPracticeLevelUnlocked } from "../game/dev";
import { getDailyLevel, getLevel, levelSeed } from "../game/levels";
import {
  loadPracticeProgress,
  PRACTICE_PROGRESS_STORAGE_KEY,
  savePracticeProgress,
} from "../game/practiceProgress";
import { scorePattern } from "../game/scoring";

export type PlaySource = "target" | "player" | null;

/** Daily puzzle: number of submits allowed before the final result locks in. */
export const DAILY_MAX_TRIES = 3;

/** A scored attempt plus the grid that produced it (used to keep the player's best). */
interface AttemptResult {
  score: Score;
  player: Pattern;
}

/** Vague per-submit feedback shown inline between daily tries (never reveals cells). */
export interface AttemptFeedback {
  accuracy: number;
  /** Missed + extra hits — "how many spots are wrong" without saying which. */
  wrong: number;
}

/** Layer peeks per attempt — half the kit size, rounded up (scales with instruments). */
export function maxPeeksForSoundCount(soundCount: number): number {
  return Math.ceil(soundCount / 2);
}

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
  /** Saved frontier — highest Continue point; can exceed session level during replay. */
  const [frontierLevel, setFrontierLevel] = useState(() =>
    puzzle.kind === "level" ? savedPractice!.level : 0
  );
  const [completedThrough, setCompletedThrough] = useState(() =>
    puzzle.kind === "level" ? savedPractice!.completedThrough : 0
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
  // Grid shown on the result screen: the live grid for practice, the best attempt
  // for daily (which may differ from the current grid).
  const [resultPlayer, setResultPlayer] = useState<Pattern>({});
  // Daily 3-try flow: attempts spent, the best attempt so far, and the inline
  // feedback for the most recent (non-final) submit.
  const [attemptsUsed, setAttemptsUsed] = useState(0);
  const [bestResult, setBestResult] = useState<AttemptResult | null>(null);
  const bestResultRef = useRef(bestResult);
  bestResultRef.current = bestResult;
  const [attemptFeedback, setAttemptFeedback] = useState<AttemptFeedback | null>(null);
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

  // Melody resolver: supplies the genre-appropriate note each melodic voice plays
  // per step. Keyed off genre + seed so the target's melody is stable/shareable.
  const melody = useMemo(
    () => makeMelody(config.genre, config.steps, seed),
    [config.genre, config.steps, seed]
  );

  const maxPeeks = maxPeeksForSoundCount(config.sounds.length);
  const peeksRemaining = maxPeeks - peekedSounds.size;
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
    setAttemptsUsed(0);
    setBestResult(null);
    setAttemptFeedback(null);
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
        melody,
      });
    },
    [config, melody]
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
      const remaining = maxPeeks - peekedSoundsRef.current.size;
      if (!alreadyPeeked && remaining <= 0) return;

      if (!alreadyPeeked) {
        setPeekedSounds((prev) => new Set([...prev, sound]));
      }
      const next = new Set([...current, sound]);
      setIsolatedSounds(next);
      seqRef.current?.updatePattern(filterPattern(t, next));
    },
    [canPeek, maxPeeks]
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
      // Editing the grid dismisses the inline attempt feedback (they're fixing it).
      setAttemptFeedback(null);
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
      savePracticeProgress({
        level: frontierLevel,
        hasBegun: true,
        completedThrough,
      });
    }
  }, [isDaily, frontierLevel, completedThrough]);

  const check = useCallback(() => {
    stop();
    const s = scorePattern(target, player, config.sounds, config.steps);
    if (!isDaily) {
      setResultPlayer(player);
      setScore(s);
      setPhase("result");
      return;
    }
    // Daily: 3 tries. Track the best attempt; show inline feedback until the
    // final submit (tries exhausted or a perfect match), then reveal the result
    // for the highest-% attempt — not necessarily the most recent one.
    const used = attemptsUsed + 1;
    setAttemptsUsed(used);
    const prevBest = bestResultRef.current;
    const best =
      !prevBest || s.accuracy > prevBest.score.accuracy
        ? { score: s, player }
        : prevBest;
    setBestResult(best);
    const isFinal = used >= DAILY_MAX_TRIES || s.accuracy === 100;
    if (isFinal) {
      setResultPlayer(best.player);
      setScore(best.score);
      setPhase("result");
    } else {
      setAttemptFeedback({ accuracy: s.accuracy, wrong: s.missed + s.extra });
    }
  }, [stop, target, player, config, isDaily, attemptsUsed]);

  const dismissAttemptFeedback = useCallback(() => setAttemptFeedback(null), []);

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
    const cleared = Math.max(completedThrough, level);
    const next = level + 1;
    const newFrontier = Math.max(frontierLevel, next);
    setCompletedThrough(cleared);
    setFrontierLevel(newFrontier);
    setLevel(next);
    savePracticeProgress({
      level: newFrontier,
      hasBegun: true,
      completedThrough: cleared,
    });
    setPhase("building");
  }, [stop, completedThrough, level, frontierLevel]);

  const selectLevel = useCallback(
    (n: number) => {
      if (isDaily) return;
      if (!isPracticeLevelUnlocked(n, completedThrough) || n === level) return;
      stop();
      setScore(null);
      setLevel(n);
      setPhase("building");
    },
    [isDaily, completedThrough, level, stop]
  );

  // Another tab may advance practice progress — refresh unlock highlights only.
  useEffect(() => {
    if (isDaily) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== PRACTICE_PROGRESS_STORAGE_KEY) return;
      const saved = loadPracticeProgress();
      setFrontierLevel(saved.level);
      setCompletedThrough(saved.completedThrough);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [isDaily]);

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
    frontierLevel,
    completedThrough,
    config,
    phase,
    isDaily,
    target,
    player,
    selected,
    playhead,
    source,
    score,
    resultPlayer,
    attemptsUsed,
    triesRemaining: DAILY_MAX_TRIES - attemptsUsed,
    attemptFeedback,
    isPlaying: source !== null,
    peekedSounds,
    maxPeeks,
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
      dismissAttemptFeedback,
      clear,
      retry,
      nextLevel,
      selectLevel,
    },
  };
}
