import { audioEngine, AUDIO_WAKE_EVENT } from "./AudioEngine";
import { Sequencer } from "./Sequencer";
import { makeMelody } from "../game/melody";
import { VERSUS_STEPS, VERSUS_MELODY_GENRE } from "../game/versusTypes";
import { loadBed, hasHits, resolveSting } from "../game/revealStore";

// Feature: reveal audio — the two layers that score the result screens.
//   1. A looping "bed" (composed beat) under the drumroll churn + grading, played
//      through the shared Sequencer with the versus melody key.
//   2. A one-shot win/loss STING on the crown — an external SFX file (not the kit
//      synths), fetched once and decoded through the shared AudioContext.
// Callers own start/stop (reduced-motion stays silent upstream); module-level
// state survives result-screen re-renders and remounts.

const melody = makeMelody(VERSUS_MELODY_GENRE, VERSUS_STEPS, 0x51ab);

/** The bed sits under the win/loss sting, but stays present in the mix. */
const REVEAL_BED_GAIN = 0.8;
/** Win/loss sting level (external files are hot — keep them from blaring). */
const STING_GAIN = 0.5;

let bedSeq: Sequencer | null = null;
let wakeBound = false;

function bindWake(): void {
  if (wakeBound || typeof window === "undefined") return;
  wakeBound = true;
  window.addEventListener(AUDIO_WAKE_EVENT, () => bedSeq?.resyncClock());
}

// ---- Bed (looping composed beat) --------------------------------------------
export function playRevealBed(): void {
  const beat = loadBed();
  if (!hasHits(beat.pattern)) return;
  bindWake();
  void audioEngine.resume();
  if (!bedSeq) bedSeq = new Sequencer();
  bedSeq.stop();
  bedSeq.start(beat.pattern, VERSUS_STEPS, beat.bpm, {
    loop: true,
    melody,
    gain: REVEAL_BED_GAIN,
  });
}

export function stopRevealBed(): void {
  bedSeq?.stop();
}

// ---- Win / loss sting (external SFX file) -----------------------------------
// Decoded buffers are cached by src so the crown fires without a fetch latency.
const bufferCache = new Map<string, AudioBuffer | Promise<AudioBuffer>>();
let activeSting: AudioBufferSourceNode | null = null;

function decode(src: string): Promise<AudioBuffer> {
  const hit = bufferCache.get(src);
  if (hit) return Promise.resolve(hit);
  const p = fetch(src)
    .then((r) => {
      if (!r.ok) throw new Error(`sting ${src}: ${r.status}`);
      return r.arrayBuffer();
    })
    .then((buf) => audioEngine.context.decodeAudioData(buf));
  bufferCache.set(src, p);
  p.then((b) => bufferCache.set(src, b)).catch(() => bufferCache.delete(src));
  return p;
}

function playFile(src: string): void {
  void audioEngine.resume();
  decode(src)
    .then((buf) => {
      const ctx = audioEngine.context;
      stopRevealSting();
      const node = ctx.createBufferSource();
      node.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = STING_GAIN;
      node.connect(gain).connect(ctx.destination);
      node.onended = () => {
        if (activeSting === node) activeSting = null;
      };
      activeSting = node;
      node.start();
    })
    .catch(() => {
      /* offline / decode fail — the crown is just silent */
    });
}

/** Warm the decode cache for the current win + loss stings (call on reveal mount). */
export function preloadRevealStings(): void {
  decode(resolveSting("win").src).catch(() => {});
  decode(resolveSting("loss").src).catch(() => {});
}

/** Play the win/loss sting once (on the crown), using the chosen file. */
export function playRevealSting(outcome: "win" | "loss"): void {
  playFile(resolveSting(outcome).src);
}

/** Preview any bundled sting file (Reveal lab). */
export function previewStingFile(src: string): void {
  playFile(src);
}

export function stopRevealSting(): void {
  try {
    activeSting?.stop();
  } catch {
    /* already stopped */
  }
  activeSting = null;
}

/** Stop everything the reveal is playing (unmount cleanup). */
export function stopRevealAudio(): void {
  stopRevealBed();
  stopRevealSting();
}
