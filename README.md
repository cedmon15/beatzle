# Beatzle

A hyper-casual audio puzzle game for the browser. Hear a short drum loop, then
recreate it by placing shapes and colors on a step grid. Submit to get an
accuracy score and a Wordle-style shareable result.

All sounds are synthesized in the browser with the Web Audio API, so there are
no audio asset files. Target beats are generated procedurally from genre rules
(Boom Bap, Trap, Disco, House, Techno, Drum & Bass, Drill) and seeded
deterministically, so a given
level (and the daily puzzle) always produces the same beat for everyone.

## Modes

- **Daily Puzzle** - one date-seeded beat per day; everyone gets the same one,
  so scores are comparable. No account or backend required - the puzzle is
  derived from the date, not stored in a database.
- **Practice** - a gentle level ramp that grows the grid and the kit as you go.
- **Sandbox** - a free beat-builder with the full kit and no scoring. Generate a
  whole groove, fill a single layer, nudge a variation, or build by hand, then
  copy a self-contained **remix link** (the beat is encoded in the URL hash, so
  links are shareable with no server).
- **Beat Battle (versus)** - live 1v1, no accounts. Challenge a friend with a
  room link or queue for a random rival; both players build simultaneously
  under a shared timer (submit early to end it). **Standard** matches share one
  musically-viable kit (4-8 sounds); **Draft** matches take turns picking six
  sounds each from the full catalog. The winner comes from either a
  music-theory **auto-judge** (derived from the same genre rules as the
  generator) or a **public crowd vote** — a shareable page where listeners hear
  both beats anonymously and vote, until both players close the poll. The only
  backend feature: a small serverless API (`api/`) with ephemeral Redis rooms.

## Sound kit

Sixteen synthesized voices, each mapped to a shape + color: Boom, Crack, Tick,
Clap, Thump, Shimmer, Knock, Shake, Wash, Ring (ride), Clave, Sub (an 808
sub-bass) and Conga (the genre-signature percussion), plus three melodic voices —
Bass (a low bassline), Glow (a chordal stab/pad) and Lead (a bright synth line).

## Procedural generation

The generator places sounds by **musical role** (kick, backbeat, keep-time,
accent, perc, cymbal, ride, clave, sub, plus the melodic bass/stab/lead) rather
than by name, with per-genre templates and musical guards (groove anchors,
density caps, interlocking layers). Adding a new sound only means mapping it to a
role + density, after which it gets good-sounding placement everywhere - levels,
the daily, and the sandbox tools.

The genre lives in the **groove rules**, not just the kit: each genre has a
characteristic kick syncopation, snare placement and hat feel, so a bare
bass+snare+hat still reads as that genre. The **melodic voices play real notes**
— their pitch is a deterministic function of (genre, step) drawn from a per-genre
scale (see [src/game/melody.ts](src/game/melody.ts)), so each genre sits in its
own key/mood (dark phrygian techno, bright major disco, ...) while players only
ever transcribe rhythm.

Practice levels are built from **per-genre kit profiles**: each genre has a core
backbone plus a flavour pool, so a beat's instrumentation, groove, melody and
tempo make the genre recognizable by ear. Endless levels grow the kit with
difficulty but stay genre-forward (never the whole kit at once).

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

1. From the menu pick **Daily Puzzle**, **Practice**, or **Sandbox**.
2. In a puzzle, press **Start**, then **Play the beat** to hear the target loop.
3. Tap grid cells to place each sound's shape on the steps where you hear it.
   Each row is one sound; the **Hear your kit** palette auditions them (chips
   never place anything — notes only go down by tapping a cell).
4. Press **Play yours** to compare, then **Check it** to score.
5. Review your accuracy and emoji result, **Share**, and (in Practice) move to
   the **Next level**. The grid and palette grow as you progress.
6. In the **Sandbox**, use **Generate beat**, **Fill** (the selected sound),
   **Variation**, and **Clear**, set genre + tempo, then **Copy remix link**.

## Project layout

```
src/
  audio/      AudioEngine, synthesized voices, look-ahead Sequencer
  game/       sound catalog, seeded RNG, role-based generator, levels, scoring, share/remix
  components/ Shape, Grid/Cell, Palette, TransportControls, ResultModal, Header,
              LevelIntro, Home, Puzzle, Sandbox
  hooks/      useGame (intro -> building -> result), useSandbox (free build)
  styles/     design tokens + global styles
e2e/          Playwright config + visual QA spec
```

## Scope

The single-player loop ("Hear It, Recreate It"), a date-seeded daily puzzle (no
database), procedural beats, accuracy scoring, shareable results, and a local
sandbox beat-builder with shareable remix links. Deferred for later:
online/crowd-sourced sandbox levels, and versus modes.
