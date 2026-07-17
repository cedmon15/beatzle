/**
 * Regression check for daily kits after locking vote-pass winners.
 * Weekdays: 4 sounds; Thursday always +1 statement FX (size 5).
 * Fridays: 4 drums + always 1 statement FX (+ optional ornament) → 5–6.
 * Impact is a statement FX but uses the backbeat role (not isSpiceFx) — count it
 * separately. Every kit sound must sound at least once. Run:
 *   npx tsx scripts/verify-daily-kits.ts
 */
import { generateDailyPattern, isSpiceFx } from "../src/game/generator.ts";
import { getDailyLevel } from "../src/game/levels.ts";

const start = new Date(2024, 0, 1);
const days = 365 * 3;
const sizeCounts: Record<number, number> = { 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
let silentSlots = 0;
let totalSlots = 0;
let fridays = 0;
let fridayNoStatement = 0;
let fridayUnderFive = 0;
let thursdayNoStatement = 0;
let thursdayUnderFive = 0;
let thursdays = 0;
let impactDays = 0;
const spiceCounts: Record<string, number> = {};

for (let d = 0; d < days; d++) {
  const date = new Date(start);
  date.setDate(start.getDate() + d);
  const cfg = getDailyLevel(date);
  const size = cfg.sounds.length;
  const isFriday = date.getDay() === 5;
  const isThursday = date.getDay() === 4;
  const spice = cfg.sounds.filter(isSpiceFx);
  const hasImpact = cfg.sounds.includes("impact");
  // Statement = spice FX or Impact (backbeat role, still a Thursday/Friday add-on).
  const hasStatement = spice.length > 0 || hasImpact;

  if (isFriday) {
    fridays++;
    if (size < 5) fridayUnderFive++;
    if (!hasStatement) fridayNoStatement++;
  }
  if (isThursday) {
    thursdays++;
    if (size < 5) thursdayUnderFive++;
    if (!hasStatement) thursdayNoStatement++;
  }
  if (hasImpact) impactDays++;
  for (const id of spice) {
    spiceCounts[id] = (spiceCounts[id] ?? 0) + 1;
  }
  if (hasImpact) spiceCounts["impact"] = (spiceCounts["impact"] ?? 0) + 1;

  if (size >= 3 && size <= 7) sizeCounts[size] = (sizeCounts[size] ?? 0) + 1;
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

console.log(`Checked ${days} days`);
for (const n of [3, 4, 5, 6, 7]) {
  if (sizeCounts[n])
    console.log(
      `${n}-sound: ${sizeCounts[n]} (${((sizeCounts[n] / days) * 100).toFixed(1)}%)`
    );
}
console.log(`Fridays with statement FX: ${fridays - fridayNoStatement}/${fridays}`);
console.log(`Fridays size≥5: ${fridays - fridayUnderFive}/${fridays}`);
console.log(`Thursdays with statement FX: ${thursdays - thursdayNoStatement}/${thursdays}`);
console.log(`Thursdays size≥5: ${thursdays - thursdayUnderFive}/${thursdays}`);
console.log(`Impact appearances: ${impactDays}`);
console.log("Spice FX counts:", spiceCounts);
console.log(`Silent kit slots: ${silentSlots}/${totalSlots}`);

if (fridayNoStatement > 0) {
  console.error(`Found ${fridayNoStatement} Fridays with no statement FX`);
  process.exit(1);
}
if (fridayUnderFive > 0) {
  console.error(`Found ${fridayUnderFive} Fridays under 5 sounds`);
  process.exit(1);
}
if (thursdayNoStatement > 0) {
  console.error(`Found ${thursdayNoStatement} Thursdays with no statement FX`);
  process.exit(1);
}
if (thursdayUnderFive > 0) {
  console.error(`Found ${thursdayUnderFive} Thursdays under 5 sounds`);
  process.exit(1);
}
if (impactDays < fridays * 0.15) {
  console.error(
    `Impact too rare (${impactDays} days) — weighted pool should land often`
  );
  process.exit(1);
}
if (silentSlots > 0) process.exit(1);
console.log("OK");
