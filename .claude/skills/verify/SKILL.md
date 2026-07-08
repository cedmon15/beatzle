---
name: verify
description: How to run and visually verify Beatzle changes end-to-end (dev server + Playwright driving the game, screenshots mid-playback).
---

# Verifying Beatzle changes at runtime

## Launch

`npm run dev` serves at http://localhost:5173 (check with curl first — it's often
already running; playwright.config.ts also reuses an existing server).

## Drive the game with Playwright

`@playwright/test` is installed with Chromium. A standalone Node script works
(resolve the module via `createRequire("<repo>/package.json")` if the script
lives outside the repo). Launch with
`args: ["--autoplay-policy=no-user-gesture-required"]` — Web Audio then runs
headless and the sequencer/playhead advance for real.

Routes: `/#/practice` (level intro → click `Start`), `/#/sandbox` (free build,
no intro), `/#/daily`. See `e2e/helpers.ts` for selectors.

Key handles:
- Grid cells: `button[data-sound="bass"][data-step="0"]` inside `.grid` /
  `[data-tour="grid"]`. Clicking toggles a cell.
- Transport: buttons named `▶ Play the beat` / `▶ Play yours`, flip to `Stop`
  while live.
- Playback frames: click Play, then burst `page.screenshot()` every ~110–160ms
  (16 slots ≈ 150ms/slot at 100 BPM). Clip to the grid's bounding box.

## Gotchas

- **Practice level 1 is one-shot**: the LOOP toggle is disabled ("Loop unlocks
  on level 2"), so playback ends after one bar and the Stop button disappears.
  Use the **sandbox** for looping playback (always loops, full 16-sound kit).
- **Park the mouse** (`page.mouse.move(5, 5)`) after clicking — the `.cell:hover`
  tint (khaki `--paper-2`) otherwise pollutes screenshots and looks like a bug.
- Phone-width (~412px) sandbox/daily wraps the 16-step grid into stacked 8+8
  halves — useful for verifying per-cell visuals across the split.
- Reduced-motion: `page.emulateMedia({ reducedMotion: "reduce" })` mid-session
  works; do it while playback is actually running.
- A React `flushSync` warning from Grid.tsx on load is pre-existing noise.
