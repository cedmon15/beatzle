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

/**
 * One FM operator: a carrier whose frequency is modulated by a sine at
 * `ratio × carrier`, with the modulation index swept from `index` down toward 0
 * over `dur` (the classic "bell/EP" evolution — bright metallic attack that
 * mellows into a purer tone). Shared by the versus-expansion metallic/keyed
 * voices (Bell, Chime, Keys, plus the Clank base) so they all get consistent,
 * in-tune FM partials without hand-wiring the graph each time. Returns nothing —
 * it schedules its own start/stop, routed into `out`.
 */
function fmHit(
  ctx: BaseAudioContext,
  t: number,
  out: AudioNode,
  opts: {
    carrier: number;
    ratio: number;
    index: number;
    dur: number;
    level: number;
    attack?: number;
    carrierType?: OscillatorType;
  }
): void {
  const { carrier, ratio, index, dur, level } = opts;
  const attack = opts.attack ?? 0.005;

  const car = ctx.createOscillator();
  car.type = opts.carrierType ?? "sine";
  car.frequency.value = carrier;

  const mod = ctx.createOscillator();
  mod.type = "sine";
  mod.frequency.value = carrier * ratio;

  // Modulation depth in Hz; decays so the harsh attack partials fade first.
  const modDepth = ctx.createGain();
  const peak = carrier * index;
  modDepth.gain.setValueAtTime(peak, t);
  modDepth.gain.exponentialRampToValueAtTime(Math.max(1, peak * 0.02), t + dur);
  mod.connect(modDepth).connect(car.frequency);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(level, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  car.connect(g).connect(out);

  mod.start(t);
  car.start(t);
  mod.stop(t + dur + 0.02);
  car.stop(t + dur + 0.02);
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
  // Lower peak so the shaker sits under the kit instead of poking through.
  g.gain.linearRampToValueAtTime(0.15, t + 0.02);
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
  // Peak was 0.5 — the 1.1s tail plus 5 kHz noise band sat on top of every
  // other voice; sit it under the kit like Ride/China rather than a splash bomb.
  g.gain.setValueAtTime(0.26, t);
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
  // Daily-votes baseline fix: "Glow overpowering" (x3). Swell peak 0.15 -> 0.09
  // so the pad supports the kit instead of drowning it.
  g.gain.linearRampToValueAtTime(0.09, t + 0.07); // softer swell, less of a stab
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
  // Peak kept low — 2.5 kHz cuts hard through a mix even at modest gain.
  g.gain.exponentialRampToValueAtTime(0.14, t + 0.004);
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
  ng.gain.setValueAtTime(0.06, t); // soft click, not a spike on top of the tone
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
  // Daily-votes baseline fix: "Conga crisper/sharper than everything" (boombap).
  // A master trim plus a much softer, lower skin-slap round it off so it blends
  // with acoustic kits instead of poking out.
  const master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(out);

  const o = ctx.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(360, t);
  o.frequency.exponentialRampToValueAtTime(220, t + 0.12);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.5, t + 0.008); // softer, less slappy attack
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.24);

  const noise = noiseSource(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 1000; // lower centre -> less "crisp" top edge
  bp.Q.value = 1.5;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.08, t); // was 0.15 — tamed skin slap so it isn't sharp
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
  noise.connect(bp).connect(ng).connect(master);
  noise.start(t);
  noise.stop(t + 0.05);
};

// ---------------------------------------------------------------------------
// Versus-expansion voices. These are only reachable through versus (random kits
// + draft pool) — single-player never triggers them. They deliberately span the
// three mix registers (low weight / mid body / high air) and both tonal and
// noisy timbres so a drafted kit stays distinct by ear. The melodic ones (Reese,
// Keys, Organ, Arp, Chime) take `freq` from the versus melody resolver.
// ---------------------------------------------------------------------------

/** "Punch": a tight 909-style kick — faster pitch drop + shorter tail than Boom, with a click so it snaps at fast tempos. */
const punch: Voice = (ctx, t, out) => {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = "sine";
  o.frequency.setValueAtTime(210, t);
  o.frequency.exponentialRampToValueAtTime(52, t + 0.045);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(1, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.22);

  const click = noiseSource(ctx);
  const cf = ctx.createBiquadFilter();
  cf.type = "bandpass";
  cf.frequency.value = 1800;
  const cg = ctx.createGain();
  cg.gain.setValueAtTime(0.35, t);
  cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
  click.connect(cf).connect(cg).connect(out);
  click.start(t);
  click.stop(t + 0.03);
};

/** "Thud": a soft, round lo-fi kick — no click, gentle attack, sits under a busy
 * grid. Audit fix (item 1): it read too quiet, so it now runs through a hotter
 * master gain with a slightly more open lowpass for extra body/presence. */
const thud: Voice = (ctx, t, out) => {
  const master = ctx.createGain();
  // Daily-votes lock: "thud sounds a bit too quiet and not impactful enough".
  master.gain.value = 1.85;
  master.connect(out);

  const o = ctx.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(125, t);
  o.frequency.exponentialRampToValueAtTime(58, t + 0.08);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(1, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 1100;
  o.connect(g).connect(lp).connect(master);
  o.start(t);
  o.stop(t + 0.32);
};

/** "Snap": a tight synthetic finger-snap / laser-snare. Audit fix (item 2): the
 * old version was just a brighter snare and read as a clone of Crack, so it's
 * been rebuilt around a pitched downward "piew" body plus a metallic ping and a
 * very short noise transient — a snappy, electronic backbeat with no snare wash. */
const snap: Voice = (ctx, t, out) => {
  const master = ctx.createGain();
  master.gain.value = 0.9;
  master.connect(out);

  // Pitched "piew" body — a fast downward sweep is the snap's signature.
  const body = ctx.createOscillator();
  body.type = "triangle";
  body.frequency.setValueAtTime(520, t);
  body.frequency.exponentialRampToValueAtTime(150, t + 0.08);
  const bg = ctx.createGain();
  bg.gain.setValueAtTime(0.0001, t);
  bg.gain.exponentialRampToValueAtTime(0.6, t + 0.004);
  bg.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
  body.connect(bg).connect(master);
  body.start(t);
  body.stop(t + 0.13);

  // Very short bright noise transient (a "snap", not a snare's noisy tail).
  const noise = noiseSource(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 3600;
  bp.Q.value = 0.9;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.5, t);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  noise.connect(bp).connect(ng).connect(master);
  noise.start(t);
  noise.stop(t + 0.06);

  // A hair of metallic ping for the synthetic edge.
  const ping = ctx.createGain();
  ping.gain.setValueAtTime(0.12, t);
  ping.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  ping.connect(master);
  for (const hz of [1700, 2550]) {
    const o = ctx.createOscillator();
    o.type = "square";
    o.frequency.value = hz;
    o.connect(ping);
    o.start(t);
    o.stop(t + 0.06);
  }
};

/** "Brush": a warm brushed-snare swell with no crack. The Sequencer supplies the
 * span-2 duration so the soft motion resolves at the end of its two-cell footprint. */
const brush: Voice = (ctx, t, out, _freq, durSec = 0.24) => {
  const noise = noiseSource(ctx);
  noise.loop = true; // durSec can exceed the 1s noise buffer at very slow tempos
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 350;
  hp.Q.value = 0.3;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 5200;
  lp.Q.value = 0.3;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  // Broad filtering avoids the hollow resonance of a narrow bandpass. Keep the
  // sustained span quieter than short hits so it supports rather than masks them.
  g.gain.linearRampToValueAtTime(0.13, t + durSec * 0.58);
  g.gain.exponentialRampToValueAtTime(0.0001, t + durSec + 0.02);
  noise.connect(hp).connect(lp).connect(g).connect(out);
  noise.start(t);
  noise.stop(t + durSec + 0.05);
};

/** "Smack": a bigger, wider clap — four bursts plus a short noise tail so it reads huge next to Crack/Snap. */
const smack: Voice = (ctx, t, out) => {
  const f = ctx.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.value = 1500;
  f.Q.value = 1;
  const g = ctx.createGain();
  f.connect(g).connect(out);
  const offsets = [0, 0.01, 0.02, 0.032];
  for (const off of offsets) {
    const noise = noiseSource(ctx);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.7, t + off);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.08);
    noise.connect(ng).connect(f);
    noise.start(t + off);
    noise.stop(t + off + 0.09);
  }
  // Short diffuse tail ("room") after the burst cluster.
  const tail = noiseSource(ctx);
  const tg = ctx.createGain();
  tg.gain.setValueAtTime(0.25, t + 0.03);
  tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  tail.connect(f);
  tail.connect(tg).connect(out);
  tail.start(t + 0.03);
  tail.stop(t + 0.24);
  g.gain.setValueAtTime(1.0, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
};

/**
 * "Roll": a span-4 trap snare rush — a bright electronic snare retriggered in an
 * accelerando that pitches up and bunches into a landing hit (the classic
 * hip-hop/EDM buildup into a drop). Each stroke is a snappy tonal "crack" body +
 * a bandpassed noise snap; across the roll the pitch rises, the noise brightens,
 * the strokes speed up and the whole thing crescendos, so it reads as rising
 * tension rather than a flat blur. Modern and punchy, deliberately not orchestral
 * — the tom/timpani/wash takes all missed. Sequencer passes `secondsPerStep ×
 * span`; audition falls back to ~0.5s.
 */
const roll: Voice = (ctx, t, out, _freq, durSec = 0.5) => {
  const master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(out);

  const n = Math.max(5, Math.min(10, Math.round(durSec / 0.06)));

  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    const isFirst = i === 0;
    // Thin out as it dies: strokes space apart toward the end (exponent > 1 grows
    // the gaps), so the roll gets sparser as well as softer.
    const ht = t + Math.pow(u, 1.25) * durSec;
    const decresc = Math.pow(1 - u, 1.7); // fade to near-silence: loud -> gone
    const bodyPitch = 260 - 90 * u; // darken as it fades: ~260 -> 170 Hz
    const level = Math.max(0.04, decresc) * (isFirst ? 1.1 : 0.8);
    const dur = isFirst ? 0.16 : 0.05;

    // Tonal "crack" body with a fast downward snap — the pitched core of the snare.
    const body = ctx.createOscillator();
    body.type = "triangle";
    body.frequency.setValueAtTime(bodyPitch * 1.5, ht);
    body.frequency.exponentialRampToValueAtTime(bodyPitch, ht + 0.02);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, ht);
    bg.gain.exponentialRampToValueAtTime(0.3 * level, ht + 0.003);
    bg.gain.exponentialRampToValueAtTime(0.0001, ht + dur);
    body.connect(bg).connect(master);
    body.start(ht);
    body.stop(ht + dur + 0.02);

    // Bright noise snap — the bandpass center rises with the pitch so the whole
    // rush brightens into the drop.
    const noise = noiseSource(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 3200 - 1500 * u; // darken as it fades: ~3200 -> 1700 Hz
    bp.Q.value = 0.9;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, ht);
    ng.gain.exponentialRampToValueAtTime(0.36 * level, ht + 0.003);
    ng.gain.exponentialRampToValueAtTime(0.0001, ht + (isFirst ? 0.14 : 0.045));
    noise.connect(bp).connect(ng).connect(master);
    noise.start(ht);
    noise.stop(ht + (isFirst ? 0.16 : 0.06));
  }
};

/** "Maraca": grainy maracas — a sharp, slightly longer highpassed-noise tick with a fast attack. */
const maraca: Voice = (ctx, t, out) => {
  const noise = noiseSource(ctx);
  const f = ctx.createBiquadFilter();
  f.type = "highpass";
  f.frequency.value = 5000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  // daily-votes-5: "maraca is dominating" in techno — trim peak gain.
  g.gain.linearRampToValueAtTime(0.28, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
  noise.connect(f).connect(g).connect(out);
  noise.start(t);
  noise.stop(t + 0.07);
};

/** "Jingle": a tambourine — a cluster of high inharmonic metallic partials over highpassed noise, medium tail. */
const tamb: Voice = (ctx, t, out) => {
  const master = ctx.createGain();
  master.gain.value = 0.4; // was 0.5 — read ear-piercing
  master.connect(out);

  const ping = ctx.createGain();
  ping.gain.setValueAtTime(0.0001, t);
  ping.gain.exponentialRampToValueAtTime(0.22, t + 0.004);
  ping.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 6000;
  ping.connect(hp).connect(master);
  for (const hz of [6200, 7300, 8900, 10400]) {
    const o = ctx.createOscillator();
    // Triangle, not square: keeps the metallic partial cluster but drops the
    // razor odd-harmonics that made the jingle pierce at 6–10 kHz.
    o.type = "triangle";
    o.frequency.value = hz;
    o.connect(ping);
    o.start(t);
    o.stop(t + 0.18);
  }

  const noise = noiseSource(ctx);
  const nf = ctx.createBiquadFilter();
  nf.type = "highpass";
  nf.frequency.value = 7000;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.15, t); // softer air layer
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
  noise.connect(nf).connect(ng).connect(master);
  noise.start(t);
  noise.stop(t + 0.16);
};

/** "Riser": a multi-cell build-up sweep (item 8 — a fixed-span sound, span 4).
 * A single trigger sweeps a resonant noise band and a saw tone upward while the
 * level swells across `durSec` (Sequencer passes `secondsPerStep × span`), so it
 * fills its cells with a rising tension that resolves on the next downbeat — the
 * classic transition. The noise source loops so it can span any tempo's cell
 * length. `durSec` falls back to ~0.6s for the tempo-less palette audition. */
const riser: Voice = (ctx, t, out, _freq, durSec = 0.6) => {
  const master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(out);
  const end = t + durSec;

  // Rising filtered-noise sweep — the "shhhh" that climbs.
  const noise = noiseSource(ctx);
  noise.loop = true; // durSec may exceed the 1s noise buffer at slow tempos
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 3;
  bp.frequency.setValueAtTime(600, t);
  bp.frequency.exponentialRampToValueAtTime(7000, end);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.4, t + durSec * 0.9); // swell up
  g.gain.exponentialRampToValueAtTime(0.0001, end + 0.03);
  noise.connect(bp).connect(g).connect(master);
  noise.start(t);
  noise.stop(end + 0.05);

  // Rising saw tone underneath for a pitched build.
  const o = ctx.createOscillator();
  o.type = "sawtooth";
  o.frequency.setValueAtTime(200, t);
  o.frequency.exponentialRampToValueAtTime(1200, end);
  const og = ctx.createGain();
  og.gain.setValueAtTime(0.0001, t);
  og.gain.linearRampToValueAtTime(0.12, t + durSec * 0.9);
  og.gain.exponentialRampToValueAtTime(0.0001, end + 0.03);
  o.connect(og).connect(master);
  o.start(t);
  o.stop(end + 0.05);
};

/** "Sweep": a cabasa — bandpassed noise whose centre sweeps upward for a short shuffling "shk". */
const cabasa: Voice = (ctx, t, out) => {
  const noise = noiseSource(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 1.2;
  bp.frequency.setValueAtTime(2500, t);
  bp.frequency.exponentialRampToValueAtTime(6500, t + 0.1);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.3, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  noise.connect(bp).connect(g).connect(out);
  noise.start(t);
  noise.stop(t + 0.13);
};

/** "Cowbell": a mellowed 808 cowbell — two detuned squares through a bandpass.
 * Audit fix (item 5): it was too loud and harsh, so it's quieter (0.3 master),
 * lower-pitched, with a softer attack, a lowpass to tame the piercing square
 * upper harmonics, and a shorter tail — present but no longer annoying. */
const cowbell: Voice = (ctx, t, out) => {
  const master = ctx.createGain();
  master.gain.value = 0.3;
  master.connect(out);

  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 2200;
  bp.Q.value = 1.1;
  // Tame the harsh, piercing square upper harmonics that made it grating.
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 4200;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.42, t + 0.006); // softer attack
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28); // shorter tail
  bp.connect(lp).connect(g).connect(master);
  for (const hz of [500, 740]) {
    const o = ctx.createOscillator();
    o.type = "square";
    o.frequency.value = hz;
    o.connect(bp);
    o.start(t);
    o.stop(t + 0.3);
  }
};

/** "Bongo": a high hand-drum — a tuned sine with a quick downward sweep plus a light skin slap; sits above Conga. */
const bongo: Voice = (ctx, t, out) => {
  // Daily-votes baseline fix: "bongo sound itself was the issue" (disco). Lower
  // tuning + softer attack + a quieter, less-clacky skin transient make it read
  // as a warmer hand-drum rather than a hard blip.
  const o = ctx.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(430, t);
  o.frequency.exponentialRampToValueAtTime(300, t + 0.09);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.44, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.19);

  const noise = noiseSource(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 1700;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.09, t);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
  noise.connect(bp).connect(ng).connect(out);
  noise.start(t);
  noise.stop(t + 0.04);
};

/** "Tabla": the classic tabla "tuun". Audit fix (item 6): it was nearly identical
 * to Bongo (both a short downward sine drop), so it now has the signature tabla
 * pitch bend — a sharp rise then a long resonant fall — plus a harmonic layer and
 * a longer ring. That wet, bending resonance is unmistakably not the dry Bongo. */
const tabla: Voice = (ctx, t, out) => {
  const master = ctx.createGain();
  master.gain.value = 0.72; // daily-votes baseline fix: "tabla a bit too loud" (was 0.9)
  master.connect(out);

  // Signature bend: quick rise, then a long resonant fall ("tuun").
  const o = ctx.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(300, t);
  o.frequency.exponentialRampToValueAtTime(600, t + 0.03); // sharp bend up
  o.frequency.exponentialRampToValueAtTime(240, t + 0.28); // long resonant fall
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.6, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34); // longer ring than Bongo
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + 0.36);

  // A harmonic layer for the metallic tabla resonance.
  const o2 = ctx.createOscillator();
  o2.type = "sine";
  o2.frequency.setValueAtTime(600, t);
  o2.frequency.exponentialRampToValueAtTime(480, t + 0.28);
  const g2 = ctx.createGain();
  g2.gain.setValueAtTime(0.0001, t);
  g2.gain.exponentialRampToValueAtTime(0.18, t + 0.006);
  g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
  o2.connect(g2).connect(master);
  o2.start(t);
  o2.stop(t + 0.22);

  // Sharp finger transient on the attack.
  const noise = noiseSource(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 2600;
  bp.Q.value = 2;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.13, t);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
  noise.connect(bp).connect(ng).connect(master);
  noise.start(t);
  noise.stop(t + 0.03);
};

/** "Block": a dry temple/wood block — a mid resonant tone with a very fast decay plus a wooden tick. Lower & rounder than the ice-pick Clave. */
const block: Voice = (ctx, t, out) => {
  const o = ctx.createOscillator();
  o.type = "triangle";
  o.frequency.value = 1400;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.4, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.07);

  const noise = noiseSource(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 1500;
  bp.Q.value = 1.6;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.16, t);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
  noise.connect(bp).connect(ng).connect(out);
  noise.start(t);
  noise.stop(t + 0.03);
};

/**
 * "Clank": a clean short metallic tick (daily-votes-5: the old ring-mod clang
 * "hasn't worked in any beat"). Pitched click + light shimmer, ~0.12s tail —
 * reads as industrial perc without the harsh sustained clang.
 */
const clank: Voice = (ctx, t, out) => {
  const master = ctx.createGain();
  master.gain.value = 0.55;
  master.connect(out);

  // Short pitched click — the body of the tick.
  const click = ctx.createOscillator();
  click.type = "triangle";
  click.frequency.setValueAtTime(980, t);
  click.frequency.exponentialRampToValueAtTime(420, t + 0.04);
  const cg = ctx.createGain();
  cg.gain.setValueAtTime(0.0001, t);
  cg.gain.exponentialRampToValueAtTime(0.45, t + 0.002);
  cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
  click.connect(cg).connect(master);
  click.start(t);
  click.stop(t + 0.12);

  // Light high shimmer (not ring-mod) — brief metallic sparkle.
  const noise = noiseSource(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 3800;
  bp.Q.value = 1.4;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.0001, t);
  ng.gain.exponentialRampToValueAtTime(0.28, t + 0.002);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
  noise.connect(bp).connect(ng).connect(master);
  noise.start(t);
  noise.stop(t + 0.1);
};

/** "China": a trashy china cymbal — harsh highpassed noise plus bright inharmonic partials, fast rise, medium-long tail. */
const china: Voice = (ctx, t, out) => {
  const master = ctx.createGain();
  master.gain.value = 0.42;
  master.connect(out);

  const noise = noiseSource(ctx);
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 4000;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.0001, t);
  ng.gain.exponentialRampToValueAtTime(0.6, t + 0.006);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
  noise.connect(hp).connect(ng).connect(master);
  noise.start(t);
  noise.stop(t + 0.72);

  const ping = ctx.createGain();
  ping.gain.setValueAtTime(0.12, t);
  ping.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
  ping.connect(hp);
  for (const hz of [4200, 5900, 7700]) {
    const o = ctx.createOscillator();
    o.type = "square";
    o.frequency.value = hz;
    o.connect(ping);
    o.start(t);
    o.stop(t + 0.52);
  }
};

/** "Gong": a low metallic swell — dark low inharmonic partials that bloom in and ring out long; dramatic bar-start colour. */
const gong: Voice = (ctx, t, out) => {
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 1400;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  // Daily-votes: "gong is too powerful still" — swell 0.4 → 0.26, noise 0.14 → 0.09.
  g.gain.linearRampToValueAtTime(0.26, t + 0.06); // slow swell
  g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
  lp.connect(g).connect(out);
  for (const hz of [110, 173, 261, 397]) {
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = hz;
    o.connect(lp);
    o.start(t);
    o.stop(t + 1.42);
  }

  const noise = noiseSource(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 900;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.09, t);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
  noise.connect(bp).connect(ng).connect(out);
  noise.start(t);
  noise.stop(t + 0.52);
};

/** "Bell": an FM ride-bell ping — a defined metallic ding with a short tail; a keep-time ride alternative. */
const bell: Voice = (ctx, t, out) => {
  const master = ctx.createGain();
  master.gain.value = 0.26; // was 0.3 — rang hot when it repeats
  master.connect(out);
  // Inharmonic ratio => classic FM bell timbre. Lower index + shorter tail than
  // before: index 6 / dur 0.5 clanged harshly and the long ring piled up when the
  // bell repeats on the ride pulse. This keeps a clean ding without the clangor.
  fmHit(ctx, t, master, {
    carrier: 620,
    ratio: 1.41,
    index: 3.6,
    dur: 0.3,
    level: 0.9,
  });
};

/** "Growl" (Reese): a detuned-saw bass drone through a lowpass — thick, moving low end. Pitch comes from the melody resolver. */
const reese: Voice = (ctx, t, out, freq = BASS_HZ) => {
  const dur = 0.36;
  const master = ctx.createGain();
  master.gain.value = 0.9;
  master.connect(out);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.7, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 4; // resonant growl
  lp.frequency.setValueAtTime(Math.max(600, freq * 6), t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(240, freq * 2.5), t + 0.2);
  lp.connect(g).connect(master);

  for (const detune of [-16, 0, 15]) {
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = freq;
    o.detune.value = detune;
    const og = ctx.createGain();
    og.gain.value = 0.4;
    o.connect(og).connect(lp);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  const sub = ctx.createOscillator();
  sub.type = "sine";
  sub.frequency.value = freq * 0.5;
  const sg = ctx.createGain();
  sg.gain.value = 0.5;
  sub.connect(sg).connect(g);
  sub.start(t);
  sub.stop(t + dur + 0.02);
};

/**
 * "Keys": FM electric-piano arpeggio (root → 3rd → 5th → octave) across a
 * span-4 footprint. Shares the kit slot with Organ via reskin.
 */
const keys: Voice = (ctx, t, out, freq = STAB_HZ, durSec = 0.3) => {
  const master = ctx.createGain();
  master.gain.value = 0.24;
  master.connect(out);

  const playTine = (ht: number, pitch: number, level: number, noteDur: number) => {
    fmHit(ctx, ht, master, {
      carrier: pitch,
      ratio: 1,
      index: 2.6,
      dur: noteDur,
      level: 0.9 * level,
      attack: 0.004,
    });
    // Softer octave sparkle — kept subtle so it doesn't pierce.
    fmHit(ctx, ht, master, {
      carrier: pitch * 2,
      ratio: 3,
      index: 1.0,
      dur: noteDur * 0.7,
      level: 0.16 * level,
    });
  };

  if (durSec >= 0.18) {
    const intervals = [1, 5 / 4, 3 / 2, 2];
    const n = intervals.length;
    const stepDur = durSec / n;
    for (let i = 0; i < n; i++) {
      playTine(
        t + i * stepDur,
        freq * intervals[i],
        1 - i * 0.12,
        Math.min(0.28, stepDur * 0.85)
      );
    }
    return;
  }

  playTine(t, freq, 1, 0.5);
};

/**
 * "Organ": drawbar arpeggio matching Keys (root → 3rd → 5th → octave) on a
 * span-4 footprint. Shares the kit slot with Keys via reskin.
 */
const organ: Voice = (ctx, t, out, freq = STAB_HZ, durSec = 0.3) => {
  const master = ctx.createGain();
  // Slightly up from 0.55 — organ was reading a touch quiet under the kit.
  master.gain.value = 0.7;
  master.connect(out);

  const playDrawbar = (ht: number, pitch: number, level: number, noteDur: number) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, ht);
    g.gain.linearRampToValueAtTime(0.1 * level, ht + 0.015);
    g.gain.setValueAtTime(0.1 * level, ht + noteDur * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, ht + noteDur);
    g.connect(master);
    for (const [mul, partial] of [
      [0.5, 0.4],
      [1, 1],
      [1.5, 0.4],
      [2, 0.45],
      [3, 0.22],
    ] as const) {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = pitch * mul;
      const og = ctx.createGain();
      og.gain.value = partial;
      o.connect(og).connect(g);
      o.start(ht);
      o.stop(ht + noteDur + 0.02);
    }
  };

  if (durSec >= 0.18) {
    const intervals = [1, 5 / 4, 3 / 2, 2];
    const n = intervals.length;
    const stepDur = durSec / n;
    for (let i = 0; i < n; i++) {
      playDrawbar(
        t + i * stepDur,
        freq * intervals[i],
        1 - i * 0.12,
        Math.min(0.28, stepDur * 0.85)
      );
    }
    return;
  }

  playDrawbar(t, freq, 1, 0.5);
};

/** "Chime": a bright FM bell/celeste line — a high sparkling tone. Pitch from the resolver (lead role). */
const chime: Voice = (ctx, t, out, freq = LEAD_HZ) => {
  const master = ctx.createGain();
  // Daily-votes (batches 1–4): Chime keeps reading "too loud / dominate" despite
  // earlier trims (0.32 → 0.27). Batch 4 was 88% meh/bad, all volume complaints,
  // so cut harder to 0.17 — it should sit under the kit, not lead it.
  master.gain.value = 0.17;
  master.connect(out);
  // High octave + inharmonic ratio => glassy celeste chime.
  fmHit(ctx, t, master, {
    carrier: freq * 2,
    ratio: 3.5,
    index: 4,
    dur: 0.4,
    level: 0.9,
  });
};

/** "Zap": a laser FX — a resonant filter self-oscillation over a fast downward pitch sweep. Sparse accent colour. */
const zap: Voice = (ctx, t, out) => {
  const o = ctx.createOscillator();
  o.type = "sawtooth";
  o.frequency.setValueAtTime(1800, t);
  o.frequency.exponentialRampToValueAtTime(140, t + 0.18);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.28, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 12; // near self-oscillation => zappy resonant edge
  lp.frequency.setValueAtTime(2600, t);
  lp.frequency.exponentialRampToValueAtTime(200, t + 0.18);
  o.connect(lp).connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.22);
};

// --- Versus multi-cell phrase FX (pack 2). Sequencer passes `secondsPerStep ×
// span` as `durSec` so each voice fills its 2- or 4-cell footprint; palette
// audition falls back to ~0.3s (span 2) / ~0.6s (span 4). --------------------

/** "Downer": span-4 mirror of Riser — falling BP noise + saw into the downbeat. */
const downer: Voice = (ctx, t, out, _freq, durSec = 0.6) => {
  const master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(out);
  const end = t + durSec;

  const noise = noiseSource(ctx);
  noise.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 3;
  bp.frequency.setValueAtTime(7000, t);
  bp.frequency.exponentialRampToValueAtTime(500, end);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.42, t + durSec * 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, end + 0.04); // soft land
  noise.connect(bp).connect(g).connect(master);
  noise.start(t);
  noise.stop(end + 0.06);

  const o = ctx.createOscillator();
  o.type = "sawtooth";
  o.frequency.setValueAtTime(1200, t);
  o.frequency.exponentialRampToValueAtTime(160, end);
  const og = ctx.createGain();
  og.gain.setValueAtTime(0.0001, t);
  og.gain.linearRampToValueAtTime(0.12, t + durSec * 0.35);
  og.gain.exponentialRampToValueAtTime(0.0001, end + 0.04);
  o.connect(og).connect(master);
  o.start(t);
  o.stop(end + 0.06);
};

/** "Rev hat": span-2 reverse closed-hat — swell then hard cut (+ tiny tick). */
const revHat: Voice = (ctx, t, out, _freq, durSec = 0.3) => {
  const master = ctx.createGain();
  // daily-votes-5: "rev hat is a little loud" — trim from 0.4.
  master.gain.value = 0.32;
  master.connect(out);
  const end = t + durSec;

  const noise = noiseSource(ctx);
  noise.loop = true;
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 5500;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.55, end - 0.008); // reverse swell
  g.gain.setValueAtTime(0.0001, end); // hard cut
  noise.connect(hp).connect(g).connect(master);
  noise.start(t);
  noise.stop(end + 0.02);

  // Tiny hat tick on the cut so the pickup reads as landing on the next hit.
  const tick = noiseSource(ctx);
  const thp = ctx.createBiquadFilter();
  thp.type = "highpass";
  thp.frequency.value = 7000;
  const tg = ctx.createGain();
  tg.gain.setValueAtTime(0.35, end - 0.004);
  tg.gain.exponentialRampToValueAtTime(0.0001, end + 0.03);
  tick.connect(thp).connect(tg).connect(master);
  tick.start(end - 0.004);
  tick.stop(end + 0.04);
};

/**
 * "Impact": a cinematic trailer-hit. A bright high-passed noise "crack" plus a
 * detuned metallic braaam cluster that swoops down into pitch and rings through a
 * long tail carry the sound in the mid/high registers, over a short restrained sub
 * thump for weight. Deliberately NOT a lone sub kick anymore — the old version
 * lived in the kick's own band (80->38 Hz sine), so Boom/Punch on the same step
 * masked it completely and it was inaudible. Its voice now sits above the kick and
 * rings out after it, so it cuts through even when a kick lands on the same column
 * and the kit bus is ducked.
 */
const impact: Voice = (ctx, t, out, _freq, durSec = 0.4) => {
  const master = ctx.createGain();
  master.gain.value = 0.7;
  master.connect(out);
  // Bloom past the visual footprint so the hit rings out and stays recognizable
  // even at fast tempos where the 2-step footprint is short.
  const ring = Math.max(durSec, 0.5);
  const end = t + ring;

  // Restrained sub thump — weight without fighting the kick's fundamental, and
  // gone quickly so the metallic ring is left exposed.
  const sub = ctx.createOscillator();
  sub.type = "sine";
  sub.frequency.setValueAtTime(115, t);
  sub.frequency.exponentialRampToValueAtTime(46, t + 0.09);
  const sg = ctx.createGain();
  sg.gain.setValueAtTime(0.0001, t);
  sg.gain.exponentialRampToValueAtTime(0.5, t + 0.005);
  sg.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  sub.connect(sg).connect(master);
  sub.start(t);
  sub.stop(t + 0.18);

  // Metallic braaam cluster — a slightly detuned minor stack that swoops down into
  // pitch and rings through the tail. This is the defining, unique voice, sitting
  // in the low-mids/mids where no drum kick lives. A closing lowpass darkens the
  // ring as it decays so it blooms rather than fizzes.
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(3600, t);
  lp.frequency.exponentialRampToValueAtTime(1400, end);
  lp.connect(master);
  const cluster = [116.5, 155.6, 196, 233.1, 293.7, 392];
  cluster.forEach((f, i) => {
    const o = ctx.createOscillator();
    o.type = i % 2 === 0 ? "sawtooth" : "triangle";
    const detune = i % 2 === 0 ? 1 : 1.008; // slight beating -> metallic grit
    o.frequency.setValueAtTime(f * 1.35 * detune, t);
    o.frequency.exponentialRampToValueAtTime(f * detune, t + 0.11);
    const og = ctx.createGain();
    const amp = 0.13 / (1 + i * 0.35);
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(amp, t + 0.012);
    og.gain.exponentialRampToValueAtTime(0.0001, end);
    o.connect(og).connect(lp);
    o.start(t);
    o.stop(end + 0.02);
  });

  // Bright transient crack — a sharp high-passed noise burst so the attack is
  // unmistakable and survives the kit-bus duck.
  const noise = noiseSource(ctx);
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 2400;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.5, t);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  noise.connect(hp).connect(ng).connect(master);
  noise.start(t);
  noise.stop(t + 0.07);
};

/** "Whoosh": span-2 moving bandpass noise with a rise–fall arc (not a one-way climb). */
const whoosh: Voice = (ctx, t, out, _freq, durSec = 0.3) => {
  const master = ctx.createGain();
  master.gain.value = 0.45;
  master.connect(out);
  const end = t + durSec;
  const mid = t + durSec * 0.5;

  const noise = noiseSource(ctx);
  noise.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 1.4;
  bp.frequency.setValueAtTime(800, t);
  bp.frequency.exponentialRampToValueAtTime(3200, mid);
  bp.frequency.exponentialRampToValueAtTime(900, end);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.4, mid);
  g.gain.exponentialRampToValueAtTime(0.0001, end + 0.02);
  noise.connect(bp).connect(g).connect(master);
  noise.start(t);
  noise.stop(end + 0.04);
};

/** "Sub drop": a dubstep-style wobble ("wub-wub") bass. A detuned sawtooth pair
 *  (rich harmonics) plus a clean sub sine (low-end weight) run through a
 *  high-resonance lowpass whose cutoff an LFO sweeps ~2 cycles across the note, so
 *  even one hit already reads as a wobbling "wub-wub"; back-to-back hits keep the
 *  wobble going. `freq` is the genre root from the melody resolver so the wob stays
 *  in key (falls back to A1). Soft-clipped like Sub so the low end still reads on
 *  laptop/phone speakers. */
/**
 * "Sub drop": a wub-wub sub bass sweep. Pitch from the melody resolver, soft-clipped
 * like Sub. daily-votes-5: the wub edit was "wayyyy too loud / too crisp" — gain,
 * resonance, and brightness are dialled back with a fixed lowpass ceiling.
 */
const subDrop: Voice = (ctx, t, out, freq = SUB_HZ, durSec = 0.6) => {
  const master = ctx.createGain();
  master.gain.value = 0.28; // was 0.55 — ear-splitting after the wub rework
  master.connect(out);
  const end = t + durSec;

  // Amp envelope: quick-but-soft attack, hold through the note, smooth release.
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.9, t + 0.018);
  g.gain.setValueAtTime(0.9, Math.max(t + 0.02, end - 0.06));
  g.gain.exponentialRampToValueAtTime(0.0001, end + 0.04);
  g.connect(master);

  // Fixed lowpass ceiling kills the crisp top end that made the wob pierce.
  const ceiling = ctx.createBiquadFilter();
  ceiling.type = "lowpass";
  ceiling.frequency.value = 2500;
  ceiling.Q.value = 0.5;
  ceiling.connect(g);

  // Post-filter soft-clip: adds the growl and keeps the low wob audible on small
  // speakers (same SAT_CURVE trick as the Sub voice).
  const shaper = ctx.createWaveShaper();
  shaper.curve = SAT_CURVE;
  shaper.oversample = "2x";
  shaper.connect(ceiling);

  // Resonant lowpass — the wob. Milder Q + narrower LFO so peak stays ~800 Hz.
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.value = 5; // was 9 — less vocal/screamy
  const baseCutoff = 480;
  lp.frequency.setValueAtTime(baseCutoff, t);
  lp.connect(shaper);

  // Filter LFO: ~2 sweeps; depth 320 → peak ~800 Hz (was ~1260).
  const lfo = ctx.createOscillator();
  lfo.type = "sine";
  lfo.frequency.value = 2 / durSec;
  const lfoDepth = ctx.createGain();
  lfoDepth.gain.value = 320;
  lfo.connect(lfoDepth).connect(lp.frequency);
  lfo.start(t);
  lfo.stop(end + 0.05);

  const startOsc = (o: OscillatorNode, level: number) => {
    const og = ctx.createGain();
    og.gain.value = level;
    o.connect(og).connect(lp);
    o.start(t);
    o.stop(end + 0.05);
  };

  // Detuned saw pair: the harmonic-rich body the filter chews on. A tiny attack
  // pitch-settle gives punch, then it holds a steady low note the filter wobbles.
  for (const detune of [-9, 9]) {
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.detune.value = detune;
    o.frequency.setValueAtTime(freq * 1.5, t);
    o.frequency.exponentialRampToValueAtTime(freq, t + 0.03);
    startOsc(o, 0.5);
  }

  // Sub sine for low-end weight — also through the wob, but the trough passes its
  // fundamental so the bottom stays solid.
  const subOsc = ctx.createOscillator();
  subOsc.type = "sine";
  subOsc.frequency.setValueAtTime(freq, t);
  startOsc(subOsc, 0.7);
};

/**
 * Inharmonic square-oscillator ratios behind the metallic 808/909 hi-hat timbre: a
 * dense cluster of partials that a high bandpass picks out as shimmer. Shared by the
 * hat-fill ticks so every hit has real metallic body, not just white-noise hiss.
 */
const HAT_FILL_RATIOS = [2, 3, 4.16, 5.43, 6.79, 8.21];

/**
 * "Hat fill": a span-2 accelerating closed-hat mini-roll that resolves on an open
 * hat. Each tick blends a metallic square cluster (HAT_FILL_RATIOS) with an airy
 * noise "chick", so it reads as a real hi-hat shimmer instead of a row of thin,
 * identical white-noise ticks (the old "too cheap" sound). Deterministic per-tick
 * pitch/decay jitter plus a crescendo keep it from machine-gunning, and the final
 * hit rings open for a flourish.
 */
const hatFill: Voice = (ctx, t, out, _freq, durSec = 0.3) => {
  const master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(out);
  const n = Math.max(4, Math.min(6, Math.round(durSec / 0.045)));

  for (let i = 0; i < n; i++) {
    const u = i / Math.max(1, n - 1);
    const last = i === n - 1;
    // Square-ish acceleration into the boundary.
    const ht = t + (u * u * 0.55 + u * 0.45) * durSec;
    const cresc = 0.4 + 0.6 * u;
    // Deterministic golden-ratio jitter so ticks vary without RNG (identical replays).
    const jitter = ((i * 0.618033) % 1) - 0.5; // -0.5..0.5
    const fund = 200 * (1 + jitter * 0.14); // slight metallic pitch drift per tick
    const decay = last ? 0.24 : 0.028 + 0.012 * u; // final tick rings open
    const amp = 0.5 * cresc * (last ? 1.1 : 1);

    // High bandpass + highpass extract the bright metallic top of the cluster.
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = last ? 8500 : 9500;
    bp.Q.value = 0.7;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 6800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, ht);
    g.gain.exponentialRampToValueAtTime(amp, ht + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, ht + decay);
    bp.connect(hp).connect(g).connect(master);

    // Metallic square cluster — the body/shimmer.
    for (const r of HAT_FILL_RATIOS) {
      const o = ctx.createOscillator();
      o.type = "square";
      o.frequency.value = fund * r;
      o.connect(bp);
      o.start(ht);
      o.stop(ht + decay + 0.02);
    }
    // Airy noise chick blended on top for breath.
    const noise = noiseSource(ctx);
    const ng = ctx.createGain();
    ng.gain.value = 0.6;
    noise.connect(ng).connect(bp);
    noise.start(ht);
    noise.stop(ht + decay + 0.02);
  }
};

/** "Haze": span-4 air bed — looped noise with a slow LPF open, flat gain (not a climb). */
const noiseWash: Voice = (ctx, t, out, _freq, durSec = 0.6) => {
  const master = ctx.createGain();
  // Close enough to sit in the kit; the 5 kHz shelf is what stops the icepick
  // without the muffled "next room" bed the dual-LPF pass made.
  master.gain.value = 0.16;
  master.connect(out);
  const end = t + durSec;

  const noise = noiseSource(ctx);
  noise.loop = true;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(1600, t);
  lp.frequency.linearRampToValueAtTime(3400, end); // presence open, not 5.2 kHz hiss
  const shelf = ctx.createBiquadFilter();
  shelf.type = "highshelf";
  shelf.frequency.value = 4500;
  shelf.gain.value = -12; // shave sibilance, leave the mid air forward
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.32, t + durSec * 0.12);
  g.gain.setValueAtTime(0.32, end - durSec * 0.12);
  g.gain.exponentialRampToValueAtTime(0.0001, end + 0.04);
  noise.connect(lp).connect(shelf).connect(g).connect(master);
  noise.start(t);
  noise.stop(end + 0.05);
};

/** "Tom run": span-4 descending tom fill — 4 pitched hits across durSec. */
const tomRun: Voice = (ctx, t, out, _freq, durSec = 0.6) => {
  const master = ctx.createGain();
  master.gain.value = 0.85; // daily-votes: "tom run can be a little louder"
  master.connect(out);
  const pitches = [220, 165, 110, 80];

  for (let i = 0; i < pitches.length; i++) {
    const ht = t + (i / pitches.length) * durSec;
    const body = ctx.createOscillator();
    body.type = "sine";
    body.frequency.setValueAtTime(pitches[i], ht);
    body.frequency.exponentialRampToValueAtTime(pitches[i] * 0.7, ht + 0.12);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, ht);
    bg.gain.exponentialRampToValueAtTime(0.7, ht + 0.004);
    bg.gain.exponentialRampToValueAtTime(0.0001, ht + 0.14);
    body.connect(bg).connect(master);
    body.start(ht);
    body.stop(ht + 0.16);

    const slap = noiseSource(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 900;
    bp.Q.value = 1;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.22, ht);
    ng.gain.exponentialRampToValueAtTime(0.0001, ht + 0.04);
    slap.connect(bp).connect(ng).connect(master);
    slap.start(ht);
    slap.stop(ht + 0.05);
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
  shaker,
  crash,
  pluck,
  chord,
  lead,
  ride,
  clave,
  sub,
  conga,
  // Versus-expansion voices.
  punch,
  thud,
  snap,
  brush,
  smack,
  roll,
  maraca,
  tamb,
  riser,
  cabasa,
  cowbell,
  bongo,
  tabla,
  block,
  clank,
  china,
  gong,
  bell,
  reese,
  keys,
  organ,
  chime,
  zap,
  // Versus multi-cell phrase FX (pack 2).
  downer,
  revHat,
  impact,
  whoosh,
  subDrop,
  hatFill,
  noiseWash,
  tomRun,
};
