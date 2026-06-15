# BeatMatch

A hyper-casual audio puzzle game for the browser. Hear a short drum loop, then
recreate it by placing shapes and colors on a step grid. Submit to get an
accuracy score and a Wordle-style shareable result.

All sounds are synthesized in the browser with the Web Audio API, so there are
no audio asset files. Target beats are generated procedurally from genre rules
(Boom Bap, Trap, Disco, Synthwave) and seeded deterministically, so a given
level always produces the same beat for everyone.

## Stack

- React 18 + Vite + TypeScript
- Web Audio API (synthesized drum voices)
- Plain CSS design-token system (no UI framework)
- Playwright for visual QA / smoke tests

## Getting started

```bash
npm install
npm run dev        # start the dev server at http://localhost:5173
```

## Scripts

| Script              | What it does                                  |
| ------------------- | --------------------------------------------- |
| `npm run dev`       | Start the Vite dev server                     |
| `npm run build`     | Typecheck and build for production (`dist/`)  |
| `npm run preview`   | Preview the production build                  |
| `npm run typecheck` | Type-check without emitting                   |
| `npm run test:e2e`  | Run Playwright visual QA (screenshots in `e2e/screenshots/`) |

## How to play

1. Read the level intro and press **Start the puzzle**.
2. Press **Play the beat** to hear the target loop.
3. Tap grid cells to place each sound's shape on the steps where you hear it.
   Each row is one sound; the **Your shapes** legend auditions them.
4. Press **Play yours** to compare, then **Check it** to score.
5. Review your accuracy and emoji result, **Share results**, and move to the
   **Next level**. The grid and palette grow as you progress.

## Project layout

```
src/
  audio/      AudioEngine, synthesized voices, look-ahead Sequencer
  game/       sound catalog, seeded RNG, procedural generator, levels, scoring, share
  components/ Shape, Grid/Cell, Palette, TransportControls, ResultModal, Header, LevelIntro
  hooks/      useGame state machine (intro -> building -> result)
  styles/     design tokens + global styles
e2e/          Playwright config + visual QA spec
```

## Scope

This is the single-player MVP: the core "Hear It, Recreate It" loop, procedural
beats, accuracy scoring, and shareable results. Deferred for later: sandbox
level creator, online crowd-sourced levels, and versus modes.
