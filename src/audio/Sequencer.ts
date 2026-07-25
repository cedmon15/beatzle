import type { Pattern, SoundId } from "../types";
import type { MelodyResolver } from "../game/melody";
import { barSlotsFor, barsForSteps } from "../game/grid";
import { durationStepsOf, spanOf } from "../game/generator";
import { audioEngine } from "./AudioEngine";

/**
 * Look-ahead step sequencer ("A Tale of Two Clocks" pattern). A coarse JS timer
 * (setInterval) periodically scans a short window ahead on the precise audio
 * clock and schedules any hits that fall inside it. This keeps timing tight
 * even when the main thread is busy (React re-renders, etc.).
 *
 * Used by useGame to preview the target loop and play back the player's grid.
 * `onStep` fires (roughly in sync) so the UI can animate the playhead column.
 */
export class Sequencer {
  private timer: number | null = null;
  private nextStepTime = 0;
  private currentStep = 0;
  private pattern: Pattern = {};
  private steps = 16;
  private bpm = 100;
  private loop = true;
  private onStep?: (step: number) => void;
  private onDone?: () => void;
  /** Cosmetic playhead sub-steps per audio step (e.g. 4 for a spread 4-step grid). */
  private subPerStep = 1;
  /** Bumped on every stop so cosmetic ticks queued for a finished run are dropped. */
  private playToken = 0;
  /** Resolves the note (Hz) a melodic sound plays on a step; undefined = percussion. */
  private melody?: MelodyResolver;
  /** Optional per-hit gain (<1) — the reveal bed plays quietly under the sting. */
  private gain?: number;
  /** False until the audio clock is confirmed advancing; gates the first anchor. */
  private anchored = false;
  /** currentTime captured at start; the clock is "live" once it ticks past this. */
  private startClock = 0;

  private readonly lookahead = 25; // ms between scheduler scans
  private readonly scheduleAheadTime = 0.1; // seconds of audio scheduled ahead

  /**
   * Seconds per step. A grid spans `barsForSteps(steps)` bars of 4 beats, split
   * evenly into `steps` cells — so a 16-step grid is one bar of 16th notes and a
   * 32-step grid is two bars of 16th notes (longer, not faster). For every grid
   * up to one bar this is identical to the old `((60/bpm)*4)/steps`.
   */
  private get secondsPerStep(): number {
    return ((60 / this.bpm) * 4 * barsForSteps(this.steps)) / this.steps;
  }

  start(
    pattern: Pattern,
    steps: number,
    bpm: number,
    opts?: {
      loop?: boolean;
      onStep?: (step: number) => void;
      onDone?: () => void;
      melody?: MelodyResolver;
      /** Per-hit gain (<1) for the whole loop; used by the reveal bed. */
      gain?: number;
    }
  ): void {
    this.stop();
    this.pattern = pattern;
    this.steps = steps;
    this.bpm = bpm;
    this.loop = opts?.loop ?? true;
    this.onStep = opts?.onStep;
    this.onDone = opts?.onDone;
    this.melody = opts?.melody;
    this.gain = opts?.gain;
    // Cosmetic playhead runs at the grid's display resolution (16th-note slots), so
    // a low-res grid advances the highlight one slot at a time across its spread.
    this.subPerStep = Math.max(1, Math.round(barSlotsFor(steps) / steps));
    this.currentStep = 0;
    // Anchor on the first scan that sees a live clock, not here: a freshly created
    // AudioContext reports a frozen currentTime (~100-400ms) while the device spins
    // up. Anchoring against it lets the wall-clock cosmetic playhead race ahead of
    // the stalled scheduler, which reads as a mid-sweep freeze on the first play.
    this.anchored = false;
    this.startClock = audioEngine.currentTime;
    this.timer = window.setInterval(() => this.scan(), this.lookahead);
  }

  stop(): void {
    // Invalidate any cosmetic ticks still queued from this run.
    this.playToken += 1;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Swap the pattern mid-loop without restarting (used by the sandbox so cell
   * edits are heard on the next pass instead of snapping the playhead back to 0).
   */
  updatePattern(pattern: Pattern): void {
    this.pattern = pattern;
  }

  /** Change tempo on the fly (sandbox BPM slider). Takes effect next step. */
  setBpm(bpm: number): void {
    this.bpm = bpm;
  }

  /**
   * Switch loop mode on a running playback (the loop toggle in the grid header).
   * Takes effect at the next bar boundary: flipping to once lets the current
   * pass finish then stops; flipping to loop keeps it going.
   */
  setLoop(loop: boolean): void {
    this.loop = loop;
  }

  /** Swap the melody resolver mid-loop (sandbox genre change). Next step uses it. */
  setMelody(melody: MelodyResolver | undefined): void {
    this.melody = melody;
  }

  get isPlaying(): boolean {
    return this.timer !== null;
  }

  /**
   * Re-anchor the scheduler after lock/unlock or context rebuild (iOS resets or
   * freezes currentTime while interrupted). Called via AUDIO_WAKE_EVENT.
   */
  resyncClock(): void {
    if (!this.isPlaying) return;
    this.nextStepTime = audioEngine.currentTime + 0.06;
  }

  private scan(): void {
    const now = audioEngine.currentTime;
    if (!this.anchored) {
      // Wait for the audio clock to actually advance before scheduling. A warm
      // context clears this on the first scan (no behavior change); a cold one
      // turns its startup latency into a brief pause before the playhead moves
      // rather than a freeze partway through the first step's sweep.
      if (now <= this.startClock) return;
      this.anchored = true;
      this.nextStepTime = now + 0.06;
    }
    while (this.nextStepTime < now + this.scheduleAheadTime) {
      this.scheduleStep(this.currentStep, this.nextStepTime);
      this.advance();
    }
  }

  private scheduleStep(step: number, time: number): void {
    for (const id of Object.keys(this.pattern) as SoundId[]) {
      if (!this.pattern[id]?.[step]) continue;
      // Placement span controls valid onsets, while playback length may differ:
      // the one-cell Riser experiment keeps its existing beat-long sweep.
      const span = spanOf(id);
      if (span > 1 && step % span !== 0) continue;
      const durationSteps = durationStepsOf(id);
      const durSec =
        durationSteps > 1 ? this.secondsPerStep * durationSteps : undefined;
      audioEngine.trigger(id, time, this.melody?.(id, step), durSec, this.gain);
    }
    // Notify UI close to when the hit is heard. setTimeout is coarse but the
    // playhead is purely cosmetic, so slight drift is acceptable. Spread grids tick
    // several display slots per audio step so the highlight moves one cell at a time
    // across the empty slots between hits.
    const subDur = this.secondsPerStep / this.subPerStep;
    const token = this.playToken;
    for (let k = 0; k < this.subPerStep; k++) {
      const slot = step * this.subPerStep + k;
      const delayMs = Math.max(0, (time + k * subDur - audioEngine.currentTime) * 1000);
      window.setTimeout(() => {
        if (this.playToken === token) this.onStep?.(slot);
      }, delayMs);
    }
  }

  private advance(): void {
    this.nextStepTime += this.secondsPerStep;
    this.currentStep += 1;
    if (this.currentStep >= this.steps) {
      if (this.loop) {
        this.currentStep = 0;
      } else {
        // Stop after the final step has had time to ring out. Tag the deferred
        // stop with the current play token so a new run started during the
        // ring-out window (e.g. tapping "Play yours" as a one-shot ends) isn't
        // torn down by this stale completion.
        const token = this.playToken;
        const stopDelay = Math.max(
          0,
          (this.nextStepTime - audioEngine.currentTime) * 1000
        );
        window.setTimeout(() => {
          if (this.playToken !== token) return;
          this.stop();
          this.onDone?.();
        }, stopDelay);
        this.currentStep = 0;
        this.stopScanningOnly();
      }
    }
  }

  /** Stop the scan loop but defer the onDone callback (used for one-shot play). */
  private stopScanningOnly(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }
}
