import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GamePhase, Pattern, Score, SoundId } from "../types";
import { audioEngine } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { generatePattern } from "../game/generator";
import { getLevel, levelSeed } from "../game/levels";
import { scorePattern } from "../game/scoring";

export type PlaySource = "target" | "player" | null;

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
export function useGame(startLevel = 1) {
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  const [level, setLevel] = useState(startLevel);
  const [phase, setPhase] = useState<GamePhase>("intro");
  const [player, setPlayer] = useState<Pattern>({});
  const [selected, setSelected] = useState<SoundId>("bass");
  const [playhead, setPlayhead] = useState(-1);
  const [source, setSource] = useState<PlaySource>(null);
  const [score, setScore] = useState<Score | null>(null);

  const config = useMemo(() => getLevel(level), [level]);
  // Target is derived deterministically from the level seed so it's stable and
  // shareable; regenerated only when the level changes.
  const target = useMemo(
    () => generatePattern(levelSeed(level), config.genre, config.steps, config.sounds),
    [level, config]
  );

  // Reset the working grid and selection whenever we move to a new level.
  useEffect(() => {
    setPlayer(emptyPattern(config.sounds, config.steps));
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
      setPlayer((prev) => {
        const row = (prev[sound] ?? []).slice();
        const turningOn = !row[step];
        row[step] = turningOn;
        if (turningOn) {
          void audioEngine.resume().then(() =>
            audioEngine.trigger(sound, audioEngine.currentTime + 0.01)
          );
        }
        return { ...prev, [sound]: row };
      });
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

  const retry = useCallback(() => {
    stop();
    setPlayer(emptyPattern(config.sounds, config.steps));
    setScore(null);
    setPhase("building");
  }, [stop, config]);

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
      retry,
      nextLevel,
    },
  };
}
