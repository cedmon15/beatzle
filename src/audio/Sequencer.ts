import type { Pattern, SoundId } from "../types";
import type { MelodyResolver } from "../game/melody";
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
  /** Resolves the note (Hz) a melodic sound plays on a step; undefined = percussion. */
  private melody?: MelodyResolver;

  private readonly lookahead = 25; // ms between scheduler scans
  private readonly scheduleAheadTime = 0.1; // seconds of audio scheduled ahead

  /** Seconds per step. Treats a "bar" as 4 beats split evenly into `steps`. */
  private get secondsPerStep(): number {
    return ((60 / this.bpm) * 4) / this.steps;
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
    this.currentStep = 0;
    this.nextStepTime = audioEngine.currentTime + 0.06;
    this.timer = window.setInterval(() => this.scan(), this.lookahead);
  }

  stop(): void {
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
    while (this.nextStepTime < now + this.scheduleAheadTime) {
      this.scheduleStep(this.currentStep, this.nextStepTime);
      this.advance();
    }
  }

  private scheduleStep(step: number, time: number): void {
    for (const id of Object.keys(this.pattern) as SoundId[]) {
      if (this.pattern[id]?.[step]) {
        audioEngine.trigger(id, time, this.melody?.(id, step));
      }
    }
    // Notify UI close to when the hit is heard. setTimeout is coarse but the
    // playhead is purely cosmetic, so slight drift is acceptable.
    const delayMs = Math.max(0, (time - audioEngine.currentTime) * 1000);
    window.setTimeout(() => this.onStep?.(step), delayMs);
  }

  private advance(): void {
    this.nextStepTime += this.secondsPerStep;
    this.currentStep += 1;
    if (this.currentStep >= this.steps) {
      if (this.loop) {
        this.currentStep = 0;
      } else {
        // Stop after the final step has had time to ring out.
        const stopDelay = Math.max(
          0,
          (this.nextStepTime - audioEngine.currentTime) * 1000
        );
        window.setTimeout(() => {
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
