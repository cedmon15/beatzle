import type { SoundId } from "../types";
import { VOICES, warmNoiseBuffer } from "./voices";
import { SOUND_ROLE } from "../game/generator";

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
  /** Kick-role voices (Boom/Punch/Thud) bypass ducking so they stay forward in dense steps. */
  private kickOut: GainNode | null = null;
  /** All other kit voices; briefly ducked when a kick fires (kick clarity pass). */
  private kitBus: GainNode | null = null;
  /** Observation-only tap off master for visualizers; dropped on rebuild. */
  private analyser: AnalyserNode | null = null;
  private warming = false;
  /** Last audio/wall clock pair — detects iOS "running" contexts with a frozen currentTime. */
  private clockSample: { wall: number; audio: number } | null = null;
  /** Set when unlock leaves a zombie context; cleared after rebuild on user gesture. */
  private pendingRebuild = false;
  /** Audio/wall time captured when the tab hides — detects frozen clocks on return. */
  private hiddenSnapshot: { wall: number; audio: number } | null = null;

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

  /** True when the tab was backgrounded long enough but currentTime barely moved. */
  private isContextClockFrozen(ctx: AudioContext): boolean {
    const snap = this.hiddenSnapshot;
    if (!snap) return false;
    const wallDelta = performance.now() - snap.wall;
    const audioDelta = ctx.currentTime - snap.audio;
    return wallDelta > 300 && audioDelta < 0.02;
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
    if (this.pendingRebuild) return;
    if (this.noteClockSample(ctx) || this.isContextClockFrozen(ctx)) {
      this.pendingRebuild = true;
      return;
    }
    this.hiddenSnapshot = null;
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
      this.kickOut = this.ctx.createGain();
      this.kickOut.connect(this.master);
      this.kitBus = this.ctx.createGain();
      this.kitBus.connect(this.master);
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
      this.kickOut = null;
      this.kitBus = null;
      this.analyser = null;
    }
    this.clockSample = null;
    this.pendingRebuild = false;
    this.hiddenSnapshot = null;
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
    if (this.ctx.state !== "running") return;
    if (this.isContextClockFrozen(this.ctx)) {
      this.pendingRebuild = true;
      return;
    }
    if (!this.pendingRebuild) {
      this.onContextRunning(this.ctx);
    }
  }

  /** Called when the page hides so the next user tap rebuilds if iOS froze the clock. */
  markNeedsRecovery(): void {
    if (this.ctx) {
      this.hiddenSnapshot = {
        wall: performance.now(),
        audio: this.ctx.currentTime,
      };
      // iOS tab switch / lock screen — interrupted contexts always need a gesture rebuild.
      if (this.ctx.state === "interrupted") {
        this.pendingRebuild = true;
      }
    }
  }

  /** True when iOS left the context stuck and the next tap should rebuild. */
  needsRecovery(): boolean {
    return this.pendingRebuild;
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
    } else if (
      this.pendingRebuild ||
      this.noteClockSample(ctx) ||
      this.isContextClockFrozen(ctx)
    ) {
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
   * Analyser tapped off master, for visualizers. Observation only — nothing is
   * connected downstream of it, so the audible graph is unchanged and a
   * visualizer can never disturb the scheduler.
   *
   * Deliberately does NOT call `ensure()`: creating an AudioContext outside a
   * user gesture is what the whole resume() dance exists to avoid, so this
   * returns null until something has actually started audio. `rebuild()` drops
   * the node with the context, so callers must re-request on AUDIO_WAKE_EVENT
   * rather than holding a reference across an iOS recovery.
   */
  analyserTap(): AnalyserNode | null {
    if (!this.ctx || !this.master) return null;
    if (!this.analyser) {
      this.analyser = this.ctx.createAnalyser();
      // 1024 bins (~23Hz each at 48k). 256 bins was too coarse for a wide
      // meter: below ~400Hz a log-spaced row of 60 bars had a dozen bars all
      // reading the same one or two bins, so the whole bottom end moved as a
      // single block on every kick. Light time-smoothing only — the visualizer
      // runs its own per-band ballistics and heavy smoothing here just makes
      // every band decay at the same mushy rate.
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.72;
      // The default byte-data window is -100..-30 dBFS, and master sits at 0.9
      // gain — so on any real hit a wide swathe of bins is louder than -30 and
      // clips to 255 at once. That is a hard visual ceiling: the meter pins
      // flat across its whole width on every loud step. Open the top end up so
      // drum transients land inside the window instead of on its lid.
      this.analyser.minDecibels = -92;
      this.analyser.maxDecibels = -10;
      this.master.connect(this.analyser);
    }
    return this.analyser;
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

  /**
   * Briefly dip non-kick voices when Boom lands so layered hats/snares don't
   * mask the low sine body on laptop/phone speakers.
   */
  private duckKitBus(time: number): void {
    if (!this.kitBus) return;
    const g = this.kitBus.gain;
    const duck = 0.55;
    const release = 0.1;
    g.setValueAtTime(duck, time);
    g.linearRampToValueAtTime(1, time + release);
  }

  /**
   * Schedule a single hit of `sound` at audio-clock time `time`. `freq` (Hz) is
   * passed to melodic voices so they play the note the melody resolver chose;
   * percussion voices ignore it.
   */
  trigger(
    sound: SoundId,
    time: number,
    freq?: number,
    durSec?: number,
    gain?: number,
  ): void {
    if (this.pendingRebuild) return;
    const ctx = this.ensure();
    if (!this.kickOut || !this.kitBus) return;
    // durSec is only supplied for multi-cell span sounds (Roll/Riser) so they
    // fill their cells at the current tempo; other voices ignore it.
    // Every kick-role voice (Boom/Punch/Thud) gets the forward bus + clarity
    // duck, not just Boom — otherwise a daily that reskins the kick to a soft
    // Thud loses the ducking pass and gets buried under the kit.
    const isKick = SOUND_ROLE[sound] === "kick";
    const bus: AudioNode = isKick ? this.kickOut : this.kitBus;
    if (isKick) this.duckKitBus(time);
    // `gain` (<1) attenuates just this hit — the reveal bed uses it to sit
    // quietly under the win/loss sting without touching the master mix.
    let out = bus;
    if (gain !== undefined && gain !== 1) {
      const g = ctx.createGain();
      g.gain.value = gain;
      g.connect(bus);
      out = g;
    }
    VOICES[sound](ctx, time, out, freq, durSec);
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

// iOS tab return: first tap anywhere rebuilds a stuck context (grid taps skip resume while looping).
document.addEventListener(
  "pointerdown",
  () => {
    if (audioEngine.needsRecovery()) void audioEngine.resume();
  },
  { capture: true, passive: true }
);
