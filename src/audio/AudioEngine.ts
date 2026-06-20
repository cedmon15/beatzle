import type { SoundId } from "../types";
import { VOICES, warmNoiseBuffer } from "./voices";

/** Dispatched when the audio clock is live again after lock/unlock or context rebuild. */
export const AUDIO_WAKE_EVENT = "groovle:audio-wake";

/**
 * Owns the single shared AudioContext and master gain for the whole app.
 *
 * Browsers block audio until a user gesture, so callers MUST invoke `resume()`
 * from within a click/tap handler before expecting sound (the UI does this on
 * the first transport interaction). `trigger()` is called by the Sequencer's
 * scheduler with precomputed AudioContext times for sample-accurate playback.
 *
 * iOS Safari uses an extra `interrupted` state when the screen locks; `resume()`
 * alone may not recover — rebuild the context from a user gesture when needed.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private warming = false;
  /** Last audio/wall clock pair — detects iOS "running" contexts with a frozen currentTime. */
  private clockSample: { wall: number; audio: number } | null = null;
  /** Set when unlock leaves a zombie context; cleared after rebuild on user gesture. */
  private pendingRebuild = false;

  /**
   * iOS can report running while currentTime stops after lock/unlock. Compare wall
   * vs audio clock between samples; callers rebuild when this returns true.
   */
  private noteClockSample(ctx: AudioContext): boolean {
    const wall = performance.now();
    const audio = ctx.currentTime;
    const prev = this.clockSample;
    this.clockSample = { wall, audio };
    if (!prev || ctx.state !== "running") return false;
    const wallDelta = wall - prev.wall;
    const audioDelta = audio - prev.audio;
    return wallDelta > 250 && audioDelta < 0.02;
  }

  /** iOS lock screen: auto-resume when the OS drops back to suspended, and resync loops. */
  private attachContextListeners(ctx: AudioContext): void {
    ctx.addEventListener("statechange", () => {
      if (ctx.state === "suspended") {
        void ctx.resume().then(() => this.onContextRunning(ctx));
      } else if (ctx.state === "interrupted") {
        // iPhone lock screen — first tap after unlock must rebuild, not just resume.
        this.pendingRebuild = true;
      } else if (ctx.state === "running") {
        this.onContextRunning(ctx);
      }
    });
  }

  /** After iOS returns to running, wake sequencers or flag a zombie clock for rebuild. */
  private onContextRunning(ctx: AudioContext): void {
    if (ctx.state !== "running" || document.visibilityState !== "visible") return;
    if (this.noteClockSample(ctx)) {
      this.pendingRebuild = true;
      return;
    }
    window.dispatchEvent(new CustomEvent(AUDIO_WAKE_EVENT));
  }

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
      this.attachContextListeners(this.ctx);
    }
    return this.ctx;
  }

  /** Close and recreate a stuck context (call from a user gesture on iOS). */
  private async rebuild(): Promise<void> {
    if (this.ctx) {
      try {
        await this.ctx.close();
      } catch {
        /* already closed */
      }
      this.ctx = null;
      this.master = null;
    }
    this.clockSample = null;
    this.pendingRebuild = false;
    const ctx = this.ensure();
    if (ctx.state !== "running") await ctx.resume();
    warmNoiseBuffer(ctx);
    window.dispatchEvent(new CustomEvent(AUDIO_WAKE_EVENT));
  }

  /**
   * Best-effort wake after screen unlock (no user gesture). Resumes when the OS
   * allows; sequencers listen for AUDIO_WAKE_EVENT to resync their clocks.
   */
  async recoverFromBackground(): Promise<void> {
    if (!this.ctx || document.visibilityState !== "visible") return;
    if (this.ctx.state !== "running") {
      try {
        await this.ctx.resume();
      } catch {
        /* iOS may reject resume without a gesture */
      }
    }
    if (this.ctx.state === "running") {
      this.onContextRunning(this.ctx);
    }
  }

  /** Called when the page hides so the next user tap rebuilds if iOS froze the clock. */
  markNeedsRecovery(): void {
    this.pendingRebuild = true;
  }

  /**
   * Resume (rebuilding when needed) then audition a sound — used for cell/palette
   * previews so the trigger always runs after recovery completes.
   */
  async preview(sound: SoundId): Promise<void> {
    await this.resume();
    const ctx = this.ctx;
    if (!ctx || !this.master || ctx.state !== "running") return;
    this.trigger(sound, ctx.currentTime + 0.05);
  }

  /** Resume playback (call from a user gesture). Rebuilds if iOS leaves context interrupted. */
  async resume(): Promise<void> {
    const ctx = this.ensure();
    const before = ctx.state;
    if (before !== "running") await ctx.resume();
    const afterState = this.ctx?.state ?? before;
    if (afterState !== "running") {
      await this.rebuild();
    } else if (this.pendingRebuild || this.noteClockSample(ctx)) {
      await this.rebuild();
    }
  }

  /** Current audio clock time; used by the Sequencer to schedule ahead. */
  get currentTime(): number {
    return this.ensure().currentTime;
  }

  get context(): AudioContext {
    return this.ensure();
  }

  /**
   * Unlock audio after a menu/navigation click. Deferred to a microtask so the
   * mode switch paints immediately; cold-start (~200ms) runs right after while
   * the user gesture is still active, before they reach the grid.
   */
  warmup(): void {
    if (this.ctx || this.warming) return;
    this.warming = true;
    queueMicrotask(() => {
      void this.resume()
        .then(() => warmNoiseBuffer(this.context))
        .finally(() => {
          this.warming = false;
        });
    });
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

// iPhone lock/unlock: recover audio on wake; flag rebuild when the screen locks.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void audioEngine.recoverFromBackground();
  } else {
    audioEngine.markNeedsRecovery();
  }
});
