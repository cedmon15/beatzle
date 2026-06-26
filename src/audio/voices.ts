import type { SoundId, Voice } from "../types";

// Synthesized drum voices. Each function schedules a single percussive hit on
// the Web Audio graph at `t`, routed into `out`. Kept asset-free (oscillators
// + filtered noise) per the "lightweight sound pack" product goal. Triggered by
// AudioEngine.trigger() which is called by the Sequencer's look-ahead scheduler.

/**
 * Builds a short buffer of white noise. Cached per-context so we don't allocate
 * a new buffer on every hi-hat/snare hit (these can fire many times per loop).
 */
const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function getNoise(ctx: BaseAudioContext): AudioBuffer {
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
export function warmNoiseBuffer(ctx: BaseAudioContext): void {
  getNoise(ctx);
}

function noiseSource(ctx: BaseAudioContext): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = getNoise(ctx);
  return src;
}

/**
 * Soft-clip (tanh) waveshaping curve, shared by the low voices (Bass / Sub).
 * Bending a pure sine through this rounds it toward a square, adding gentle,
 * *perfectly in-tune* odd harmonics — the classic trick for making a low
 * fundamental audible on phone/laptop speakers without layering a second
 * oscillator (which can detune and beat against the fundamental). The drive is
 * set so the note carries its own weight even when its layer is soloed
 * (layer-peek), not only when it's stacked under the kick in a full kit. Built
 * once at module load since the curve doesn't depend on the context.
 */
const SAT_CURVE = (() => {
  const n = 1024;
  const curve = new Float32Array(n);
  const drive = 2.8;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(drive * x);
  }
  return curve;
})();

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

/** Crisp "Yellow Triangle": short highpassed noise tick, kept soft for steady eighth grids. */
const hat: Voice = (ctx, t, out) => {
  const noise = noiseSource(ctx);
  const f = ctx.createBiquadFilter();
  f.type = "highpass";
  f.frequency.value = 6500;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.3, t + 0.004);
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
    // Slightly hotter than before — bandpass + triple layering read quiet next to snare.
    ng.gain.setValueAtTime(0.75, t + off);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.09);
    noise.connect(ng).connect(f);
    noise.start(t + off);
    noise.stop(t + off + 0.1);
  }
  g.gain.setValueAtTime(1.0, t);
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
  // Slightly softer than Boom so low-end overlap stays readable in the mix.
  g.gain.exponentialRampToValueAtTime(0.68, t + 0.005);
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

// The three melodic voices (Bass / Stab / Lead) take their note from `freq`,
// supplied per-step by the genre melody resolver (see game/melody.ts). When
// `freq` is absent — e.g. palette/cell preview, which has no genre context —
// they fall back to a sensible default pitch. Every supplied note is drawn from
// the genre scale, so any combination the player places stays consonant.
const BASS_HZ = 110; // A2 — default bassline note
const STAB_HZ = 220; // A3 — default chord root
const LEAD_HZ = 165; // E3 — default synthy pulse note (mid-low register)

/**
 * "Bass": a round synth bassline that still cuts through a busy mix. The body is
 * triangle oscillators (smooth, no buzz) but driven through gentle tanh
 * saturation — that adds in-tune upper harmonics so the note is audible against
 * hats/snares and on small speakers, without the resonant filter sweep that made
 * the old sawtooth voice read as "trumpet-y". A short filtered click marks the
 * onset so the rhythm lands even when the body is buried. Pitch comes from the
 * melody resolver so it walks the genre's key.
 */
const pluck: Voice = (ctx, t, out, freq = BASS_HZ) => {
  const dur = 0.34;

  const master = ctx.createGain();
  master.gain.value = 1.25;
  master.connect(out);

  // Amp envelope: quick-but-soft pluck attack, natural exponential tail.
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.85, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  // Low-Q lowpass (no resonant formant — that's what sounded brassy), opened up
  // enough to let the saturated harmonics through so the note reads in a mix.
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 0.7;
  lp.frequency.setValueAtTime(Math.max(1400, freq * 7), t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(500, freq * 3), t + 0.16);

  // Saturate AFTER the filter shape so the harmonics that give it presence/cut
  // survive. tanh adds in-tune partials (warmth + audibility, not fizz).
  const shaper = ctx.createWaveShaper();
  shaper.curve = SAT_CURVE;
  shaper.oversample = "2x";
  lp.connect(shaper).connect(g).connect(master);

  // Rounded body: fundamental, an octave-down layer for weight, and a lightly
  // detuned fundamental for warmth. All triangles => smooth before saturation.
  for (const [mul, detune, level] of [
    [1, 0, 1] as const,
    [0.5, 0, 0.5] as const, // sub octave — low-end body
    [1, 7, 0.35] as const, // slight detune — warmth
  ]) {
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = freq * mul;
    o.detune.value = detune;
    const og = ctx.createGain();
    og.gain.value = level;
    o.connect(og).connect(lp);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // Attack click — a hair of filtered noise so the onset cuts through a busy mix.
  const click = noiseSource(ctx);
  const cf = ctx.createBiquadFilter();
  cf.type = "bandpass";
  cf.frequency.value = Math.max(900, freq * 6);
  cf.Q.value = 0.8;
  const cg = ctx.createGain();
  cg.gain.setValueAtTime(0.16, t);
  cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.025);
  click.connect(cf).connect(cg).connect(master);
  click.start(t);
  click.stop(t + 0.04);
};

/**
 * "Glow" stab/pad: a soft chord built from the supplied root — root + fifth +
 * octave, which stays consonant in any genre key (no major/minor bookkeeping).
 * Swells and fades like a pad.
 */
const chord: Voice = (ctx, t, out, freq = STAB_HZ) => {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.15, t + 0.07); // softer swell, less of a stab
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
  g.connect(out);
  for (const f of [freq, freq * 1.5, freq * 2]) {
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = f;
    o.connect(g);
    o.start(t);
    o.stop(t + 0.62);
  }
};

/**
 * "Lead": wavy synthy bass pulse sized for the generator's busy syncopated line
 * (offbeat eighths + 16ths in trap/drill/dnb at density 0.6). Tail stays
 * short (~2 grid steps) so consecutive hits don't bleed; wobble is compressed
 * into each brief note.
 */
const lead: Voice = (ctx, t, out, freq = LEAD_HZ) => {
  const dur = 0.26; // ~2 steps at 120 BPM — lead can land on adjacent eighths/16ths

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.28, t + 0.022);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 1.4; // low Q — resonant peaks read as beepy
  const baseCutoff = Math.max(240, freq * 2.8);
  lp.frequency.setValueAtTime(baseCutoff, t);
  // Filter LFO: fast wobble so ~2 cycles fit inside the short hit window.
  const filterLfo = ctx.createOscillator();
  filterLfo.type = "sine";
  filterLfo.frequency.value = 8;
  const filterLfoDepth = ctx.createGain();
  filterLfoDepth.gain.value = baseCutoff * 0.55;
  filterLfo.connect(filterLfoDepth);
  filterLfoDepth.connect(lp.frequency);
  filterLfo.start(t);
  filterLfo.stop(t + dur + 0.02);

  lp.connect(g).connect(out);

  // Shared pitch wobble so the stack moves together, not robotically.
  const pitchLfo = ctx.createOscillator();
  pitchLfo.type = "sine";
  pitchLfo.frequency.value = 6.5;
  const pitchDepth = ctx.createGain();
  pitchDepth.gain.value = 14;
  pitchLfo.connect(pitchDepth);

  for (const [type, detune, level] of [
    ["triangle", -14, 1] as const,
    ["sawtooth", 12, 0.45] as const,
  ]) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.detune.value = detune;
    pitchDepth.connect(o.detune);
    const og = ctx.createGain();
    og.gain.value = level;
    o.connect(og).connect(lp);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  pitchLfo.start(t);
  pitchLfo.stop(t + dur + 0.02);

  // Soft sub sine — kept brief so stacked syncopated hits stay clear.
  const sub = ctx.createOscillator();
  sub.type = "sine";
  sub.frequency.value = freq * 0.5;
  const subG = ctx.createGain();
  subG.gain.setValueAtTime(0.0001, t);
  subG.gain.exponentialRampToValueAtTime(0.16, t + 0.03);
  subG.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.85);
  sub.connect(subG).connect(g);
  sub.start(t);
  sub.stop(t + dur + 0.02);
};

/**
 * Ride "Ring": a metallic ping (inharmonic square partials) over a wash of
 * highpassed noise, with a defined attack and a medium tail. Brighter and
 * tighter than the long Wash crash, so a steady ride reads as a distinct,
 * shimmering keep-time layer rather than a cymbal splash.
 */
const ride: Voice = (ctx, t, out) => {
  const master = ctx.createGain();
  master.gain.value = 0.22; // softer overall ring
  master.connect(out);

  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 5200;
  bp.Q.value = 0.8;
  bp.connect(master);

  const ping = ctx.createGain();
  ping.gain.setValueAtTime(0.0001, t);
  ping.gain.exponentialRampToValueAtTime(0.28, t + 0.006); // gentler, less pingy attack
  ping.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
  ping.connect(bp);
  for (const freq of [3300, 4700, 6400]) {
    const o = ctx.createOscillator();
    o.type = "square";
    o.frequency.value = freq;
    o.connect(ping);
    o.start(t);
    o.stop(t + 0.42);
  }

  const noise = noiseSource(ctx);
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 7000;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.12, t); // tamed noise wash
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
  noise.connect(hp).connect(ng).connect(master);
  noise.start(t);
  noise.stop(t + 0.38);
};

/**
 * Dry woodblock "Clave": a high resonant tone with a very fast decay plus a
 * short bandpassed noise transient, so it reads as a sharp wooden "tok" that
 * cuts through without ringing — the signature of the dembow/son clave.
 */
const clave: Voice = (ctx, t, out) => {
  const o = ctx.createOscillator();
  o.type = "triangle";
  o.frequency.value = 2500;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.36, t + 0.003); // gentler tok, less ice-pick
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.06);

  const noise = noiseSource(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 2500;
  bp.Q.value = 2;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.18, t); // softer attack transient
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
  noise.connect(bp).connect(ng).connect(out);
  noise.start(t);
  noise.stop(t + 0.03);
};

/**
 * Deep "Sub": a single-oscillator 808 sub-bass. The whole tone is one sine driven
 * through gentle tanh saturation — the saturation adds perfectly in-tune harmonics
 * so the note reads on phone/laptop speakers (a bare ~55 Hz fundamental is
 * inaudible there), while never beating against itself the way a separately-tuned
 * octave layer can. A short downward pitch glide on the onset is the characteristic
 * 808 "deeoom" pluck; a long exponential tail reads as a held bass note.
 *
 * `freq` is the fundamental, supplied by the melody resolver as the genre root an
 * octave below the Bass so the Sub stays in key. Falls back to A1 for context-free
 * previews.
 */
const SUB_HZ = 55; // A1 — default sub-bass root (one octave below the Bass)

const sub: Voice = (ctx, t, out, freq = SUB_HZ) => {
  const master = ctx.createGain();
  master.gain.value = 0.68;
  master.connect(out);

  // Onset glide: start ~an octave up and drop to the fundamental in ~40ms. That
  // fast downward sweep is the 808 pluck and gives the note pitch definition.
  const o = ctx.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(freq * 2, t);
  o.frequency.exponentialRampToValueAtTime(freq, t + 0.04);

  // Amplitude envelope, applied BEFORE saturation so a louder onset is driven
  // harder into the curve (more harmonics on the attack, mellowing as it decays —
  // exactly how a real 808 behaves).
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.95, t + 0.012); // punchy attack
  g.gain.setTargetAtTime(0.0001, t + 0.05, 0.22); // natural exponential tail
  o.connect(g);

  // Harder soft-clip for in-tune harmonics (more presence so the Sub reads on
  // small speakers / when soloed), then a lowpass opened up to let them through.
  const shaper = ctx.createWaveShaper();
  shaper.curve = SAT_CURVE;
  shaper.oversample = "2x";
  const tone = ctx.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 2200;
  tone.Q.value = 0.5;
  g.connect(shaper).connect(tone).connect(master);
  o.start(t);
  o.stop(t + 0.9);

  // Tight attack click so the downbeat reads even when the body is buried in a
  // busy mix. A hair of filtered noise — a "knock", not a tone.
  const click = noiseSource(ctx);
  const cf = ctx.createBiquadFilter();
  cf.type = "bandpass";
  cf.frequency.value = 1400;
  cf.Q.value = 0.8;
  const cg = ctx.createGain();
  cg.gain.setValueAtTime(0.2, t);
  cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
  click.connect(cf).connect(cg).connect(master);
  click.start(t);
  click.stop(t + 0.05);
};

/**
 * Warm "Conga": a tuned mid hand-drum — a sine with a downward sweep plus a
 * short band-passed skin slap on the attack. Sits between the low Thump tom and
 * the high Knock rim, filling the mid register the kit was thin on.
 */
const conga: Voice = (ctx, t, out) => {
  const o = ctx.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(360, t);
  o.frequency.exponentialRampToValueAtTime(220, t + 0.12);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.5, t + 0.008); // softer, less slappy attack
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.24);

  const noise = noiseSource(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 1200;
  bp.Q.value = 1.5;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.15, t); // tamed skin slap
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
  noise.connect(bp).connect(ng).connect(out);
  noise.start(t);
  noise.stop(t + 0.05);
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
  shaker,
  crash,
  pluck,
  chord,
  lead,
  ride,
  clave,
  sub,
  conga,
};
