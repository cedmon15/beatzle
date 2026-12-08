/**
 * Inspect how a given sound (or genre) was actually generated across all vote
 * files, grouped by vote. Regenerates with the *current* shipping generator so
 * we can see what separates the "good" placements from the "bad" ones.
 * Usage:
 *   npx tsx scripts/analyze-sound.ts brush        # every beat whose kit has brush
 *   npx tsx scripts/analyze-sound.ts genre=drill  # every drill beat, all lanes
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { generateDailyPattern } from "../src/game/generator.ts";
import type { Genre, SoundId } from "../src/types.ts";

interface Row {
  date: string;
  vote: "good" | "meh" | "bad";
  seed: number;
  genre: Genre;
  bpm: number;
  steps: number;
  sounds: SoundId[];
  note?: string;
}

const arg = process.argv[2] ?? "brush";
const genreMode = arg.startsWith("genre=");
const target = genreMode ? arg.slice(6) : arg;

const files = ["daily-votes.txt", "daily-votes-2.txt", "daily-votes-3.txt"].map(
  (f) => `data/daily-votes/${f}`
);
const all: Row[] = [];
for (const f of files) {
  let txt: string;
  try {
    txt = readFileSync(resolve(process.cwd(), f), "utf8");
  } catch {
    continue;
  }
  for (const line of txt.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    all.push(JSON.parse(line) as Row);
  }
}

const rows = genreMode
  ? all.filter((r) => r.genre === target)
  : all.filter((r) => r.sounds.includes(target as SoundId));

function laneStr(arr: boolean[] | undefined, steps: number): string {
  return Array.from({ length: steps }, (_, i) => (arr?.[i] ? "X" : ".")).join("");
}

for (const vote of ["good", "meh", "bad"] as const) {
  const group = rows.filter((r) => r.vote === vote);
  if (!group.length) continue;
  console.log(`\n===== ${vote.toUpperCase()} (${group.length}) =====`);
  for (const r of group) {
    const p = generateDailyPattern(r.seed, r.genre, r.steps, r.sounds);
    console.log(
      `${r.date} ${r.genre} ${r.bpm}bpm ${r.steps}st  kit=${r.sounds.join(",")}`
    );
    if (genreMode) {
      for (const id of r.sounds) {
        const lane = laneStr(p[id], r.steps);
        const hits = (p[id] ?? []).filter(Boolean).length;
        console.log(`   ${id.padEnd(8)} [${hits}] ${lane}`);
      }
    } else {
      const lane = laneStr(p[target as SoundId], r.steps);
      const hits = (p[target as SoundId] ?? []).filter(Boolean).length;
      console.log(`   ${target.padEnd(8)} [${hits}] ${lane}`);
    }
    if (r.note) console.log(`   note: ${r.note}`);
  }
}
