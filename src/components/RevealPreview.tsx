import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Pattern, SoundId } from "../types";
import type { RedactedRoom } from "../game/versusTypes";
import { VERSUS_MELODY_GENRE } from "../game/versusTypes";
import type { QualityBreakdown } from "../game/quality";
import { audioEngine } from "../audio/AudioEngine";
import { Sequencer } from "../audio/Sequencer";
import { makeMelody } from "../game/melody";
import { Header } from "./Header";
import { VersusResult } from "./VersusResult";

// Dev-only quick preview of the result reveal — renders the REAL VersusResult
// with a fabricated finished room so you can watch the drumroll → grading →
// crown and hear the bed + win/loss sting without playing a whole match.
// Reached from the Reveal lab (#/revlab) "Preview reveal" buttons.

const KIT: SoundId[] = ["bass", "snare", "hat", "clap", "openHat", "sub"];
const STEPS = 32;

function row(...on: number[]): boolean[] {
  const r = new Array(STEPS).fill(false);
  for (const i of on) r[i] = true;
  return r;
}

const BEAT_YOU: Pattern = {
  bass: row(0, 4, 8, 12, 16, 20, 24, 28),
  hat: row(0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30),
  clap: row(4, 12, 20, 28),
  openHat: row(2, 6, 10, 14, 18, 22, 26, 30),
  sub: row(0, 8, 16, 24),
};
const BEAT_RIVAL: Pattern = {
  bass: row(0, 8, 16, 24),
  hat: row(0, 4, 8, 12, 16, 20, 24, 28),
  clap: row(4, 12, 20, 28),
  sub: row(0, 16),
};

function breakdown(total: number, scale = 1): QualityBreakdown {
  return {
    total,
    components: {
      foundation: 22 * scale,
      vibe: 13 * scale,
      timekeeping: 13 * scale,
      groove: 12 * scale,
      density: 12 * scale,
      coverage: 13 * scale,
    },
    max: {
      foundation: 25,
      vibe: 15,
      timekeeping: 15,
      groove: 15,
      density: 15,
      coverage: 15,
    },
  };
}

function mockRoom(outcome: "win" | "loss"): RedactedRoom {
  const youWin = outcome === "win";
  return {
    id: "PREVIEW",
    phase: "done",
    matchMode: "standard",
    judge: "algo",
    bpm: 110,
    steps: STEPS,
    buildSeconds: 180,
    seed: 12345,
    kit: KIT,
    players: [
      { name: "You", ready: true, you: true, submitted: true, closedVoting: false, connected: true, bpm: 110 },
      { name: "Rival", ready: true, you: false, submitted: true, closedVoting: false, connected: true, bpm: 110 },
    ],
    isQueueMatch: false,
    you: 0,
    result: youWin
      ? { winner: 0, breakdown: [breakdown(87), breakdown(63, 0.72)] }
      : { winner: 1, breakdown: [breakdown(61, 0.7), breakdown(88)] },
  };
}

export function RevealPreview({
  outcome,
  onExit,
}: {
  outcome: "win" | "loss";
  onExit: () => void;
}) {
  const [runId, setRunId] = useState(0);
  const room = useMemo(() => mockRoom(outcome), [outcome]);
  const revealedBeat = useCallback(
    (idx: 0 | 1) => ({ pattern: idx === 0 ? BEAT_YOU : BEAT_RIVAL, kit: KIT }),
    []
  );

  // Real beat playback (the ▶ Play buttons) — mirrors useVersus so the preview
  // isn't a dead stub.
  const seqRef = useRef<Sequencer>();
  if (!seqRef.current) seqRef.current = new Sequencer();
  const [playing, setPlaying] = useState<0 | 1 | null>(null);
  const [playhead, setPlayhead] = useState(-1);
  const melody = useMemo(
    () => makeMelody(VERSUS_MELODY_GENRE, STEPS, room.seed),
    [room.seed]
  );
  const stopPlayback = useCallback(() => {
    seqRef.current?.stop();
    setPlaying(null);
    setPlayhead(-1);
  }, []);
  const playBeat = useCallback(
    async (idx: 0 | 1) => {
      await audioEngine.resume();
      seqRef.current?.stop();
      const bpm = room.players[idx]?.bpm ?? room.bpm;
      seqRef.current?.start(idx === 0 ? BEAT_YOU : BEAT_RIVAL, STEPS, bpm, {
        loop: true,
        onStep: setPlayhead,
        melody,
      });
      setPlaying(idx);
    },
    [room, melody]
  );
  useEffect(() => () => seqRef.current?.stop(), []);

  return (
    <>
      <Header mode="revlab" onHome={onExit} />
      <main className="stage">
        <div className="build-prompt">
          <b>Reveal preview.</b>
          <span>
            Dev — the real result screen with a mocked{" "}
            {outcome === "win" ? "win" : "loss"}. Click <b>Next ▸</b> through the
            drumroll to reach the crown.
          </span>
        </div>
        <VersusResult
          key={`${outcome}-${runId}`}
          room={room}
          you={0}
          playing={playing}
          playhead={playhead}
          revealedBeat={revealedBeat}
          onPlayBeat={(idx) => void playBeat(idx)}
          onStop={stopPlayback}
          onHome={onExit}
          onNewMatch={() => {
            stopPlayback();
            setRunId((n) => n + 1);
          }}
        />
      </main>
    </>
  );
}
