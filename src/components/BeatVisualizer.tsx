import { useEffect, useRef } from "react";
import { audioEngine, AUDIO_WAKE_EVENT } from "../audio/AudioEngine";

/**
 * Mirrored monochrome spectrum driven by the real master output (Feature:
 * short listen links). Reads `audioEngine.analyserTap()` — observation only,
 * so it can never disturb the look-ahead scheduler.
 *
 * Bars grow up AND down from a centre axis, so a loud hit uses the full height
 * of the lane instead of half of it, and the bar row always spans the lane edge
 * to edge (the pitch is derived from the measured width, so the last bar ends
 * exactly on the right edge). One ink at a level-driven alpha, no hue ramp: the
 * colours read as decoration rather than as a meter. Still deliberately NOT a
 * lit/unlit cell matrix — that reads as an empty step grid, which is the one
 * thing this screen must not look like it is showing.
 *
 * Most of the code below exists to stop the meter pumping as one block. Drum
 * hits are broadband, so a plain FFT meter throws every column to the same
 * height at the same instant and reads as a single flashing slab. Four things
 * break that up:
 *
 *  1. Per-band change detection — a band is drawn by how far it has risen above
 *     its OWN slow average, so the near-silent top octaves swing as far as the
 *     kick band does and steady level, however loud, stops counting.
 *  2. Per-band ballistics — bass and treble rise and fall on different clocks,
 *     so a broadband hit arrives across the lane as a stagger, not a step.
 *  3. Gravity, not a constant fall rate — bars hang for a moment and then
 *     accelerate away, with a deterministic per-bar jitter on the constant so
 *     neighbours never land together.
 *  4. Lateral smoothing across neighbours, so the row is one moving contour
 *     instead of N independent needles.
 *
 * There are no peak caps. Bars this fast leave their caps behind, and a row of
 * caps detached from the bars below them is just a second dashed contour
 * floating in the lane — noise. Dropping them also hands the bars the whole
 * half-lane, so a loud hit really does reach the edge.
 */

/** Target bar pitch (bar + gap) in CSS px. The bar COUNT follows the measured
 *  lane width from this, so a phone gets ~30 chunky bars and a desktop ~60 of
 *  the same size — rather than one fixed count that is coarse on desktop and
 *  hairline-thin on a phone. */
const BAR_PITCH = 11;
const MIN_BARS = 26;
const MAX_BARS = 72;

/** Analysed band, Hz. Outside this the synth kit carries nothing worth a bar —
 *  the top end in particular, where an 11kHz ceiling spent a quarter of the
 *  lane on octaves that are silent except during a cymbal. */
const F_LO = 45;
const F_HI = 9000;

/** Exponential attack rate, per second, bass band → treble band. Kept well
 *  short of instant: a treble attack fast enough to land inside one frame makes
 *  bars teleport rather than move, which reads as jitter however musical the
 *  underlying hit is. ~100ms and ~38ms time constants. */
const ATTACK_BASS = 10;
const ATTACK_TREBLE = 26;
/**
 * Fall is an acceleration (full-scale per second²), not a rate: bars hang for a
 * moment and then drop away, which is the part that reads as weight.
 *
 * Because the detector above reports CHANGE, its reading drops back to zero
 * between hits on its own — so gravity, not the signal, is what decides how
 * long a hit stays on screen, and therefore how dense the lane looks. Size it
 * against the grid: a 16th note is ~165ms at 90 BPM, so a bar must fall most of
 * the way inside roughly that or consecutive hits never separate and the lane
 * silts up into a wavy wall.
 *
 * Treble falls a little slower than bass. A hat is a click that is gone in two
 * frames, and dropped at the bass rate the whole right side of the lane flickers
 * too fast to read; the softer fall turns those clicks into visible flicks. The
 * split doubles as the stagger that keeps a broadband hit from landing as one
 * step across the whole lane.
 */
const GRAVITY_BASS = 26;
const GRAVITY_TREBLE = 15;

/**
 * Per-band detector. A bar shows how far its band is ABOVE that band's own
 * slow-moving average level — not where it sits inside a measured range.
 *
 * This is the single most important thing here, and the shape of it matters.
 *
 * A drum loop's raw spectrum is an almost static wedge (the bottom two octaves
 * are ~10× everything above them), so a meter drawn from raw level is the same
 * descending ramp on every frame and merely breathes. The obvious fix — scale
 * each band between its own recent floor and its own recent ceiling — is worse,
 * because a running ceiling snaps up to the live value the instant the band
 * gets louder. Any band sitting at its own recent maximum then reads as exactly
 * full scale, and on a loud, dense mix that is nearly every band nearly all the
 * time: the whole lane pins flat at maximum and stays there. No gamma or floor
 * tuning rescues it, because the ratio really is 1.0.
 *
 * Measuring the deviation above a slow average has no such fixed point. Steady
 * state is zero however loud the mix is — the average catches up and the bars
 * fall back — so the meter can only be driven by CHANGE, which for drums is
 * exactly the hits. Bars rest low and spike, per band, independently.
 */
/** How fast a band's reference average chases the band, per second. Must be
 *  slower than a drum hit (so a hit still reads) and faster than a phrase (so
 *  sustain stops counting). ~0.6s time constant. */
const MEAN_RATE_PER_S = 1.6;
/** Deviation above the average that counts as a full-height bar, in units of
 *  the analyser's dB window — 0.17 of an 82dB window ≈ 14dB over the band's own
 *  average, about what a drum transient does. Doubles as the amplitude trim:
 *  softening the ballistics costs the bars height, and opening this back up
 *  restores it without putting the twitch back. */
const OVER_RANGE = 0.17;
/** Bends the low end of that deviation down so small wobbles stay near the axis
 *  and only real hits climb. */
const BAND_GAMMA = 1.55;
/** A little absolute level mixed in, steeply curved so only genuinely loud
 *  bands get it. Keeps a busy band from reading identically to a silent one
 *  without ever being large enough to pin a bar. */
const ABS_MIX = 0.12;

/**
 * Resting pose: a shallow symmetric swell, held while stopped and used as the
 * single static frame under reduced motion. A meter flatlined on its axis left
 * the lane reading as an empty box waiting to be filled.
 */
function restingLevel(i: number, n: number): number {
  const t = n > 1 ? i / (n - 1) : 0;
  return 0.05 + 0.2 * Math.pow(Math.sin(Math.PI * t), 1.4);
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Stable 0..1 per bar — the ballistics jitter must not reshuffle every frame. */
function jitter(i: number): number {
  const s = Math.sin((i + 1) * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

type Rgb = [number, number, number];

function parseHex(hex: string, fallback: Rgb): Rgb {
  const m = hex.trim().replace("#", "");
  const full =
    m.length === 3
      ? m
          .split("")
          .map((c) => c + c)
          .join("")
      : m;
  if (full.length !== 6 || /[^0-9a-f]/i.test(full)) return fallback;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

/** Everything that is sized by the bar count. Rebuilt when the lane resizes. */
interface Bars {
  n: number;
  /** Drawn height, 0..1 of the half-lane. */
  level: Float32Array;
  /** Downward velocity under gravity; zeroed whenever a bar rises. */
  vel: Float32Array;
  /** Each band's slow-moving reference level. NaN until the band's first
   *  reading, which primes it — starting at zero would make the opening second
   *  read as one huge deviation and slam the whole lane to full. */
  mean: Float32Array;
  attack: Float32Array;
  gravity: Float32Array;
}

function makeBars(n: number): Bars {
  const attack = new Float32Array(n);
  const gravity = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (n - 1) : 0;
    attack[i] =
      (ATTACK_BASS + (ATTACK_TREBLE - ATTACK_BASS) * t) *
      (0.85 + 0.3 * jitter(i + 7));
    gravity[i] =
      (GRAVITY_BASS + (GRAVITY_TREBLE - GRAVITY_BASS) * t) *
      (0.7 + 0.6 * jitter(i));
  }
  const mean = new Float32Array(n);
  mean.fill(NaN);
  return {
    n,
    level: new Float32Array(n),
    vel: new Float32Array(n),
    mean,
    attack,
    gravity,
  };
}

/** Keep the visible shape across a resize (phone rotation) by resampling the
 *  old heights onto the new bar count instead of blanking the meter. */
function fitBars(prev: Bars | null, n: number): Bars {
  if (prev && prev.n === n) return prev;
  const next = makeBars(n);
  if (prev && prev.n > 0) {
    for (let i = 0; i < n; i++) {
      const j = Math.min(
        prev.n - 1,
        Math.round(n > 1 ? (i / (n - 1)) * (prev.n - 1) : 0)
      );
      next.level[i] = prev.level[j];
      next.mean[i] = prev.mean[j];
    }
  }
  return next;
}

/**
 * Bar → FFT bin range, log-spaced so the low end (where a kick and a snare
 * actually differ) gets as many bars as the top octaves.
 */
function bandEdges(
  n: number,
  binCount: number,
  sampleRate: number
): [number, number][] {
  const nyquist = sampleRate / 2;
  const toBin = (hz: number) =>
    Math.min(binCount - 1, Math.max(0, Math.round((hz / nyquist) * binCount)));
  const bands: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const lo = F_LO * Math.pow(F_HI / F_LO, i / n);
    const hi = F_LO * Math.pow(F_HI / F_LO, (i + 1) / n);
    const a = toBin(lo);
    // Neighbouring bars may still legitimately share a bin at the very bottom
    // of the range — but never zero bins.
    bands.push([a, Math.max(a + 1, toBin(hi))]);
  }
  return bands;
}

interface BeatVisualizerProps {
  /** Drives the rAF loop; false lets the bars fall to the resting pose. */
  playing: boolean;
}

export function BeatVisualizer({ playing }: BeatVisualizerProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Bar state survives re-renders so a parent repaint can't reset a fall.
  const barsRef = useRef<Bars | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;

    const ink = parseHex(
      getComputedStyle(wrap).getPropertyValue("--ink"),
      [21, 18, 11]
    );
    const inkA = (a: number) => `rgba(${ink[0]},${ink[1]},${ink[2]},${a})`;
    const reduced = prefersReducedMotion();
    let raf = 0;
    let css = { w: 0, h: 0, dpr: 1 };

    const resize = () => {
      // Measure the canvas, not the wrapper — the wrapper carries the padding
      // that insets the meter from the lane's edges.
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      css = { w: rect.width, h: rect.height, dpr };
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      barsRef.current = fitBars(
        barsRef.current,
        clamp(Math.round(rect.width / BAR_PITCH) || MIN_BARS, MIN_BARS, MAX_BARS)
      );
    };

    const draw = () => {
      const { w, h, dpr } = css;
      const bars = barsRef.current;
      if (!bars || w <= 0 || h <= 0) return;
      const n = bars.n;
      ctx2d.clearRect(0, 0, w, h);

      // Snap edges to device pixels: fractional bar edges soften into grey
      // fringes, which is the opposite of the flat hard-edged fills everything
      // else on the page is drawn with.
      const snap = (v: number) => Math.round(v * dpr) / dpr;
      const gap = clamp(Math.round(w / (n * 5)), 1, 3);
      const pitch = (w + gap) / n;
      const bw = pitch - gap;

      const cy = h / 2;
      const span = h / 2;
      // Never thinner than a square: at rest the row reads as a deliberate line
      // of ink blocks on the axis rather than as a meter that has died.
      const minHalf = Math.min(bw / 2, span);

      for (let i = 0; i < n; i++) {
        const x = snap(i * pitch);
        const bwPx = snap(i * pitch + bw) - x;
        const lvl = clamp(bars.level[i], 0, 1);
        const hh = minHalf + lvl * (span - minHalf);
        const y = snap(cy - hh);

        // Loud bars darken as well as grow, so a transient still reads on a
        // phone lane where there is little height to spend.
        ctx2d.fillStyle = inkA(0.32 + 0.58 * Math.min(1, lvl * 1.15));
        ctx2d.fillRect(x, y, bwPx, snap(cy + hh) - y);
      }
    };

    /** Ease every bar toward `target[i]`: exponential attack up, gravity down. */
    const step = (bars: Bars, dt: number, target: (i: number) => number) => {
      for (let i = 0; i < bars.n; i++) {
        const v = target(i);
        if (v >= bars.level[i]) {
          bars.level[i] += (v - bars.level[i]) * (1 - Math.exp(-bars.attack[i] * dt));
          bars.vel[i] = 0;
        } else {
          bars.vel[i] += bars.gravity[i] * dt;
          const next = bars.level[i] - bars.vel[i] * dt;
          if (next <= v) {
            bars.level[i] = v;
            bars.vel[i] = 0;
          } else {
            bars.level[i] = next;
          }
        }
      }
    };

    resize();

    if (reduced) {
      const bars = barsRef.current;
      if (bars) {
        for (let i = 0; i < bars.n; i++) {
          bars.level[i] = restingLevel(i, bars.n);
        }
      }
      draw();
      const ro = new ResizeObserver(() => {
        const b = barsRef.current;
        resize();
        const nb = barsRef.current;
        if (nb && nb !== b) {
          for (let i = 0; i < nb.n; i++) {
            nb.level[i] = restingLevel(i, nb.n);
          }
        }
        draw();
      });
      ro.observe(wrap);
      return () => ro.disconnect();
    }

    let last = performance.now();

    if (!playing) {
      // Let the bars fall into the resting pose under the same gravity rather
      // than snapping — the snap read as the meter glitching off, not settling.
      const settle = (now: number) => {
        const bars = barsRef.current;
        if (!bars) return;
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        step(bars, dt, (i) => restingLevel(i, bars.n));
        draw();
        let done = true;
        for (let i = 0; i < bars.n; i++) {
          // abs(), not a one-sided test: on first mount the bars start at zero
          // and have to RISE into the resting pose. A falling-only check calls
          // it settled on frame one and parks the lane flat.
          if (Math.abs(bars.level[i] - restingLevel(i, bars.n)) > 0.004) {
            done = false;
            break;
          }
        }
        // Settled: park. No loop burning frames behind an idle panel.
        if (!done) raf = requestAnimationFrame(settle);
      };
      raf = requestAnimationFrame(settle);
      const ro = new ResizeObserver(() => {
        resize();
        draw();
      });
      ro.observe(wrap);
      return () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
      };
    }

    let analyser = audioEngine.analyserTap();
    let bins: Uint8Array | null = null;
    let bands: [number, number][] = [];
    let bandsKey = "";
    const bind = (node: AnalyserNode) => {
      analyser = node;
      bins = new Uint8Array(node.frequencyBinCount);
      bandsKey = "";
    };
    if (analyser) bind(analyser);

    // iOS rebuilds the context on wake, which drops the tap — re-request rather
    // than holding a node that belongs to a closed context.
    const onWake = () => {
      const node = audioEngine.analyserTap();
      if (node) bind(node);
    };
    window.addEventListener(AUDIO_WAKE_EVENT, onWake);

    // Scratch for the lateral smoothing pass; resized with the bar count.
    let raw = new Float32Array(0);

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const bars = barsRef.current;
      if (!bars) return;
      // Clamp: a backgrounded tab resumes with a multi-second gap that would
      // slam every bar to zero in one step.
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;

      if (!analyser || !bins) {
        // Play was pressed before the context existed; pick the tap up as soon
        // as resume() has built it.
        const node = audioEngine.analyserTap();
        if (node) bind(node);
        step(bars, dt, () => 0);
        draw();
        return;
      }

      const key = `${bars.n}:${analyser.frequencyBinCount}:${analyser.context.sampleRate}`;
      if (key !== bandsKey) {
        bandsKey = key;
        bands = bandEdges(
          bars.n,
          analyser.frequencyBinCount,
          analyser.context.sampleRate
        );
      }
      if (raw.length !== bars.n) raw = new Float32Array(bars.n);

      analyser.getByteFrequencyData(bins as Uint8Array<ArrayBuffer>);
      for (let i = 0; i < bars.n; i++) {
        const [lo, hi] = bands[i];
        let sum = 0;
        for (let b = lo; b < hi; b++) sum += bins[b];
        const avg = sum / (hi - lo) / 255;

        // How far is this band above its own slow average right now?
        const mean = bars.mean[i];
        if (Number.isNaN(mean)) {
          bars.mean[i] = avg;
          raw[i] = 0;
          continue;
        }
        const over = Math.pow(
          clamp((avg - mean) / OVER_RANGE, 0, 1),
          BAND_GAMMA
        );
        bars.mean[i] =
          mean + (avg - mean) * (1 - Math.exp(-MEAN_RATE_PER_S * dt));
        raw[i] = (1 - ABS_MIX) * over + ABS_MIX * Math.pow(avg, 2.2);
      }

      // One lateral smoothing pass — turns a row of independent needles into a
      // contour that ripples, and hides single-bin FFT noise.
      const smoothed = (i: number) => {
        const a = raw[Math.max(0, i - 1)];
        const c = raw[Math.min(bars.n - 1, i + 1)];
        return 0.22 * a + 0.56 * raw[i] + 0.22 * c;
      };

      step(bars, dt, smoothed);
      draw();
    };
    raf = requestAnimationFrame(frame);

    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener(AUDIO_WAKE_EVENT, onWake);
    };
  }, [playing]);

  return (
    <div className="beat-viz" ref={wrapRef} aria-hidden="true">
      <canvas className="beat-viz__canvas" ref={canvasRef} />
    </div>
  );
}
