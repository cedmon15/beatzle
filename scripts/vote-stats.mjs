// One-off batch aggregate for a daily-votes file. Usage: node scripts/vote-stats.mjs data/daily-votes/daily-votes-4.txt
import { readFileSync } from "node:fs";

const file = process.argv[2] ?? "data/daily-votes/daily-votes-4.txt";
const rows = readFileSync(file, "utf8")
  .split(/\r?\n/)
  .filter((l) => l.trim() && !l.startsWith("#"))
  .map((l) => JSON.parse(l));

const v = { good: 0, meh: 0, bad: 0 };
rows.forEach((r) => v[r.vote]++);
console.log(`TOTAL ${rows.length}`, v, `good%=${((100 * v.good) / rows.length).toFixed(0)}`);

const g = {};
for (const r of rows) {
  g[r.genre] ??= { good: 0, meh: 0, bad: 0 };
  g[r.genre][r.vote]++;
}
console.log("\nBY GENRE (good/meh/bad):");
for (const k of Object.keys(g).sort())
  console.log(`  ${k.padEnd(8)} ${g[k].good}/${g[k].meh}/${g[k].bad}`);

const snd = {};
for (const r of rows)
  for (const s of r.sounds) {
    snd[s] ??= { good: 0, meh: 0, bad: 0, n: 0 };
    snd[s][r.vote]++;
    snd[s].n++;
  }
console.log("\nBY SOUND (n: good/meh/bad, neg=meh+bad %):");
for (const k of Object.keys(snd).sort(
  (a, b) => (snd[b].bad + snd[b].meh) / snd[b].n - (snd[a].bad + snd[a].meh) / snd[a].n
)) {
  const s = snd[k];
  const neg = ((100 * (s.bad + s.meh)) / s.n).toFixed(0);
  console.log(`  ${k.padEnd(9)} ${s.n}: ${s.good}/${s.meh}/${s.bad}  neg=${neg}%`);
}

const ks = {};
for (const r of rows) {
  const n = r.sounds.length;
  ks[n] ??= { good: 0, meh: 0, bad: 0 };
  ks[n][r.vote]++;
}
console.log("\nBY KIT SIZE:");
for (const k of Object.keys(ks).sort())
  console.log(`  ${k} sounds: ${ks[k].good}/${ks[k].meh}/${ks[k].bad}`);

const fxset = new Set([
  "riser", "downer", "impact", "roll", "hatFill", "whoosh", "revHat", "tomRun", "noiseWash", "subDrop",
]);
const fx = { with: { good: 0, meh: 0, bad: 0 }, without: { good: 0, meh: 0, bad: 0 } };
for (const r of rows) {
  const has = r.sounds.some((s) => fxset.has(s));
  fx[has ? "with" : "without"][r.vote]++;
}
console.log("\nSPICE FX present:", fx.with, " absent:", fx.without);

console.log("\nALL NOTES:");
for (const r of rows)
  if (r.note)
    console.log(`  [${r.vote}] ${r.date} ${r.genre} ${r.bpm} kit=${r.sounds.join(",")}\n      "${r.note}"`);
