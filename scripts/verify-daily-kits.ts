/**
 * Regression check for daily kit size (3 or 4) and per-sound presence in the
 * target pattern. Run: npx tsx scripts/verify-daily-kits.ts
 */
import { generateDailyPattern } from "../src/game/generator.ts";
import { getDailyLevel } from "../src/game/levels.ts";

const start = new Date(2024, 0, 1);
const days = 365 * 3;
let threeSound = 0;
let fourSound = 0;
let silentSlots = 0;
let totalSlots = 0;

for (let d = 0; d < days; d++) {
  const date = new Date(start);
  date.setDate(start.getDate() + d);
  const cfg = getDailyLevel(date);
  const size = cfg.sounds.length;

  if (size === 3) threeSound++;
  else if (size === 4) fourSound++;
  else {
    console.error(`Invalid kit size ${size} on ${date.toISOString().slice(0, 10)}`);
    process.exit(1);
  }

  const pattern = generateDailyPattern(
    cfg.seed,
    cfg.genre,
    cfg.steps,
    cfg.sounds
  );
  for (const id of cfg.sounds) {
    totalSlots++;
    if (!pattern[id]?.some(Boolean)) {
      silentSlots++;
      console.error(
        `Silent ${id} on ${date.toISOString().slice(0, 10)} kit=${cfg.sounds.join(",")}`
      );
    }
  }
}

const easyRatio = threeSound / days;
console.log(`Checked ${days} days`);
console.log(`3-sound: ${threeSound} (${(easyRatio * 100).toFixed(1)}%)`);
console.log(`4-sound: ${fourSound}`);
console.log(`Silent kit slots: ${silentSlots}/${totalSlots}`);

if (easyRatio < 0.12 || easyRatio > 0.16) {
  console.warn(
    `Warning: 3-sound ratio ${(easyRatio * 100).toFixed(1)}% outside ~14% band`
  );
}

// Jun 18 2026 boombap repro — Shimmer (openHat) was in kit but silent before fix.
const today = new Date(2026, 5, 18);
const todayCfg = getDailyLevel(today);
const todayPat = generateDailyPattern(
  todayCfg.seed,
  todayCfg.genre,
  todayCfg.steps,
  todayCfg.sounds
);
console.log(`Jun 18 2026: kit=${todayCfg.sounds.join(",")}`);
for (const id of todayCfg.sounds) {
  const hits = todayPat[id]?.filter(Boolean).length ?? 0;
  console.log(`  ${id}: ${hits} hit(s)`);
  if (hits < 1) {
    console.error(`Jun 18 2026 ${id} still silent`);
    process.exit(1);
  }
}

if (silentSlots > 0) process.exit(1);
console.log("OK");
