import { qualityScore } from "./src/game/quality.ts";
import { pickVersusKit } from "./src/game/versusKit.ts";
import type { Pattern, SoundId } from "./src/types.ts";

const STEPS = 32;
const kit = pickVersusKit(6, 12345);
const empty = (): Pattern =>
  Object.fromEntries(kit.map((id) => [id, new Array(STEPS).fill(false)]));
const set = (p: Pattern, id: SoundId | undefined, s: number[]) => {
  if (id && p[id]) for (const i of s) p[id]![i] = true;
};
const kick = kit.find((id) => id === "bass");
const back = kit.find((id) => ["snare", "clap"].includes(id));
const time = kit.find((id) => ["hat", "shaker", "ride"].includes(id));

// A well-formed but BUSY beat (full 16th carpet + extra perc) — suits slow, not fast.
const busy = empty();
set(busy, kick, [0, 4, 8, 12, 16, 20, 24, 28, 6, 14, 22, 30]);
set(busy, back, [4, 12, 20, 28]);
set(busy, time, [...Array(STEPS).keys()]);
for (const id of kit)
  if (![kick, back, time].includes(id)) set(busy, id, [2, 6, 10, 14, 18, 22, 26, 30]);

// A SPARSE, spacious beat — suits fast, feels empty slow.
const sparse = empty();
set(sparse, kick, [0, 16]);
set(sparse, back, [8, 24]);
set(sparse, time, [0, 8, 16, 24]);

const at = (p: Pattern, bpm: number) => qualityScore(p, kit, STEPS, bpm).total;

console.log("kit:", kit.join(", "));
console.log("BUSY   @ 80 / 110 / 175 BPM:", at(busy, 80), at(busy, 110), at(busy, 175));
console.log("SPARSE @ 80 / 110 / 175 BPM:", at(sparse, 80), at(sparse, 110), at(sparse, 175));
console.log("empty @110:", at(empty(), 110), "(should be 0)");
console.log("busy prefers slow? ", at(busy, 80) > at(busy, 175));
console.log("sparse prefers fast?", at(sparse, 175) > at(sparse, 80));
