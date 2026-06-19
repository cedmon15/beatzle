import type { SoundId, Voice } from "../types";

// Synthesized drum voices. Each function schedules a single percussive hit on
// the Web Audio graph at `t`, routed into `out`. Kept asset-free (oscillators
// + filtered noise) per the "lightweight sound pack" product goal. Triggered by
// AudioEngine.trigger() which is called by the Sequencer's look-ahead scheduler.

/**
 * Builds a short buffer of white noise. Cached per-context so we don't allocate
 * a new buffer on every hi-hat/snare hit (these can fire many times per loop).
 */
const noiseCache = new WeakMap<AudioContext, AudioBuffer>();
function getNoise(ctx: AudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, ctx.sampleRate * 1, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noiseCache.set(ctx, buf);
  }
  return buf;
}

/** Pre-allocate the shared noise buffer during menu warmup (avoids a stall on first hat/snare). */
export function warmNoiseBuffer(ctx: AudioContext): void {
  getNoise(ctx);
}

function noiseSource(ctx: AudioContext): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = getNoise(ctx);
  return src;
}

/** Deep low-end "Blue Circle": sine with a fast downward pitch sweep. */
const bass: Voice = (ctx, t, out) => {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(160, t);
  o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(1, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.35);
};

/** Sharp "Red Square": noise crack layered with a short body tone. */
const snare: Voice = (ctx, t, out) => {
  const noise = noiseSource(ctx);
  const nf = ctx.createBiquadFilter();
  nf.type = "highpass";
  nf.frequency.value = 1500;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.9, t);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
  noise.connect(nf).connect(ng).connect(out);

  const body = ctx.createOscillator();
  body.type = "triangle";
  body.frequency.setValueAtTime(190, t);
  const bg = ctx.createGain();
  bg.gain.setValueAtTime(0.5, t);
  bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  body.connect(bg).connect(out);

  noise.start(t);
  noise.stop(t + 0.2);
  body.start(t);
  body.stop(t + 0.14);
};

/** Crisp "Yellow Triangle": very short, highpassed noise tick. */
const hat: Voice = (ctx, t, out) => {
  const noise = noiseSource(ctx);
  const f = ctx.createBiquadFilter();
  f.type = "highpass";
  f.frequency.value = 8000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.5, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
  noise.connect(f).connect(g).connect(out);
  noise.start(t);
  noise.stop(t + 0.05);
};

/** Longer ringing hi-hat "Orange Star". */
const openHat: Voice = (ctx, t, out) => {
  const noise = noiseSource(ctx);
  const f = ctx.createBiquadFilter();
  f.type = "highpass";
  f.frequency.value = 7000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.4, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  noise.connect(f).connect(g).connect(out);
  noise.start(t);
  noise.stop(t + 0.32);
};

/** Layered "Purple Diamond" clap: three quick noise bursts. */
const clap: Voice = (ctx, t, out) => {
  const f = ctx.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = 1200;
  f.Q.value = 1.2;
  const g = ctx.createGain();
  f.connect(g).connect(out);
  const offsets = [0, 0.012, 0.024];
  for (const off of offsets) {
    const noise = noiseSource(ctx);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.6, t + off);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.09);
    noise.connect(ng).connect(f);
    noise.start(t + off);
    noise.stop(t + off + 0.1);
  }
  g.gain.setValueAtTime(0.8, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
};

/** Pitched "Green Hexagon" tom: sine with a mild downward sweep. */
const tom: Voice = (ctx, t, out) => {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(220, t);
  o.frequency.exponentialRampToValueAtTime(110, t + 0.18);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.8, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.3);
};

/** Tight "Knock" rimshot: a click of bandpassed noise plus a tiny pitched body. */
const rim: Voice = (ctx, t, out) => {
  const noise = noiseSource(ctx);
  const f = ctx.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = 1800;
  f.Q.value = 3;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.7, t);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  noise.connect(f).connect(ng).connect(out);

  const o = ctx.createOscillator();
  o.type = "triangle";
  o.frequency.setValueAtTime(400, t);
  const og = ctx.createGain();
  og.gain.setValueAtTime(0.4, t);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
  o.connect(og).connect(out);

  noise.start(t);
  noise.stop(t + 0.06);
  o.start(t);
  o.stop(t + 0.05);
};

/** Bright tubular "Bell": inharmonic sine partials — clearer ping than the old square cowbell. */
const cowbell: Voice = (ctx, t, out) => {
  // Three partials stack at the attack; keep master + amps lower so Bell sits with rim/tom, not above snare.
  const partials = [
    { freq: 587, amp: 0.45, decay: 0.38 },
    { freq: 1397, amp: 0.28, decay: 0.22 },
    { freq: 2349, amp: 0.16, decay: 0.12 },
  ];
  const master = ctx.createGain();
  master.gain.value = 0.55;
  master.connect(out);

  for (const { freq, amp, decay } of partials) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(amp, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + decay + 0.05);
  }
};

/** Soft "Shake" shaker: short burst of highpassed noise with a gentle attack. */
const shaker: Voice = (ctx, t, out) => {
  const noise = noiseSource(ctx);
  const f = ctx.createBiquadFilter();
  f.type = "highpass";
  f.frequency.value = 6000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.32, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
  noise.connect(f).connect(g).connect(out);
  noise.start(t);
  noise.stop(t + 0.1);
};

/** Long bright "Wash" crash cymbal: sustained highpassed noise with a long tail. */
const crash: Voice = (ctx, t, out) => {
  const noise = noiseSource(ctx);
  const f = ctx.createBiquadFilter();
  f.type = "highpass";
  f.frequency.value = 5000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.5, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
  noise.connect(f).connect(g).connect(out);
  noise.start(t);
  noise.stop(t + 1.15);
};

// Melodic voices are pinned to a fixed A-minor pentatonic set so any combination
// of "Blip"/"Glow" hits is always consonant - no clashing notes for casual play.
const PLUCK_HZ = 440; // A4
const CHORD_HZ = [220, 261.63, 329.63]; // A minor triad (A3, C4, E4)

/** Plucky "Blip": a short triangle note with a quick decay (fixed pitch). */
const pluck: Voice = (ctx, t, out) => {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "triangle";
  o.frequency.value = PLUCK_HZ;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.4, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.3);
};

/** Warm "Glow" pad stab: a soft sine triad that swells and fades. */
const chord: Voice = (ctx, t, out) => {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.22, t + 0.04);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
  g.connect(out);
  for (const freq of CHORD_HZ) {
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = freq;
    o.connect(g);
    o.start(t);
    o.stop(t + 0.62);
  }
};

/** Lookup used by AudioEngine.trigger to resolve a sound id to its synth. */
export const VOICES: Record<SoundId, Voice> = {
  bass,
  snare,
  hat,
  openHat,
  clap,
  tom,
  rim,
  cowbell,
  shaker,
  crash,
  pluck,
  chord,
};
