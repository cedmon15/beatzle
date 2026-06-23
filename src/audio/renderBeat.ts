import type { Pattern, SoundId } from "../types";
import type { MelodyResolver } from "../game/melody";
import { VOICES } from "./voices";

// Offline render of a player's beat into a shareable WAV blob. Re-runs the exact
// same synthesis (audio/voices.ts) into an OfflineAudioContext, so the clip sounds
// like what the player heard via "Play yours" — but rendered silently in a few
// milliseconds rather than in real time. Pure: no React, no live AudioEngine
// singleton, no Math.random in the timing (noise buffers aside), so it can be
// driven straight from a result/share handler.

/** Mirror AudioEngine's master gain so the offline mix matches live levels. */
const MASTER_GAIN = 0.9;
/** Kick clarity duck (kitBus dips then recovers), copied from AudioEngine.duckKitBus. */
const DUCK = 0.55;
const DUCK_RELEASE = 0.1;
/** Ring-out after the last loop so tails (crash ~1.15s) aren't clipped. */
const TAIL_SECONDS = 1.5;
const SAMPLE_RATE = 44100;

interface RenderOptions {
  pattern: Pattern;
  steps: number;
  bpm: number;
  /** Per-step note (Hz) for melodic voices; matches the puzzle's melody. */
  melody?: MelodyResolver;
  /** Times to repeat the bar back-to-back. */
  loops?: number;
}

type OfflineCtor = new (
  channels: number,
  length: number,
  sampleRate: number
) => OfflineAudioContext;

function offlineCtor(): OfflineCtor | null {
  return (
    (window.OfflineAudioContext as OfflineCtor | undefined) ||
    (window as unknown as { webkitOfflineAudioContext?: OfflineCtor })
      .webkitOfflineAudioContext ||
    null
  );
}

/** True when the browser can render audio offline (gates the audio-share path). */
export function canRenderBeat(): boolean {
  return offlineCtor() !== null;
}

async function renderBeatToBuffer({
  pattern,
  steps,
  bpm,
  melody,
  loops = 3,
}: RenderOptions): Promise<AudioBuffer> {
  const Ctor = offlineCtor();
  if (!Ctor) throw new Error("OfflineAudioContext unsupported");

  const secondsPerStep = ((60 / bpm) * 4) / steps;
  const barDur = steps * secondsPerStep;
  const totalDur = barDur * loops + TAIL_SECONDS;
  const ctx = new Ctor(1, Math.ceil(totalDur * SAMPLE_RATE), SAMPLE_RATE);

  // Rebuild the live node graph: kick bypasses ducking, everything else rides the
  // kitBus that dips briefly when the kick lands.
  const master = ctx.createGain();
  master.gain.value = MASTER_GAIN;
  master.connect(ctx.destination);
  const kickOut = ctx.createGain();
  kickOut.connect(master);
  const kitBus = ctx.createGain();
  kitBus.connect(master);

  const ids = Object.keys(pattern) as SoundId[];
  for (let loop = 0; loop < loops; loop++) {
    const base = loop * barDur;
    for (let step = 0; step < steps; step++) {
      const time = base + step * secondsPerStep;
      for (const id of ids) {
        if (!pattern[id]?.[step]) continue;
        const freq = melody?.(id, step);
        if (id === "bass") {
          kitBus.gain.setValueAtTime(DUCK, time);
          kitBus.gain.linearRampToValueAtTime(1, time + DUCK_RELEASE);
          VOICES[id](ctx, time, kickOut, freq);
        } else {
          VOICES[id](ctx, time, kitBus, freq);
        }
      }
    }
  }

  return ctx.startRendering();
}

/** Render the beat and encode it as a 16-bit PCM mono WAV blob. */
export async function renderBeatToWav(opts: RenderOptions): Promise<Blob> {
  const buffer = await renderBeatToBuffer(opts);
  return audioBufferToWav(buffer);
}

/** Encode an AudioBuffer (first channel) as a 16-bit PCM mono WAV blob. */
function audioBufferToWav(buffer: AudioBuffer): Blob {
  const samples = buffer.getChannelData(0);
  const sampleRate = buffer.sampleRate;
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const view = new DataView(new ArrayBuffer(44 + dataSize));

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  // RIFF header
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  // fmt chunk
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * bytesPerSample, true); // byte rate
  view.setUint16(32, bytesPerSample, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  // data chunk
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += bytesPerSample;
  }

  return new Blob([view], { type: "audio/wav" });
}
