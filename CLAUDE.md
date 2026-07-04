# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Beatzle — a hyper-casual browser audio puzzle game. Hear a synthesized drum loop, recreate it by placing shape+color cells on a step grid, submit for an accuracy score and a Wordle-style shareable result. React 18 + Vite + TypeScript, no backend, no audio assets, no UI framework (plain CSS design tokens).

## Commands

```bash
npm run dev          # Vite dev server at http://localhost:5173
npm run build        # tsc -b then vite build -> dist/
npm run typecheck    # tsc --noEmit (run this to verify changes; there are no unit tests)
npm run test:e2e     # Playwright visual QA / smoke tests (boots dev server itself)
npm run preview      # preview the production build
```

There is **no unit-test runner and no linter**. Correctness is verified with `npm run typecheck`. The Playwright suite (`e2e/`) is *visual QA / smoke tests* — it drives the game through its phases on three viewports (`desktop`, `tablet`, `phone`, all Chromium) and writes screenshots to `e2e/screenshots/`, prefixed by project name. Run one project with `npx playwright test --project=desktop`, a single file with `npx playwright test e2e/ui.spec.ts`. The config reuses an already-running dev server.

## Architecture

Three layers, each a directory under `src/`. The shared vocabulary lives in [src/types.ts](src/types.ts) (`SoundId`, `ShapeKind`, `Role`, `Genre`, `Pattern`, `LevelConfig`, `Score`) and is referenced across all three — changes there ripple widely.

- **`src/game/`** — pure, deterministic logic (no audio, no React). Seeded RNG, procedural generation, levels, scoring, share/remix encoding.
- **`src/audio/`** — Web Audio synthesis and scheduling. The only stateful singleton.
- **`src/components/` + `src/hooks/`** — React UI and the game state machines.

`App.tsx` is the whole router: a `Mode` (`menu`/`daily`/`practice`/`sandbox`) selects one screen; switching modes remounts the screen, which resets its state. A `#remix=...` URL hash deep-links straight into the sandbox.

### Determinism is the core contract

Everything that must be "the same beat for everyone" flows from a seed through `mulberry32` in [src/game/rng.ts](src/game/rng.ts). The daily puzzle seed comes from the date (`dailySeed`); each numbered level has a stable seed (`levelSeed`). Given a seed, the generator always returns the same `Pattern`. **Do not introduce `Math.random()` into generation, level config, or daily-kit selection** — it breaks share parity. Note that kit *selection* is seeded independently from pattern generation (XOR'd constants in `pickDailyKit`) so kit-logic tweaks don't shift the generated beat.

The seed namespace strings (`groovle-*` in `dailySeed`/`levelSeed`) and the `localStorage` keys (`groovle-daily-progress`, `groovle-practice-progress`, `groovle:has-submitted`, etc.) deliberately keep the app's original "groovle" name even after the **Beatzle** rebrand. They are never shown to users; renaming the seed strings would shift every generated beat (breaking parity with shared links and changing the daily puzzle), and renaming the storage keys would wipe existing players' saved progress. Leave them as-is.

### Role-based procedural generation

[src/game/generator.ts](src/game/generator.ts) is the heart of the game. Sounds are placed by **musical role** (`kick`, `backbeat`, `keepTime`, `accent`, `perc`, `cymbal`, `melodic`), not by id. Two maps drive everything: `SOUND_ROLE` (id → role) and `SOUND_DENSITY` (id → 0..1 busyness within its role). `placeRole` holds the per-genre placement rules. **To add a new sound, map it in both records** and it inherits genre-aware placement everywhere (levels, daily, sandbox tools). Entry points: `generatePattern` (levels), `generateDailyPattern` (daily — `requirePresence` forces every kit member to sound at least once), `fillLayer` (sandbox per-instrument), `mutatePattern` (sandbox "Variation", preserves the beat-1 kick anchor).

### Audio: one shared context, look-ahead scheduling

[src/audio/AudioEngine.ts](src/audio/AudioEngine.ts) exports a singleton `audioEngine` owning the one `AudioContext`. Voices are synthesized in [src/audio/voices.ts](src/audio/voices.ts) (`VOICES[soundId]`); the kick (`bass`) routes to a separate bus that ducks all other voices for clarity. Browsers block audio until a user gesture — callers must `resume()` (or `preview()`) from inside a click/tap handler. A large amount of this file handles **iOS Safari** quirks: contexts go `interrupted` on lock, or report `running` with a frozen `currentTime`. The engine detects frozen clocks, flags `pendingRebuild`, and rebuilds from the next user gesture; on recovery it dispatches `AUDIO_WAKE_EVENT` so sequencers re-anchor their clocks.

[src/audio/Sequencer.ts](src/audio/Sequencer.ts) implements the "Tale of Two Clocks" look-ahead scheduler: a coarse `setInterval` scans a short window ahead on the precise audio clock and schedules hits, so timing stays tight under React re-renders. `onStep` drives the cosmetic playhead. `updatePattern`/`setBpm` change a running loop mid-pass without restarting (used for live sandbox edits). `resyncClock` handles iOS wake. A "bar" is always treated as 4 beats split evenly across `steps`.

### Game state machines (hooks)

[src/hooks/useGame.ts](src/hooks/useGame.ts) drives the puzzle loop: phases `intro → building → result`, owns one `Sequencer` for both target preview and player playback, derives the target deterministically from config+seed via `useMemo`. It handles both `daily` and `level` puzzles, the **layer-peek** mechanic (isolate target instruments while previewing; budget = `ceil(kit/2)`), and practice progression. Practice progress persists to `localStorage` via [src/game/practiceProgress.ts](src/game/practiceProgress.ts) (`level` = frontier, `completedLevels` = the exact set of cleared levels, `hasBegun`), with cross-tab `storage`-event sync. Completion is tracked per level — clearing level 80 marks only 80, not 1..80 — so jumping ahead via the picker doesn't falsely mark earlier levels done. Strict-Mode double-invocation is explicitly guarded in `toggleCell` (live grid is read from a ref, not from inside `setState`). [src/hooks/useSandbox.ts](src/hooks/useSandbox.ts) is the free-build counterpart.

### Scoring & sharing

[src/game/scoring.ts](src/game/scoring.ts) scores with an **F1 measure over hit cells**, not raw cell equality — drum grids are sparse, so plain cell-match would give an empty grid ~90%. `perCell` (row-major, sounds × steps) feeds both the on-screen result and the emoji share grid in [src/game/share.ts](src/game/share.ts). Sandbox creations are encoded server-lessly into a base64 `#remix=` URL hash (`encodeRemix`/`decodeRemix`, only non-empty lanes stored, validated on decode).

### Dev/QA gating

[src/game/dev.ts](src/game/dev.ts): practice levels are ungated — every user can pick any level from 1 up to `MAX_PRACTICE_LEVEL` (the picker needs a finite ceiling since procedural levels are endless). `completedLevels` still drives the "completed ✓" marks, not unlocking.
