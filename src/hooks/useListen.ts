import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import type { ListenBeat } from "../game/listenShare";
import { makeMelody } from "../game/melody";
import { fetchListenShare } from "../lib/shareApi";
import { ApiError } from "../lib/versusApi";

// Feature: short listen links — load a minted beat and play/stop it. The screen
// shows a live spectrum meter, never the pattern, so nothing here is exposed
// that would let a listener read the hits off the page.

export type ListenStatus = "loading" | "ready" | "missing" | "error";

export function useListen(beatId: string | undefined) {
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();

  const [status, setStatus] = useState<ListenStatus>(
    beatId ? "loading" : "missing"
  );
  const [beat, setBeat] = useState<ListenBeat | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!beatId) {
      setStatus("missing");
      setBeat(null);
      return;
    }
    let cancelled = false;
    setStatus("loading");
    setBeat(null);
    setPlaying(false);
    seqRef.current?.stop();

    fetchListenShare(beatId)
      .then((b) => {
        if (cancelled) return;
        setBeat(b);
        setStatus("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        // 404 → expired/unknown link; anything else is a soft "couldn't load".
        setStatus(
          err instanceof ApiError && err.status === 404 ? "missing" : "error"
        );
      });

    return () => {
      cancelled = true;
    };
  }, [beatId]);

  const melody = useMemo(
    () =>
      beat ? makeMelody(beat.genre, beat.steps, beat.seed) : undefined,
    [beat]
  );

  const stop = useCallback(() => {
    seqRef.current?.stop();
    setPlaying(false);
  }, []);

  const play = useCallback(async () => {
    if (!beat || !melody) return;
    await audioEngine.resume();
    seqRef.current?.stop();
    setPlaying(true);
    // No `onStep`: the meter animates off the analyser in its own rAF, so a
    // per-step setState here would only re-render the screen 8×/second.
    seqRef.current?.start(beat.pattern, beat.steps, beat.bpm, {
      loop: true,
      melody,
    });
  }, [beat, melody]);

  const toggle = useCallback(() => {
    if (playing) stop();
    else void play();
  }, [playing, play, stop]);

  useEffect(() => () => seqRef.current?.stop(), []);

  useEffect(() => {
    const onWake = () => seqRef.current?.resyncClock();
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);
    return () => window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
  }, []);

  // Beat id change or unmount while looping — stop so we don't leak audio.
  useEffect(() => {
    return () => {
      seqRef.current?.stop();
    };
  }, [beatId]);

  return {
    status,
    beat,
    playing,
    toggle,
    stop,
  };
}
