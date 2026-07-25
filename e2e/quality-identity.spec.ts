import { expect, test } from "@playwright/test";
import type { Pattern, SoundId } from "../src/types";
import { qualityScore } from "../src/game/quality";

// Focused Identity grading checks (pure logic imported into Playwright — no
// browser UI). Ensures experimental perc motifs can earn Identity without a
// kick/snare template, while empty / unrelated halves cannot game the band.

const STEPS = 32;
const BPM = 110;

function emptyRow(): boolean[] {
  return Array.from({ length: STEPS }, () => false);
}

/** Absolute-step hit mask for a full versus grid. */
function hits(...steps: number[]): boolean[] {
  const row = emptyRow();
  for (const s of steps) {
    if (s >= 0 && s < STEPS) row[s] = true;
  }
  return row;
}

/** Clave-ish motif relative to a 16-step bar: 0, 3, 6, 10, 12. */
const MOTIF_A = [0, 3, 6, 10, 12] as const;
const MOTIF_B = MOTIF_A.map((s) => s + 16);

test.describe("auto-grader Identity", () => {
  test("repeating perc motif scores strong Identity without kick/snare", () => {
    const kit: SoundId[] = ["rim", "conga", "hat"];
    // Same idea both bars on rim — experimental, no kick/backbeat lanes.
    const pattern: Pattern = {
      rim: hits(...MOTIF_A, ...MOTIF_B),
      conga: emptyRow(),
      hat: hits(0, 4, 8, 12, 16, 20, 24, 28),
    };

    const { components, max } = qualityScore(pattern, kit, STEPS, BPM);
    expect(max.foundation).toBe(25);
    // Recurrence + clarity should land well above half the Identity band.
    expect(components.foundation).toBeGreaterThanOrEqual(17);
  });

  test("call-and-response across voices still earns Identity", () => {
    const kit: SoundId[] = ["tom", "bongo", "block"];
    const pattern: Pattern = {
      tom: hits(...MOTIF_A),
      bongo: hits(...MOTIF_B),
      block: emptyRow(),
    };

    const { components } = qualityScore(pattern, kit, STEPS, BPM);
    // Transfer alone (no same-lane repeat) should still clear a meaningful band.
    expect(components.foundation).toBeGreaterThanOrEqual(9);
  });

  test("empty grid and unrelated random halves score weak Identity", () => {
    const kit: SoundId[] = ["rim", "conga"];

    const empty = qualityScore({}, kit, STEPS, BPM);
    expect(empty.total).toBe(0);
    expect(empty.components.foundation).toBe(0);

    // Bar A and bar B share almost no relative onset positions.
    const unrelated: Pattern = {
      rim: hits(0, 2, 5, 7, 11),
      conga: hits(17, 19, 22, 25, 30),
    };
    const weak = qualityScore(unrelated, kit, STEPS, BPM);
    expect(weak.components.foundation).toBeLessThan(12);
  });
});

test.describe("auto-grader Vibe", () => {
  test("balanced parts with breathing room and impact moments score well", () => {
    const kit: SoundId[] = ["rim", "conga", "hat"];
    const pattern: Pattern = {
      rim: hits(0, 6, 12, 16, 22, 28),
      conga: hits(3, 10, 19, 26),
      // A few shared steps create impact without stacking the whole pattern.
      hat: hits(0, 4, 8, 12, 16, 20, 24, 28),
    };

    const { components, max } = qualityScore(pattern, kit, STEPS, BPM);
    expect(max.vibe).toBe(15);
    expect(components.vibe).toBeGreaterThanOrEqual(12);
  });

  test("one nonstop stacked texture does not game Vibe", () => {
    const kit: SoundId[] = ["rim", "conga", "hat"];
    const carpet = Array.from({ length: STEPS }, () => true);
    const pattern: Pattern = {
      rim: carpet,
      conga: carpet,
      hat: carpet,
    };

    const { components } = qualityScore(pattern, kit, STEPS, BPM);
    expect(components.vibe).toBeLessThan(10);
  });
});
