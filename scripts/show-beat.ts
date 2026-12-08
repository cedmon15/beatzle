/**
 * Reconstruct and print the grid for voted dailies from seed + genre + sounds.
 * Usage:
 *   npx tsx scripts/show-beat.ts
 *   npx tsx scripts/show-beat.ts data/daily-votes/daily-votes-2.txt
 *   npx tsx scripts/show-beat.ts bad
 *   npx tsx scripts/show-beat.ts 2026-08-06
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { generateDailyPattern } from "../src/game/generator.ts";
import { SOUNDS } from "../src/game/sounds.ts";
import type { Genre, SoundId } from "../src/types.ts";

interface VoteRecord {
  date: string;
  vote: "good" | "meh" | "bad";
  seed: number;
  genre: Genre;
  bpm: number;
  steps: number;
  sounds: SoundId[];
  note?: string;
  variant?: string;
}

const args = process.argv.slice(2);
const file = args.find((a) => a.endsWith(".txt")) ?? "data/daily-votes/daily-votes.txt";
const filter = args.find((a) => !a.endsWith(".txt"));

const rows = readFileSync(resolve(process.cwd(), file), "utf8")
  .split(/\r?\n/)
  .filter((line) => line.trim() && !line.trimStart().startsWith("#"))
  .map((line) => JSON.parse(line) as VoteRecord)
  .filter((r) => !filter || r.date === filter || r.vote === filter);

if (rows.length === 0) {
  console.log(`No matching rows in ${file}${filter ? ` for "${filter}"` : ""}.`);
  process.exit(0);
}

for (const r of rows) {
  // Regenerates with *current* shipping generator (post-lock). Old experiment
  // knobs in the vote file are ignored — useful for comparing "what it is now".
  const pattern = generateDailyPattern(r.seed, r.genre, r.steps, r.sounds);

  console.log(
    `\n${r.date}  ${r.genre} ${r.bpm}bpm  [${r.vote.toUpperCase()}]` +
      (r.variant ? `  was-knob=${r.variant}` : "")
  );
  if (r.note) console.log(`  note: ${r.note}`);
  const beat = Math.max(1, Math.round(r.steps / 4));
  const ruler = Array.from({ length: r.steps }, (_, i) =>
    i % beat === 0 ? "|" : " "
  ).join(" ");
  console.log(`  ${"".padEnd(10)}${ruler}`);
  for (const id of r.sounds) {
    const lane = pattern[id] ?? [];
    const cells = Array.from({ length: r.steps }, (_, i) =>
      lane[i] ? "X" : "."
    ).join(" ");
    const label = SOUNDS[id]?.label ?? id;
    const hits = lane.filter(Boolean).length;
    console.log(`  ${label.padEnd(8)} ${cells}  (${hits})`);
  }
}
