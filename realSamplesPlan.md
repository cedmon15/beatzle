# Plan: Real Audio Samples (Kit Packs)

## Goal
Replace (or augment) the fully-synthesized drum voices with real, recorded one-shot
samples, and introduce **per-genre kit packs** so the same musical role can have a
different timbre per genre - e.g. the "Boom" (kick) is a dusty boombap thump in
Boom Bap, a long 808 in Trap, and a punchy four-on-the-floor kick in House. This
delivers the "different kind of boom but still a boom" idea with real audio fidelity,
while keeping the existing shape/color game language and deterministic puzzles intact.

## Why this is worth doing
- The current engine is pure Web Audio synthesis (oscillators + filtered noise) in
  [src/audio/voices.ts](src/audio/voices.ts). It is tiny and asset-free, but reads as
  "drum machine / electronic" - styles like Lo-Fi, Reggaeton, and acoustic Funk sound
  stylized rather than authentic.
- We already rotate genres for the daily and sandbox. Samples make that rotation
  *audibly* richer without changing any game logic.
- The architecture has a clean seam (the `Voice` function type), so this is mostly
  additive, not a rewrite.

---

## Current architecture (the seam we build on)
- A voice is just a scheduler function:

```ts
// src/types.ts
export type Voice = (ctx: AudioContext, time: number, out: AudioNode) => void;
```

- [src/audio/voices.ts](src/audio/voices.ts) exports `VOICES: Record<SoundId, Voice>`.
- [src/audio/AudioEngine.ts](src/audio/AudioEngine.ts) owns the single `AudioContext` +
  master gain and resolves a hit via `VOICES[sound](ctx, time, master)` in `trigger()`.
- [src/audio/Sequencer.ts](src/audio/Sequencer.ts) is a look-ahead scheduler: it schedules
  hits up to `scheduleAheadTime = 0.1s` in the future on the precise audio clock. **This
  is the key constraint: a sample's `AudioBuffer` must already be decoded before its
  trigger time** - we cannot fetch/decode at trigger.
- The `AudioContext` is created lazily inside a user gesture (`resume()`), because browsers
  block audio until the first interaction.

Because everything funnels through `VOICES` + `trigger()`, swapping in sample-backed voices
is global and free across Daily, Practice, and Sandbox.

---

## Design decisions

### 1. Sample-backed voice (same interface)
Add a factory that turns a decoded `AudioBuffer` into a `Voice`:

```ts
function sampleVoice(getBuffer: () => AudioBuffer | undefined, gain = 1): Voice {
  return (ctx, t, out) => {
    const buf = getBuffer();
    if (!buf) return;            // not loaded yet -> silent (or fall back, see below)
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = gain;         // per-sample level so the kit is balanced
    src.connect(g).connect(out);
    src.start(t);
  };
}
```

This keeps `AudioEngine.trigger` and the Sequencer untouched.

### 2. Per-genre kit packs (the core feature)
- A **kit pack** maps each `SoundId` to a sample asset (URL) + gain. Define one pack per
  genre family (some genres can share a pack initially).
- `AudioEngine` gains a notion of an **active kit**: `setKit(packId)`. `trigger` resolves
  the buffer for `(activeKit, soundId)`.
- The screens already know their genre, so they set the kit on mount / genre change:
  - [src/hooks/useGame.ts](src/hooks/useGame.ts): set kit from `config.genre`.
  - [src/hooks/useSandbox.ts](src/hooks/useSandbox.ts): set kit when `genre` changes.
- Mapping is `genre -> packId` (e.g. `boombap`/`lofi` share an acoustic pack; `trap` an
  808 pack; `disco`/`house`/`techno` an electronic pack; `reggaeton`/`funk` a live pack).

```mermaid
flowchart LR
  genre["active genre"] --> packId["genre -> packId"]
  packId --> active["AudioEngine.activeKit"]
  trig["trigger(soundId, t)"] --> lookup["buffers[activeKit][soundId]"]
  active --> lookup
  lookup --> play["sampleVoice plays AudioBuffer"]
```

### 3. Graceful fallback to synth
Keep [src/audio/voices.ts](src/audio/voices.ts) as a built-in fallback kit:
- If a pack/sample fails to load (network, decode error) or is still loading, `trigger`
  falls back to the existing synth `VOICES[soundId]`. The app is never silent and works
  offline / before assets arrive.
- Optional user toggle later: "Synth kit" vs "Sample kits".

---

## Asset strategy

### Sourcing & licensing (decide before downloading anything)
This is a product that may monetize, so licensing matters:
- Prefer **CC0 / public-domain** one-shots (e.g. Freesound CC0, 99Sounds free packs that
  permit commercial use, or self-recorded/rendered hits). Avoid anything CC-BY-NC or with
  attribution-only/commercial restrictions.
- Keep a `CREDITS.md` / license manifest listing each sample's source + license even for CC0,
  for due diligence.

### Format, size & budget
- One-shots are short; favor small, normalized, **mono** files.
- Use a compressed delivery format (`.ogg` or `.m4a`/AAC, with `.mp3` fallback) - browsers
  decode to PCM in memory anyway, so compression only saves download size.
- Target budget: ~12 sounds x ~4 packs ~= up to ~48 files; keep each well under ~50 KB so the
  full set is a small one-time download. Consider a single packs/ directory with a JSON manifest.
- Normalize loudness across samples so no pack is jarringly louder; per-sample `gain` in the
  pack handles fine balance.

### Manifest shape (example)
```ts
// src/audio/kits.ts
export const KITS: Record<KitId, Partial<Record<SoundId, { url: string; gain?: number }>>> = {
  acoustic:   { bass: { url: "/packs/acoustic/kick.ogg" }, snare: { url: "/packs/acoustic/snare.ogg" }, /* ... */ },
  eight08:    { bass: { url: "/packs/808/kick.ogg", gain: 0.9 }, /* ... */ },
  electronic: { /* ... */ },
};
// Any SoundId missing from a pack transparently falls back to its synth voice.
```

---

## Loading & decoding pipeline
- **Fetch eagerly, decode lazily.** Kick off `fetch()` of the pack ArrayBuffers at app start
  (network can run before any gesture). Decode to `AudioBuffer` once the `AudioContext` exists
  (first `resume()`), since `decodeAudioData` needs a context.
- Cache decoded buffers per context (mirror the existing `WeakMap<AudioContext, ...>` pattern
  in voices.ts).
- Decode in parallel; mark each `(kit, sound)` ready as it resolves. `trigger` checks readiness
  and falls back to synth if not ready.
- Surface a lightweight "loading sounds" indicator only if needed (the synth fallback means we
  don't have to block play on it).

```mermaid
flowchart TD
  start["app start"] --> fetchAll["fetch pack ArrayBuffers (parallel)"]
  gesture["first user gesture -> resume()"] --> ctx["AudioContext ready"]
  fetchAll --> decode
  ctx --> decode["decodeAudioData -> AudioBuffer cache"]
  decode --> ready["mark (kit, sound) ready"]
  ready --> trig["trigger uses sample; else synth fallback"]
```

---

## Code changes by file
- New [src/audio/kits.ts](src/audio/kits.ts): `KitId` type, `KITS` manifest, `genreToKit(genre)` map.
- New [src/audio/sampleLoader.ts](src/audio/sampleLoader.ts): fetch + decode + cache, `getBuffer(kit, sound)`, readiness tracking.
- [src/audio/voices.ts](src/audio/voices.ts): add `sampleVoice()` factory; keep synth voices as the fallback kit.
- [src/audio/AudioEngine.ts](src/audio/AudioEngine.ts): add `activeKit`, `setKit(id)`, kick off preload in `ensure()`/`resume()`, and make `trigger` resolve sample-first with synth fallback.
- [src/hooks/useGame.ts](src/hooks/useGame.ts) and [src/hooks/useSandbox.ts](src/hooks/useSandbox.ts): call `audioEngine.setKit(genreToKit(genre))` on mount / genre change.
- New `public/packs/...` assets + `CREDITS.md` license manifest.
- (Optional) [src/types.ts](src/types.ts): add `KitId` if we want it in the shared type vocabulary.

No changes needed to the Sequencer, the generator, scoring, sharing, or any game logic - the
sound is purely a timbre layer under the existing role-based patterns.

---

## Nice-to-haves (later, not v1)
- Subtle per-hit gain/pitch randomization (`playbackRate` jitter) for a less robotic, more human feel.
- Velocity layers (accent vs ghost hits) if we later add dynamics to the grid.
- A "Synth vs Samples" toggle and/or selectable kit in Sandbox.
- Lazy-load only the active genre's pack first, prefetch others on idle.

---

## Verification
- `npm run typecheck` and lint.
- Manual: each genre's Daily/Sandbox audibly uses its pack; cutting the network (or a bad URL)
  cleanly falls back to synth with no errors and no silence.
- Confirm no audible latency/timing drift vs synth (decode-ahead means buffers are ready; the
  0.1s look-ahead is unchanged).
- e2e smoke ([e2e/ui.spec.ts](e2e/ui.spec.ts)): assert the app still loads/plays with no console
  errors at phone/tablet/desktop (audio output itself isn't asserted in Playwright).
- Check production bundle/asset size stays within budget.

---

## Open questions (decide before building)
1. **Licensing source**: self-record/render our own hits, or curate CC0 packs? (Affects timeline + `CREDITS.md`.)
2. **v1 scope**: ship a *single* global sample kit first (simplest, proves the pipeline), or go
   straight to per-genre packs?
3. **Pack-to-genre grouping**: how many distinct packs for the 9 genres (e.g. 3-4 shared families vs one per genre)?
4. **Delivery format**: `.ogg` + `.mp3` fallback acceptable, or standardize on one?

## Out of scope
- No changes to pattern generation, scoring, sharing, or the deterministic daily.
- No streaming/online sample library or user-uploaded samples.
- No DAW-style mixing (per-track EQ, reverb sends) beyond simple per-sample gain.
