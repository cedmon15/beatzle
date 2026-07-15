# Beatzle E2E benchmark (`bench-*.spec.ts`)

The `bench-*` specs are the **functional regression gate** for the app as it
looks and feels today. Unlike the older visual-QA specs (which mostly write
screenshots to `screenshots/` for eyeballing), every benchmark test **asserts
behavior** and **runs on all three projects** — `desktop`, `tablet`, `phone` —
so responsive breakpoints are exercised, not just captured.

If a future change breaks any of these, the intent of the change should be to
break them on purpose (and update the spec), never by accident.

## Run it

```bash
npm run test:e2e -- bench-              # whole benchmark, all 3 viewports
npx playwright test bench- --project=desktop   # one viewport
npx playwright test bench-daily        # one area
```

The config reuses an already-running dev server (`npm run dev`) or boots one.

## What each file covers

| File | Area |
| --- | --- |
| `bench-home-nav.spec.ts` | Home entry points, mode navigation, Back-to-menu, browser back/forward, deep links, unknown-hash fallback |
| `bench-daily.spec.ts` | Daily loop: play grid, per-attempt match %, 3-try result modal (Share/Remix/Keep playing), editable re-check, share link |
| `bench-practice.spec.ts` | Intro→build, level-1 gating, result Next/Retry, level picker (6 levels), completion marks, isolation palette at L3 |
| `bench-sandbox.spec.ts` | Remix screen: transport, tempo range 60–180, share gating, clear, palette select, `#remix=` encode→decode round-trip |
| `bench-howto.spec.ts` | "How to play" tour: launch from Home & Daily, spotlight/scrim/callout, step forward, close to a usable grid |
| `bench-grid.spec.ts` | Cell toggle (pointer + keyboard), clear, loop gating, play/stop transport, row-label preview, resolution caption, phone scroll/stacked toggle |
| `bench-helpers.ts` | Shared navigation + placement helpers |

**Versus / Party / Vote** are already covered functionally (with a mocked
`/api`) by `versus.spec.ts` and `party.spec.ts`; those are the benchmark for
multiplayer and are not duplicated here.

## Conventions

- Reduced motion is enabled per file via `page.emulateMedia({ reducedMotion })`
  (top-level `test.use({ reducedMotion })` is **not** a valid key — it is
  silently dropped).
- Step cells are selected by their accessible name `/<Sound> step <n>/` → the
  regex `/step/i` matches every build cell.
- Desktop-only tests (clipboard share) skip on `tablet`/`phone`; the phone grid
  layout toggle skips off `phone`.
