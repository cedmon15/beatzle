import type { Genre, LevelConfig, Pattern, Score, SoundId } from "../types";
import { ALL_SOUND_IDS } from "./sounds";

// Shareable result. Instead of a Wordle-style per-cell grid (which leaked the
// daily's exact hit positions — green + yellow == the target), the share now
// renders an *anti-cheat* emoji beat: the player's lanes are kept count-for-count
// so it still reads like a real groove, but positions are shuffled, colors are
// reassigned and lanes are reordered, so nothing maps back to the puzzle. A
// separate accuracy bar carries the brag/comparison signal.

const GENRE_LABEL: Record<Genre, string> = {
  boombap: "Boom Bap",
  trap: "Trap",
  disco: "Disco",
  house: "House",
  techno: "Techno",
  dnb: "Drum & Bass",
  drill: "Drill",
};

// Distinct full-width color squares, one per lane (assignment is randomized per
// share so a color never identifies an instrument). Rests are the dark square.
const LANE_COLORS = ["🟥", "🟧", "🟨", "🟩", "🟦", "🟪", "🟫"];
const REST = "⬛";

const BAR = 8;
// Dashed separator between stacked 8-step bars. Heavy-minus is emoji-width, so it
// lines up with the 8 square columns above/below it on iOS.
const DIVIDER = "➖".repeat(BAR);

const APP_URL = "https://groovle-puzzle.vercel.app/";

/** Fisher–Yates shuffle (cosmetic only — never feeds the seeded generators). */
function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Join cells into one contiguous run of square emoji — no spaces. Messaging
 * apps (iMessage, Android) render a text space at a different width than an
 * emoji square, so any separator breaks vertical column alignment. A solid run,
 * Wordle-style, lines up identically across all of them.
 */
function joinCells(cells: string[]): string {
  return cells.join("");
}

/**
 * Lay lanes out as emoji rows. Beats wider than one bar (8 steps) are stacked into
 * 8-wide bars separated by a dashed divider, mirroring the on-screen 16-step grid
 * (Grid.tsx) so a row never overflows an iPhone message bubble and wraps.
 */
function renderBars(lanes: string[][], steps: number): string {
  if (steps <= BAR) return lanes.map(joinCells).join("\n");
  const bars: string[] = [];
  for (let start = 0; start < steps; start += BAR) {
    bars.push(
      lanes.map((cells) => joinCells(cells.slice(start, start + BAR))).join("\n")
    );
  }
  return bars.join(`\n${DIVIDER}\n`);
}

/**
 * Render the player's beat as a scrambled, un-cheatable emoji grid. Each lane
 * the player actually used keeps its hit COUNT (so density still looks musical)
 * but its hits are randomly repositioned, recolored, and the lanes shuffled.
 */
function buildScrambledGrid(
  player: Pattern,
  sounds: SoundId[],
  steps: number
): string {
  const laneCounts = sounds
    .map((id) => (player[id] ?? []).slice(0, steps).filter(Boolean).length)
    .filter((count) => count > 0);
  // Empty grid (player placed nothing): a single blank bar so the share still
  // reads as a beat rather than collapsing to no rows.
  if (laneCounts.length === 0) {
    return renderBars([Array<string>(steps).fill(REST)], steps);
  }
  const colors = shuffle(LANE_COLORS);
  const lanes = shuffle(laneCounts).map((count, i) => {
    const color = colors[i % colors.length];
    const cells = shuffle([
      ...Array<boolean>(count).fill(true),
      ...Array<boolean>(Math.max(0, steps - count)).fill(false),
    ]);
    return cells.map((on) => (on ? color : REST));
  });
  return renderBars(lanes, steps);
}

export interface ShareParams {
  level: number;
  score: Score;
  config: LevelConfig;
  player: Pattern;
  /** Daily puzzles get the "Daily" header; levels get "Level N". */
  daily?: boolean;
}

/** Build the full clipboard share string. */
export function buildShareText({
  level,
  score,
  config,
  player,
  daily,
}: ShareParams): string {
  const genre = GENRE_LABEL[config.genre];
  const header = daily
    ? `🥁 Groovle Daily · ${genre} · ${config.bpm} BPM`
    : `🥁 Groovle · Level ${level} · ${genre} · ${config.bpm} BPM`;
  const grid = buildScrambledGrid(player, config.sounds, config.steps);
  return `${header}\n${grid}\n${score.accuracy}% match\n🎧 ${APP_URL}`;
}

// ---------- Sandbox remix links (no server) ----------
// A sandbox creation is encoded into a compact string that rides in the URL
// hash (#remix=...). This is the lightweight "publish" path: a link is fully
// self-contained, so others can open it and play/remix the beat with no DB.

const GENRES: Genre[] = [
  "boombap",
  "trap",
  "disco",
  "house",
  "techno",
  "dnb",
  "drill",
];

export interface RemixState {
  genre: Genre;
  steps: number;
  bpm: number;
  pattern: Pattern;
}

/** Encode a sandbox beat to a base64 string. Only non-empty lanes are stored. */
export function encodeRemix(state: RemixState): string {
  const rows = ALL_SOUND_IDS.filter((id) => state.pattern[id]?.some(Boolean))
    .map(
      (id) =>
        `${id}:${(state.pattern[id] ?? []).map((b) => (b ? 1 : 0)).join("")}`
    )
    .join(",");
  return btoa(`${state.genre}|${state.steps}|${state.bpm}|${rows}`);
}

/** Decode a remix string back into sandbox state, or null if it's malformed. */
export function decodeRemix(code: string): RemixState | null {
  try {
    const [genre, stepsStr, bpmStr, rowsStr = ""] = atob(code).split("|");
    const steps = parseInt(stepsStr, 10);
    const bpm = parseInt(bpmStr, 10);
    if (!GENRES.includes(genre as Genre)) return null;
    if (!Number.isFinite(steps) || steps < 1 || steps > 64) return null;
    if (!Number.isFinite(bpm) || bpm < 40 || bpm > 240) return null;
    const pattern: Pattern = {};
    if (rowsStr) {
      for (const seg of rowsStr.split(",")) {
        const [id, bits] = seg.split(":");
        if (!ALL_SOUND_IDS.includes(id as SoundId) || !bits) continue;
        pattern[id as SoundId] = bits.split("").map((c) => c === "1");
      }
    }
    return { genre: genre as Genre, steps, bpm, pattern };
  } catch {
    return null;
  }
}
