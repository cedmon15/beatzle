import type { SoundId } from "../types";
import { VOICES } from "./voices";

/**
 * Owns the single shared AudioContext and master gain for the whole app.
 *
 * Browsers block audio until a user gesture, so callers MUST invoke `resume()`
 * from within a click/tap handler before expecting sound (the UI does this on
 * the first transport interaction). `trigger()` is called by the Sequencer's
 * scheduler with precomputed AudioContext times for sample-accurate playback.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;

  /** Lazily create the context (only valid inside a user gesture on some browsers). */
  private ensure(): AudioContext {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  /** Resume playback (call from a user gesture). Returns the live context time base. */
  async resume(): Promise<void> {
    const ctx = this.ensure();
    if (ctx.state === "suspended") await ctx.resume();
  }

  /** Current audio clock time; used by the Sequencer to schedule ahead. */
  get currentTime(): number {
    return this.ensure().currentTime;
  }

  get context(): AudioContext {
    return this.ensure();
  }

  /** Schedule a single hit of `sound` at audio-clock time `time`. */
  trigger(sound: SoundId, time: number): void {
    const ctx = this.ensure();
    if (!this.master) return;
    VOICES[sound](ctx, time, this.master);
  }
}

/** App-wide singleton so every component shares one AudioContext. */
export const audioEngine = new AudioEngine();
