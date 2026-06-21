/**
 * Regression check for daily kit size (3–5, five only on Fridays) and per-sound
 * presence in the target pattern. Run: npx tsx scripts/verify-daily-kits.ts
 */
import { generateDailyPattern } from "../src/game/generator.ts";
import { getDailyLevel } from "../src/game/levels.ts";

const start = new Date(2024, 0, 1);
const days = 365 * 3;
const sizeCounts: Record<number, number> = { 3: 0, 4: 0, 5: 0 };
let silentSlots = 0;
let totalSlots = 0;
let fiveOnNonFriday = 0;
let fridays = 0;
let fiveOnFriday = 0;

for (let d = 0; d < days; d++) {
  const date = new Date(start);
  date.setDate(start.getDate() + d);
  const cfg = getDailyLevel(date);
  const size = cfg.sounds.length;
  const isFriday = date.getDay() === 5;

  if (isFriday) fridays++;
  if (size === 5) {
    if (isFriday) fiveOnFriday++;
    else fiveOnNonFriday++;
  }

  if (size >= 3 && size <= 5) sizeCounts[size]++;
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

const easyRatio = sizeCounts[3] / days;
console.log(`Checked ${days} days`);
console.log(`3-sound: ${sizeCounts[3]} (${(easyRatio * 100).toFixed(1)}%)`);
console.log(`4-sound: ${sizeCounts[4]} (${((sizeCounts[4] / days) * 100).toFixed(1)}%)`);
console.log(`5-sound: ${sizeCounts[5]} (${((sizeCounts[5] / days) * 100).toFixed(1)}%)`);
console.log(`5-sound on Friday: ${fiveOnFriday}/${fridays}`);
console.log(`Silent kit slots: ${silentSlots}/${totalSlots}`);

if (fiveOnNonFriday > 0) {
  console.error(`Found ${fiveOnNonFriday} five-instrument dailys on non-Fridays`);
  process.exit(1);
}

// pickDailyKit weights 3-sound days at ~25% on Fridays; ~36% on other weekdays.
if (easyRatio < 0.28 || easyRatio > 0.42) {
  console.warn(
    `Warning: 3-sound ratio ${(easyRatio * 100).toFixed(1)}% outside ~28-42% band`
  );
}

// Jun 18 2026 daily repro — every kit sound must be audible (no silent slots).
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
