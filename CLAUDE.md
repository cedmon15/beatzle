# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Beatzle — a hyper-casual browser audio puzzle game. Hear a synthesized drum loop, recreate it by placing shape+color cells on a step grid, submit for an accuracy score and a Wordle-style shareable result. React 18 + Vite + TypeScript, no audio assets, no UI framework (plain CSS design tokens). The single-player game is fully serverless; the **versus (Beat Battle) mode** adds the app's only backend: Vercel serverless functions in `api/` + Upstash Redis (see "Versus multiplayer" below).

## Commands

```bash
npm run dev          # Vite dev server at http://localhost:5173 (frontend only — versus screens show "reconnecting")
npm run dev:full     # vercel dev: Vite + api/ functions on one origin (needs `vercel link` + `vercel env pull`)
npm run build        # tsc -b then vite build -> dist/
npm run typecheck    # tsc --noEmit for src/ AND api/ (run this to verify changes; there are no unit tests)
npm run test:e2e     # Playwright visual QA / smoke tests (boots dev server itself)
npm run preview      # preview the production build
node scripts/versus-smoke.mjs [baseUrl]   # versus API end-to-end smoke (needs a running backend, default localhost:3000)
```

There is **no unit-test runner and no linter**. Correctness is verified with `npm run typecheck`. The Playwright suite (`e2e/`) is *visual QA / smoke tests* — it drives the game through its phases on three viewports (`desktop`, `tablet`, `phone`, all Chromium) and writes screenshots to `e2e/screenshots/`, prefixed by project name. Run one project with `npx playwright test --project=desktop`, a single file with `npx playwright test e2e/ui.spec.ts`. The config reuses an already-running dev server.

## Architecture

Three layers, each a directory under `src/`. The shared vocabulary lives in [src/types.ts](src/types.ts) (`SoundId`, `ShapeKind`, `Role`, `Genre`, `Pattern`, `LevelConfig`, `Score`) and is referenced across all three — changes there ripple widely.

- **`src/game/`** — pure, deterministic logic (no audio, no React). Seeded RNG, procedural generation, levels, scoring, share/remix encoding.
- **`src/audio/`** — Web Audio synthesis and scheduling. The only stateful singleton.
- **`src/components/` + `src/hooks/`** — React UI and the game state machines.

`App.tsx` is the whole router: a `Mode` (`menu`/`daily`/`practice`/`sandbox`/`versus`/`vote`) selects one screen; switching modes remounts the screen, which resets its state. A `#remix=...` URL hash deep-links straight into the sandbox; `#/versus?room=ID` and `#/vote?room=ID` deep-link into a battle room / its public vote page.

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

### Versus multiplayer (Beat Battle)

Live 1v1: two players build beats simultaneously under a shared timer; a winner comes from either the **quality grader** or **public voting**. No accounts — identity is an anonymous localStorage device token ([src/game/deviceToken.ts](src/game/deviceToken.ts)).

**Versus is genre-free** (players found genre-based scoring unfair). Versus never picks or shows a genre: kits are genre-agnostic, the grader knows no genre, and each player sets **their own tempo** on the build grid (`RoomPlayer.bpm`, clamped `VERSUS_BPM_MIN..MAX`; `Room.bpm = VERSUS_DEFAULT_BPM` only seeds the slider). Tempo **does** feed the grader: the beat is judged by whether its busyness works *at the chosen tempo* (density expectations + the wall-of-sound pivot scale by `tempoFill(bpm)` around `REF_BPM` — fewer hits ideal when fast, more tolerated when slow), so picking a tempo that suits your beat is rewarded. Melodic voices use one fixed key (`VERSUS_MELODY_GENRE` → `makeMelody`). Genre stays fully intact for single-player (daily/practice/sandbox). The versus grid is **32 steps = 2 bars** (`VERSUS_STEPS`); the Sequencer plays a grid over `barsForSteps(steps)` bars ([src/game/grid.ts](src/game/grid.ts)) so 32 steps is longer, not faster — timing is bit-identical for every ≤16-step single-player grid.

- **Backend** — the app's only server state. Vercel functions in `api/` (`room.ts` create/poll, `room-action.ts` join/ready/pick/submit/closeVoting/leave, `queue.ts` random matchmaking, `vote.ts` public ballots) + Upstash Redis (`Redis.fromEnv()`; env via the Vercel Marketplace integration, pulled locally with `vercel env pull .env.development.local`). One JSON room per match under `vs:room:{id}` with a TTL, mutated through a CAS Lua script in [api/_lib/roomStore.ts](api/_lib/roomStore.ts) — every race (double join, draft turn, double submit) resolves there. **Timers are lazy**: `advanceRoom(room, now)` applies expired deadlines (draft auto-picks, build forfeits) on every read/mutation; there is no cron. Clients poll ~1.5s ([src/hooks/usePoll.ts](src/hooks/usePoll.ts)); `serverNow` in every response drives a clock offset for countdowns. `api/` functions import shared pure modules from `src/game/` directly (they must stay DOM-free — that's why `ALL_SOUND_IDS` lives in [src/game/soundIds.ts](src/game/soundIds.ts), not sounds.ts which pulls in Web Audio voices). Typecheck covers `api/` via `api/tsconfig.json`.
- **Relative imports in `api/` (and every `src/game/` module it reaches) need explicit `.js` extensions.** Vercel transpiles each `api/**.ts` file in place rather than bundling, and the root `package.json` sets `"type": "module"` — so the deployed functions are real Node ESM, where an extensionless `import "../src/game/levels"` dies at cold start with `ERR_MODULE_NOT_FOUND`. It only bites in the cloud: `vercel dev` and Vite both resolve extensionless fine. `api/tsconfig.json` therefore sets `moduleResolution: "NodeNext"` so `npm run typecheck` catches a missing extension (TS2835) instead of a live deploy doing it. Write `./rng.js` even though the file is `rng.ts` — tsc, Vite, and Vercel's tracer all map `.js` → `.ts`.
- **Shared pure modules** — [src/game/versusTypes.ts](src/game/versusTypes.ts) (wire types: full `Room` never leaves the server; clients get `RedactedRoom` — tokens stripped, opponent pattern hidden until voting/done). [src/game/versusCodec.ts](src/game/versusCodec.ts) is the strict pattern codec (all kit lanes, exact lane length, ≤1KB) used across the trust boundary — `decodeRemix` stays lenient, this one doesn't. [src/game/versusKit.ts](src/game/versusKit.ts) builds 4–8-sound kits **genre-agnostically** from the full catalog (`pickVersusKit(size, seed)` — kick+backbeat+timekeeper always guaranteed, extras favour unused roles).
- **Quality grader** — [src/game/quality.ts](src/game/quality.ts) scores a beat on its own merits (no target, no genre): `qualityScore(pattern, kit, steps, bpm)` → foundation/timekeeping/groove/density/coverage, rescaled to what the kit can achieve (draft kits may lack roles). `bpm` is the player's chosen tempo — only the density band + wall-of-sound pivot use it (see `tempoFill`), so the same grid scores differently at different tempos. It is **self-contained** — universal groove theory (kick on downbeats, backbeat on 2 & 4, steady pulse, syncopation sweet spot, sane busyness), **bar-aware** (positions tiled per 16-step bar so 32 steps = 2 bars), density expectation from a genre-free `ROLE_TARGET_FILL × SOUND_DENSITY`. It no longer derives from `roleExpectation()`/`placeRole` (that coupling was genre-specific). `COMPONENT_HELP` gives each category a one-line player-facing explanation (shown on the result screen). The server computes the authoritative score at submit time. Calibration: a tidy beat scores high, empty grid = 0, slammed full grid stays low (global >60%-fill dampener).
- **Draft mode** — pick order `DRAFT_ORDER` = A B B A B A B A B A B A (6 sounds each) over the full 16-sound catalog; 25s per pick, timeouts auto-pick deterministically (seeded from `room.seed ^ pickIndex`). Reachable via friend challenge **or the random queue** (per-mode queue lists in [api/queue.ts](api/queue.ts): `vs:queue:standard` / `vs:queue:draft`, so like matches like).
- **Voting** — vote-judged rooms go to a public `#/vote?room=` page: beats anonymized A/B (side = `hashString("groovle-vote-"+roomId) % 2`), one vote per device token + soft per-room IP cap, tallies in separate `INCR` keys, names revealed only after BOTH players press "close voting" (or a 24h deadline).
- **Client** — [src/hooks/useVersus.ts](src/hooks/useVersus.ts) is the match state machine (modeled on useSandbox: one Sequencer, ref-guarded `toggleCell`); grid mirrors to `groovle-versus-grid-{roomId}` and tempo to `groovle-versus-bpm-{roomId}` for refresh-rejoin; the build screen auto-submits at countdown 0 (sending the player's chosen `bpm`). Melody parity across clients/voters via `makeMelody(VERSUS_MELODY_GENRE, steps, room.seed)`. **No Generate/Fill/Variation in versus** — assists would trivialize the grader; the only build control is the per-player tempo slider. The 32-step grid uses the same responsive engine as single-player but the scroll/stacked toggle is offered on **desktop too** (`grid--wide` in [Grid.tsx](src/components/Grid.tsx) + [global.css](src/styles/global.css)): default is a scrolling row; stacked splits into two 16-step bars that scroll horizontally on phones. `e2e/versus.spec.ts` covers every screen state with a mocked `/api` (hermetic, all three viewports).
- New seed namespaces keep the `groovle-` prefix convention: `groovle-quality-*`, `groovle-vote-*`, and localStorage `groovle-device-token` / `groovle-player-name` / `groovle-versus-grid-*` / `groovle-versus-bpm-*`.
