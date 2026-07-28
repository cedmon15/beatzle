import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CellResult,
  GamePhase,
  LevelConfig,
  Pattern,
  Score,
  SoundId,
} from "../types";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import {
  challengeProgressKey,
  loadChallengeProgress,
  saveChallengeProgress,
  type ChallengeSlot,
} from "../game/dailyProgress";
import { recordDailyResult } from "../game/dailyStreak";
import { getDeviceToken } from "../game/deviceToken";
import { generateDailyPattern, generatePattern } from "../game/generator";
import { makeMelody } from "../game/melody";
import {
  clearCells as clearPatternCells,
  moveCells as movePatternCells,
  stampCells as stampPatternCells,
  type CellRef,
} from "../game/patternEdit";
import type { StampMode } from "./useGridSelection";
import { isPracticeLevelUnlocked, MAX_PRACTICE_LEVEL } from "../game/dev";
import {
  getDailyLevel,
  getLevel,
  getPersonalLevel,
  levelSeed,
} from "../game/levels";
import {
  loadPracticeProgress,
  markLevelCompleted,
  PRACTICE_PROGRESS_STORAGE_KEY,
  savePracticeProgress,
} from "../game/practiceProgress";
import { scorePattern } from "../game/scoring";
import { markSubmitted } from "../game/firstVisit";
import { usePatternHistory } from "./usePatternHistory";
export type PlaySource = "target" | "player" | null;
/** Daily puzzle: one submit before the final result locks in. */
export const DAILY_MAX_TRIES = 1;
/** Personal Challenge: three submits with between-try feedback. */
export const PERSONAL_MAX_TRIES = 3;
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
  /** Daily row feedback consumes this without revealing individual missing cells. */
  perCell: CellResult[];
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
 * supports Next; "daily" is the single date-seeded puzzle shared by everyone;
 * "personal" is the bonus puzzle seeded from this device's token, unlocked by
 * finishing the daily. Daily and personal share the entire 3-try challenge flow
 * (see isChallenge below) and differ only in where their config and save slot
 * come from. App picks one when routing to a mode; switching modes remounts the
 * screen.
 */
export type Puzzle =
  | { kind: "level"; level: number }
  | { kind: "daily" }
  | { kind: "personal" };
/** Build an all-false grid for the given sounds/steps (the player starts empty). */
function emptyPattern(sounds: SoundId[], steps: number): Pattern {
  const p: Pattern = {};
  for (const id of sounds) p[id] = new Array(steps).fill(false);
  return p;
}
/** L1 = one-shot. L2–L3 unlock loop but start off (isolation lesson needs one-shot). L4+ loops by default. */
function defaultLoopPlayback(level: number): boolean {
  return level > 3;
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
  const isPersonal = puzzle.kind === "personal";
  /** Challenge chrome (peeks, best-attempt, result modal) — try budget differs below. */
  const isChallenge = isDaily || isPersonal;
  // Daily is one-shot; personal keeps the 3-try between-submit feedback loop.
  const maxTries = isPersonal ? PERSONAL_MAX_TRIES : DAILY_MAX_TRIES;
  /** Which save slot this run reads and writes (null for practice levels). */
  const slot: ChallengeSlot | null = isDaily
    ? "daily"
    : isPersonal
      ? "personal"
      : null;
  // Each challenge puzzle is fixed for the session (seeded by today's date, plus
  // the device token for personal). Computing once keeps config/seed stable across
  // renders. The personal build is skipped off the personal screen because it
  // mints the device token, and nothing else here needs one.
  const daily = useMemo(() => getDailyLevel(), []);
  const personal = useMemo(
    () => (isPersonal ? getPersonalLevel(getDeviceToken()) : null),
    [isPersonal]
  );
  const challenge = isPersonal ? personal! : daily;
  // Challenges read browser storage once on mount so returning players resume
  // today's grid.
  const savedDaily = useMemo(
    () =>
      slot ? loadChallengeProgress(slot, challenge.sounds, challenge.steps) : null,
    [slot, challenge.sounds, challenge.steps]
  );
  // Which config the working grid has already been initialized for. Identity, not
  // a one-shot flag: Strict Mode double-invokes mount effects, and a "skip the
  // reset once" boolean gets spent by the first pass, so the second pass wiped the
  // save we had just hydrated (an F5 on the daily lost the day's tries).
  const resetForConfigRef = useRef<LevelConfig | null>(null);
  const bestHydratedRef = useRef(false);
  // Practice reads browser storage once on mount so returning players jump back
  // to their last level.
  const savedPractice = useMemo(
    () => (puzzle.kind === "level" ? loadPracticeProgress() : null),
    [puzzle.kind]
  );
  const [level, setLevel] = useState(() =>
    puzzle.kind === "level"
      ? Math.min(savedPractice!.level, MAX_PRACTICE_LEVEL)
      : 0
  );
  /** Saved frontier — highest Continue point; can exceed session level during replay. */
  const [frontierLevel, setFrontierLevel] = useState(() =>
    puzzle.kind === "level"
      ? Math.min(savedPractice!.level, MAX_PRACTICE_LEVEL)
      : 0
  );
  /** Levels the player has individually cleared (drives picker ✓ marks). */
  const [completedLevels, setCompletedLevels] = useState<number[]>(() =>
    puzzle.kind === "level" ? savedPractice!.completedLevels : []
  );
  // Challenges skip intro (home CTA committed them). Resumed practice skips it too.
  const [phase, setPhase] = useState<GamePhase>(() => {
    if (isChallenge) return "building";
    if (
      savedPractice &&
      (savedPractice.hasBegun || savedPractice.level > 1)
    ) {
      return "building";
    }
    return "intro";
  });
  const [player, setPlayer] = useState<Pattern>(() =>
    isChallenge && savedDaily ? savedDaily.player : {}
  );
  const playerRef = useRef(player);
  playerRef.current = player;
  const [selected, setSelected] = useState<SoundId>("bass");
  const [playhead, setPlayhead] = useState(-1);
  const [source, setSource] = useState<PlaySource>(null);
  const sourceRef = useRef<PlaySource>(null);
  sourceRef.current = source;
  // Whether playback loops continuously (default) or plays a single pass.
  // Applies to both "Play the beat" and "Play yours".
  const [loopPlayback, setLoopPlayback] = useState(() =>
    puzzle.kind === "level"
      ? defaultLoopPlayback(Math.min(savedPractice!.level, MAX_PRACTICE_LEVEL))
      : true
  );
  const loopPlaybackRef = useRef(loopPlayback);
  loopPlaybackRef.current = loopPlayback;
  const [score, setScore] = useState<Score | null>(null);
  // Grid shown on the result screen: the live grid for practice, the best attempt
  // for a challenge (which may differ from the current grid).
  const [resultPlayer, setResultPlayer] = useState<Pattern>({});
  // Challenge try flow: attempts spent, the best attempt so far, and the inline
  // feedback for the most recent (non-final) submit. Personal can show tip
  // between tries; daily exhausts on the first Check.
  const [attemptsUsed, setAttemptsUsed] = useState(() =>
    isChallenge && savedDaily ? savedDaily.attemptsUsed : 0
  );
  const [bestResult, setBestResult] = useState<AttemptResult | null>(null);
  const bestResultRef = useRef(bestResult);
  bestResultRef.current = bestResult;
  const [finalResultShown, setFinalResultShown] = useState(() =>
    isChallenge && savedDaily ? savedDaily.finalResultShown : false
  );
  const finalResultShownRef = useRef(finalResultShown);
  finalResultShownRef.current = finalResultShown;
  const [attemptFeedback, setAttemptFeedback] = useState<AttemptFeedback | null>(null);
  // Layer peek: unlocked instruments and active isolation set while target plays.
  const [peekedSounds, setPeekedSounds] = useState<Set<SoundId>>(() =>
    isChallenge && savedDaily ? new Set(savedDaily.peekedSounds) : new Set()
  );
  const [isolatedSounds, setIsolatedSounds] = useState<Set<SoundId>>(() => new Set());
  const peekedSoundsRef = useRef(peekedSounds);
  peekedSoundsRef.current = peekedSounds;
  const isolatedSoundsRef = useRef(isolatedSounds);
  isolatedSoundsRef.current = isolatedSounds;
  const config = useMemo(
    () => (isChallenge ? challenge : getLevel(level)),
    [isChallenge, challenge, level]
  );
  // One write path for every grid edit. Reads the live grid from a ref (not
  // inside setState): Strict Mode double-invokes updaters, and deriving the new
  // value in there flips a re-add back off. Editing the grid also dismisses the
  // inline attempt feedback (they're fixing it).
  const applyPlayer = useCallback((next: Pattern) => {
    setAttemptFeedback(null);
    playerRef.current = next;
    // Sync the sequencer immediately so the edit is not lost between setState
    // and the live-editing effect (scheduler scans every ~25ms while playing).
    if (seqRef.current?.isPlaying && sourceRef.current === "player") {
      seqRef.current.updatePattern(next);
    }
    setPlayer(next);
  }, []);
  // Ctrl+Z stack. Declared up here (not next to the edit actions) because the
  // effects below reset it whenever the grid is replaced by something that
  // isn't a player edit.
  const history = usePatternHistory({
    read: () => playerRef.current,
    apply: applyPlayer,
    sounds: config.sounds,
    steps: config.steps,
  });
  // Level 1 practice: one-shot playback only — Loop unlocks from level 2 onward.
  const loopEnabled = isChallenge || config.level > 1;
  const seed = isChallenge ? challenge.seed : levelSeed(level);
  // Target is derived deterministically from the seed so it's stable and
  // shareable; regenerated only when the puzzle (config/seed) changes.
  const target = useMemo(
    () =>
      isChallenge
        ? // requirePresence generation, so every kit member speaks at least once.
          generateDailyPattern(seed, config.genre, config.steps, config.sounds)
        : // Early guided levels ship a hand-authored target (teaching overlap + a
          // fair 100% gate); everything else generates deterministically from the seed.
          config.target ??
          generatePattern(seed, config.genre, config.steps, config.sounds),
    [isChallenge, seed, config]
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
  // Isolation (layer-peek) is introduced on level 3: hidden on the bare-bones L1/L2
  // (where it confused players), always available on the challenge puzzles.
  const canPeek = config.sounds.length > 1 && (isChallenge || config.level >= 3);
  // A layer counts against the budget once it's revealed (heard in isolation) or
  // armed (toggled on, awaiting playback). You can arm another only under the cap.
  const revealedOrArmed = (() => {
    const u = new Set(peekedSounds);
    for (const s of isolatedSounds) u.add(s);
    return u.size;
  })();
  const canArmMore = revealedOrArmed < maxPeeks;
  const resetPeeks = useCallback(() => {
    setPeekedSounds(new Set());
    setIsolatedSounds(new Set());
  }, []);
  // Rebuild bestResult from storage once target is available (perCell needs scoring).
  useEffect(() => {
    if (bestHydratedRef.current || !isChallenge || !savedDaily?.bestPlayer) return;
    bestHydratedRef.current = true;
    const s = scorePattern(
      target,
      savedDaily.bestPlayer,
      config.sounds,
      config.steps
    );
    setBestResult({ score: s, player: savedDaily.bestPlayer });
  }, [isChallenge, savedDaily, target, config]);
  // Reset the working grid and selection whenever we move to a new puzzle.
  // Challenges: keep the grid we hydrated from today's save; fresh days still reset.
  useEffect(() => {
    // Idempotent per config, so a repeated invocation of this effect can't wipe
    // state the first one deliberately preserved (see resetForConfigRef).
    if (resetForConfigRef.current === config) return;
    const isFirstConfig = resetForConfigRef.current === null;
    resetForConfigRef.current = config;
    // A new puzzle is a new kit and a new step count — undoing into the old
    // one would restore lanes this grid no longer renders.
    history.reset();
    if (isChallenge && isFirstConfig && savedDaily) {
      setSelected(config.sounds[0]);
      return;
    }
    const empty = emptyPattern(config.sounds, config.steps);
    playerRef.current = empty;
    setPlayer(empty);
    setSelected(config.sounds[0]);
    setScore(null);
    setAttemptsUsed(0);
    setBestResult(null);
    setFinalResultShown(false);
    setAttemptFeedback(null);
    resetPeeks();
  }, [config, history, resetPeeks, isChallenge, savedDaily]);
  // Sync loop mode to the level: L1 one-shot; L2–L3 off until the player toggles; L4+ on.
  useEffect(() => {
    if (isChallenge) return;
    setLoopPlayback(defaultLoopPlayback(config.level));
  }, [config.level, isChallenge]);
  // Persist challenge progress so menu → daily/personal resumes free play after
  // the official tries. Each slot writes its own key, so the two never collide.
  useEffect(() => {
    if (!slot) return;
    // Wait for bestResult hydration so we don't clobber a stored best on first paint.
    if (savedDaily?.bestPlayer && !bestHydratedRef.current) return;
    saveChallengeProgress(slot, {
      player,
      attemptsUsed,
      finalResultShown,
      bestPlayer: bestResult?.player ?? null,
      bestScore: bestResult?.score ?? null,
      peekedSounds,
      sounds: config.sounds,
      steps: config.steps,
    });
  }, [
    slot,
    player,
    attemptsUsed,
    finalResultShown,
    bestResult,
    peekedSounds,
    config.sounds,
    config.steps,
    savedDaily,
  ]);
  const stop = useCallback(() => {
    seqRef.current?.stop();
    setPlayhead(-1);
    setSource(null);
    // Keep isolatedSounds armed across stop so idle arming survives replay.
  }, []);
  const playPattern = useCallback(
    async (which: "target" | "player", pattern: Pattern, loop: boolean) => {
      await audioEngine.resume();
      seqRef.current?.stop();
      setSource(which);
      seqRef.current?.start(pattern, config.steps, config.bpm, {
        loop,
        onStep: setPlayhead,
        // One-shot playback rings out and resets the transport to idle so the
        // play button flips back from "Stop" on its own.
        onDone: () => {
          setPlayhead(-1);
          setSource(null);
        },
        melody,
      });
    },
    [config, melody]
  );
  const playTarget = useCallback(() => {
    const armed = isolatedSoundsRef.current;
    const t = targetRef.current;
    const loop = loopEnabled && loopPlaybackRef.current;
    // Spend peek budget when playback starts with armed isolations.
    if (armed.size > 0) {
      setPeekedSounds((prev) => new Set([...prev, ...armed]));
      void playPattern("target", filterPattern(t, armed), loop);
    } else {
      void playPattern("target", t, loop);
    }
  }, [playPattern, loopEnabled]);
  const playPlayer = useCallback(() => {
    // Keep armed isolations for the next target preview — player playback is never filtered.
    void playPattern("player", playerRef.current, loopEnabled && loopPlaybackRef.current);
  }, [playPattern, loopEnabled]);
  // Flip loop/once mode. If either beat is playing, update the running loop live.
  const toggleLoop = useCallback(() => {
    if (!loopEnabled) return;
    setLoopPlayback((prev) => {
      const next = !prev;
      if (sourceRef.current) seqRef.current?.setLoop(next);
      return next;
    });
  }, [loopEnabled]);
  // Layer peek: toggle target instruments in/out of the armed isolation set.
  const isolateLayer = useCallback(
    (sound: SoundId) => {
      if (!canPeek) return;
      const t = targetRef.current;
      const current = isolatedSoundsRef.current;
      const peeked = peekedSoundsRef.current;
      const playingTarget = sourceRef.current === "target";
      if (current.has(sound)) {
        const next = new Set(current);
        next.delete(sound);
        setIsolatedSounds(next);
        if (playingTarget) {
          seqRef.current?.updatePattern(
            next.size === 0 ? t : filterPattern(t, next)
          );
        }
        return;
      }
      // Arm cap: spent peeks + currently armed layers must stay under maxPeeks.
      const revealedOrArmedCount = new Set([...peeked, ...current]).size;
      if (
        !peeked.has(sound) &&
        !current.has(sound) &&
        revealedOrArmedCount >= maxPeeks
      ) {
        return;
      }
      const next = new Set([...current, sound]);
      setIsolatedSounds(next);
      // Mid-playback arming spends a peek immediately (beat is already playing).
      if (playingTarget) {
        if (!peeked.has(sound)) {
          setPeekedSounds((prev) => new Set([...prev, sound]));
        }
        seqRef.current?.updatePattern(filterPattern(t, next));
      }
    },
    [canPeek, maxPeeks]
  );
  /** Row-label audition — preview only, no isolation toggle. */
  const auditionSound = useCallback((sound: SoundId) => {
    void audioEngine.preview(sound);
  }, []);
  // Live editing: push grid changes into a running "Play yours" loop so edits
  // are heard on the next pass without stopping and restarting playback.
  useEffect(() => {
    if (source === "player") seqRef.current?.updatePattern(player);
  }, [player, source]);
  // Toggle a single (sound, step) cell and give immediate audio feedback so
  // placing a shape always makes the sound it represents.
  const toggleCell = useCallback(
    (sound: SoundId, step: number) => {
      history.record(playerRef.current);
      const row = (playerRef.current[sound] ?? []).slice();
      const turningOn = !row[step];
      row[step] = turningOn;
      applyPlayer({ ...playerRef.current, [sound]: row });
      if (turningOn) {
        // Preview on placement only when idle — suppress while any loop plays
        // so reference + placement don't stack into noise.
        const loopPlaying = seqRef.current?.isPlaying;
        if (!loopPlaying) {
          void audioEngine.preview(sound);
        }
      }
    },
    [applyPlayer, history]
  );
  // Desktop marquee tool: move a selected block (a drag) or repeat it (Ctrl+V).
  // The written cells go back to the overlay so the block keeps the selection.
  const stampCells = useCallback(
    (cells: CellRef[], dRow: number, dStep: number, mode: StampMode) => {
      const write = mode === "move" ? movePatternCells : stampPatternCells;
      const { pattern: next, stamped } = write(
        playerRef.current,
        config.sounds,
        config.steps,
        cells,
        dRow,
        dStep
      );
      if (next === playerRef.current) return [];
      history.record(playerRef.current, cells);
      applyPlayer(next);
      return stamped;
    },
    [applyPlayer, config.sounds, config.steps, history]
  );

  const clearCells = useCallback(
    (cells: CellRef[]) => {
      const next = clearPatternCells(playerRef.current, cells);
      if (next === playerRef.current) return;
      history.record(playerRef.current, cells);
      applyPlayer(next);
    },
    [applyPlayer, history]
  );

  const begin = useCallback(() => {
    void audioEngine.resume();
    setPhase("building");
    if (!isChallenge) {
      savePracticeProgress({
        level: frontierLevel,
        hasBegun: true,
        completedLevels,
      });
    }
  }, [isChallenge, frontierLevel, completedLevels]);
  // Returns whether this submit opens the result modal (vs. the inline challenge
  // attempt tip) and the accuracy shown — the screen keys the submit
  // celebration off both.
  const check = useCallback((): { opensResult: boolean; accuracy: number } => {
    stop();
    markSubmitted();
    const s = scorePattern(target, player, config.sounds, config.steps);
    if (!isChallenge) {
      setResultPlayer(player);
      setScore(s);
      setPhase("result");
      return { opensResult: true, accuracy: s.accuracy };
    }
    // Challenge: track best attempt. Early perfect opens the full result once
    // (Share). After the official try budget, every submit reopens the comparison.
    const used = attemptsUsed + 1;
    setAttemptsUsed(used);
    // Streak counts only within the official daily try(s) — post-result free play
    // can be resubmitted without limit, which would make a 90%+ day trivial to farm.
    // Fires on every official try (not just the last) so a strong first attempt
    // banks the day even if the player keeps tinkering; recordDailyResult is
    // idempotent per calendar day, so the extra calls are harmless.
    //
    // Daily only: the streak is about the shared puzzle, and the Personal
    // Challenge is a second gradeable beat on the same day — counting it too
    // would let one day bank the streak twice.
    if (isDaily && used <= maxTries) recordDailyResult(s.accuracy);
    const prevBest = bestResultRef.current;
    const best =
      !prevBest || s.accuracy > prevBest.score.accuracy
        ? { score: s, player }
        : prevBest;
    setBestResult(best);
    const exhausted = used >= maxTries;
    const earlyPerfect =
      s.accuracy === 100 &&
      used < maxTries &&
      !finalResultShownRef.current;
    if (exhausted) {
      if (!finalResultShownRef.current) setFinalResultShown(true);
      // Last official try shows the best grid; free-play submits show the current one.
      const display =
        used === maxTries ? best : { score: s, player };
      setResultPlayer(display.player);
      setScore(display.score);
      setPhase("result");
      return { opensResult: true, accuracy: display.score.accuracy };
    } else if (earlyPerfect) {
      setFinalResultShown(true);
      setResultPlayer(best.player);
      setScore(best.score);
      setPhase("result");
      return { opensResult: true, accuracy: best.score.accuracy };
    }
    setAttemptFeedback({
      accuracy: s.accuracy,
      wrong: s.missed + s.extra,
      perCell: s.perCell,
    });
    return { opensResult: false, accuracy: s.accuracy };
  }, [stop, target, player, config, isChallenge, isDaily, attemptsUsed, maxTries]);
  const dismissAttemptFeedback = useCallback(() => setAttemptFeedback(null), []);
  const clear = useCallback(() => {
    stop();
    history.record(playerRef.current);
    const empty = emptyPattern(config.sounds, config.steps);
    playerRef.current = empty;
    setPlayer(empty);
  }, [stop, config, history]);
  const retry = useCallback(() => {
    stop();
    setScore(null);
    setPhase("building");
    resetPeeks();
    // Retry keeps the grid so players can tweak and resubmit rather than
    // rebuild from scratch. Use the explicit "clear" action to wipe the board.
  }, [stop, resetPeeks]);
  /** Challenge: leave the result modal and keep editing today's grid (post-submit free play). */
  const continueChallenge = useCallback(() => {
    stop();
    setScore(null);
    setPhase("building");
  }, [stop]);
  const nextLevel = useCallback(() => {
    stop();
    // Mark only the level just cleared — not everything below it.
    const cleared = markLevelCompleted(completedLevels, level);
    const next = Math.min(level + 1, MAX_PRACTICE_LEVEL);
    const newFrontier = Math.max(frontierLevel, next);
    setCompletedLevels(cleared);
    setFrontierLevel(newFrontier);
    setLoopPlayback(defaultLoopPlayback(next));
    setLevel(next);
    savePracticeProgress({
      level: newFrontier,
      hasBegun: true,
      completedLevels: cleared,
    });
    setPhase("building");
  }, [stop, completedLevels, level, frontierLevel]);
  const selectLevel = useCallback(
    (n: number) => {
      if (isChallenge) return;
      if (!isPracticeLevelUnlocked(n, completedLevels) || n === level) return;
      stop();
      setScore(null);
      setLevel(n);
      setPhase("building");
    },
    [isChallenge, completedLevels, level, stop]
  );
  // Guided "How to play" tour: jump to the requested level and start building,
  // regardless of saved progress. Unlike selectLevel this has no n===level guard.
  const startTutorial = useCallback(
    (tutorialLevel = 1) => {
      if (isChallenge) return;
      stop();
      setScore(null);
      resetPeeks();
      setLoopPlayback(defaultLoopPlayback(tutorialLevel));
      setLevel(tutorialLevel);
      setPhase("building");
    },
    [isChallenge, stop, resetPeeks]
  );
  // Another tab may advance practice progress — refresh unlock highlights only.
  useEffect(() => {
    if (isChallenge) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== PRACTICE_PROGRESS_STORAGE_KEY) return;
      const saved = loadPracticeProgress();
      setFrontierLevel(saved.level);
      setCompletedLevels(saved.completedLevels);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [isChallenge]);
  // Cross-tab challenge sync: another tab may submit or edit today's grid. Keyed
  // to this run's slot, so a personal-tab edit never overwrites a daily tab.
  useEffect(() => {
    if (!slot) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key !== challengeProgressKey(slot)) return;
      const saved = loadChallengeProgress(slot, config.sounds, config.steps);
      if (!saved) return;
      // Another tab's edits arrive here; undoing across them would clobber work
      // this tab never saw.
      history.reset();
      playerRef.current = saved.player;
      setPlayer(saved.player);
      setAttemptsUsed(saved.attemptsUsed);
      setFinalResultShown(saved.finalResultShown);
      setPeekedSounds(new Set(saved.peekedSounds));
      if (saved.bestPlayer) {
        const scored = scorePattern(
          target,
          saved.bestPlayer,
          config.sounds,
          config.steps
        );
        setBestResult({ score: scored, player: saved.bestPlayer });
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [slot, config.sounds, config.steps, history, target]);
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
    completedLevels,
    config,
    /** Challenge/practice seed — result-screen beat ratings email this for recreate. */
    seed,
    phase,
    isDaily,
    isPersonal,
    isChallenge,
    target,
    melody,
    player,
    selected,
    playhead,
    source,
    loopPlayback,
    loopEnabled,
    score,
    resultPlayer,
    attemptsUsed,
    maxTries,
    triesRemaining: Math.max(0, maxTries - attemptsUsed),
    finalResultShown,
    attemptFeedback,
    isPlaying: source !== null,
    peekedSounds,
    maxPeeks,
    peeksRemaining,
    isolatedSounds,
    canPeek,
    canArmMore,
    actions: {
      begin,
      playTarget,
      playPlayer,
      toggleLoop,
      stop,
      toggleCell,
      stampCells,
      clearCells,
      undo: history.undo,
      selectSound: setSelected,
      isolateLayer,
      auditionSound,
      check,
      dismissAttemptFeedback,
      clear,
      retry,
      continueChallenge,
      nextLevel,
      selectLevel,
      startTutorial,
    },
  };
}
