# Reveal sting audio — attribution

The win/loss reveal stings are external sound effects (not synthesized by the
game). They are bundled here and played on the result-screen crown. They come
from two sources with different licenses — see the "License" column.

## Defaults (current)
From **Pixabay** (https://pixabay.com), Pixabay Content License — free to use,
**no attribution required**; may not be redistributed as standalone downloads.

| Bundled as | Original file | License |
|---|---|---|
| `win-fanfare.mp3` | "u_ss015dykrt-brass-fanfare-with-timpani-and-winchimes-reverberated-146260.mp3" | Pixabay (contributor: u_ss015dykrt) |
| `loss-trumpet.mp3` | "universfield-failure-trumpet-242645.mp3" | Pixabay (contributor: universfield) |

## Alternates (extra options in the lab)
By **Gravity Sound**, **CC BY 4.0**
(https://creativecommons.org/licenses/by/4.0/). Filenames changed; audio unmodified.

| Bundled as | Original file | Source |
|---|---|---|
| `win-completion.mp3` | "Completion (Gravity Sound).mp3" | https://commons.wikimedia.org/wiki/File:Completion_(Gravity_Sound).mp3 |
| `loss-damaged.mp3` | "Damaged Retro (Gravity Sound).mp3" | https://commons.wikimedia.org/wiki/File:Damaged_Retro_(Gravity_Sound).mp3 |
| `loss-smack.mp3` | "Smack (Gravity Sound).mp3" | https://commons.wikimedia.org/wiki/File:Smack_(Gravity_Sound).mp3 |

**If any CC BY 4.0 sound is the active default at release**, its credit
("Sound: Gravity Sound — CC BY 4.0") must appear somewhere user-reachable (e.g.
an About/Credits screen). The Pixabay defaults require no attribution.

## Swapping a sting
Replace the file here (keep the name), or add a new `StingFile` entry in
`src/game/revealStore.ts` (`STING_LIBRARY`) and pick it in the Reveal lab
(`#/revlab` → Win/Loss tab). More Gravity Sound options on Wikimedia Commons:
"Completion Sound 1–12", "Error Sound 1–11", "Retro Sound", "Calm Sound 1–4".
