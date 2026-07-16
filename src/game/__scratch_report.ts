import { getDailyLevel } from "./levels.js";
import { ALL_SOUND_IDS } from "./soundIds.js";
import { SOUND_ROLE } from "./generator.js";

const DAYS = 1095;
const start = new Date(2026, 0, 1); start.setHours(12, 0, 0, 0);
const count: Record<string, number> = {};
for (const id of ALL_SOUND_IDS) count[id] = 0;
for (let d = 0; d < DAYS; d++) {
  const date = new Date(start.getTime()); date.setDate(start.getDate() + d);
  for (const id of getDailyLevel(date).sounds) count[id]++;
}
const rows = ALL_SOUND_IDS
  .map((id) => ({ id, role: SOUND_ROLE[id], pct: (100 * count[id]) / DAYS }))
  .sort((a, b) => b.pct - a.pct);
let under5 = 0, under3 = 0;
console.log("sound".padEnd(10), "role".padEnd(10), "%");
for (const r of rows) {
  console.log(r.id.padEnd(10), r.role.padEnd(10), r.pct.toFixed(1).padStart(5), r.pct < 5 ? (r.pct < 3 ? "  <3%" : "  <5%") : "");
  if (r.pct < 5) under5++;
  if (r.pct < 3) under3++;
}
console.log(`\n${under5} sounds under 5% (${under3} under 3%) of ${ALL_SOUND_IDS.length}`);
