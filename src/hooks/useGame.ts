import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GamePhase, Pattern, Score, SoundId } from "../types";
import { audioEngine } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { generatePattern } from "../game/generator";
import { getDailyLevel, getLevel, levelSeed } from "../game/levels";
import { scorePattern } from "../game/scoring";

export type PlaySource = "target" | "player" | null;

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
  const [level, setLevel] = useState(
    puzzle.kind === "level" ? puzzle.level : 0
  );
  // Daily skips the intro screen — the home CTA already committed the player.
  const [phase, setPhase] = useState<GamePhase>(isDaily ? "building" : "intro");
  const [player, setPlayer] = useState<Pattern>({});
  const playerRef = useRef(player);
  playerRef.current = player;
  const [selected, setSelected] = useState<SoundId>("bass");
  const [playhead, setPlayhead] = useState(-1);
  const [source, setSource] = useState<PlaySource>(null);
  const [score, setScore] = useState<Score | null>(null);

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
    () => generatePattern(seed, config.genre, config.steps, config.sounds),
    [seed, config]
  );

  // Reset the working grid and selection whenever we move to a new level.
  useEffect(() => {
    const empty = emptyPattern(config.sounds, config.steps);
    playerRef.current = empty;
    setPlayer(empty);
    setSelected(config.sounds[0]);
    setScore(null);
  }, [config]);

  const stop = useCallback(() => {
    seqRef.current?.stop();
    setPlayhead(-1);
    setSource(null);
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

  const playTarget = useCallback(() => playPattern("target", target), [playPattern, target]);
  const playPlayer = useCallback(() => playPattern("player", player), [playPattern, player]);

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
      setPlayer((prev) => {
        const r = (prev[sound] ?? []).slice();
        r[step] = turningOn;
        return { ...prev, [sound]: r };
      });
      if (turningOn) {
        void audioEngine.resume().then(() =>
          audioEngine.trigger(sound, audioEngine.currentTime + 0.01)
        );
      }
    },
    []
  );

  const begin = useCallback(() => {
    void audioEngine.resume();
    setPhase("building");
  }, []);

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
    // Daily retry keeps the grid so players can tweak and resubmit; practice
    // still wipes the board for a fresh attempt at the level.
    if (!isDaily) {
      const empty = emptyPattern(config.sounds, config.steps);
      playerRef.current = empty;
      setPlayer(empty);
    }
  }, [stop, config, isDaily]);

  const nextLevel = useCallback(() => {
    stop();
    setLevel((l) => l + 1);
    setPhase("building");
  }, [stop]);

  // Tidy up the scheduler if the component tree unmounts mid-loop.
  useEffect(() => () => seqRef.current?.stop(), []);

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
    actions: {
      begin,
      playTarget,
      playPlayer,
      stop,
      toggleCell,
      selectSound: setSelected,
      check,
      clear,
      retry,
      nextLevel,
    },
  };
}
