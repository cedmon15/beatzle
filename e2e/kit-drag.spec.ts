import { test, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { gotoDaily } from "./bench-helpers";

// Benchmark: the "the kit picks my shape" correction.
//
// New players read the kit panel as a palette of brushes. Shapes are bound to
// their grid row, so acting on that belief used to do nothing and teach nothing.
// Palette now watches for the two ways it shows up — dragging a chip onto the
// grid, and using the kit as a brush (chip → place → different chip → place) —
// and answers both by flashing the sound's row (.grid__row--kit-nudge) plus one
// line of copy naming what the row and the kit each do. It answers every time —
// there is no showing budget and nothing is persisted.
//
// The flash class is applied unconditionally and only its animation is gated on
// prefers-reduced-motion, so it stays assertable under the reduced-motion emulation
// every bench spec runs with.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

const chips = (page: Page) => page.locator(".palette .chip[data-sound]");
const nudge = (page: Page) => page.locator(".palette-nudge");
const flashedRows = (page: Page) => page.locator(".grid__row--kit-nudge");
const gridRows = (page: Page) => page.locator('[data-tour="grid"] .grid__row');

/**
 * Every lane must light, each carrying its own sound's colour — that pairing is
 * the whole lesson, so assert the tint is per-row and not one shared highlight.
 */
async function expectEveryRowWashedInItsOwnColour(page: Page) {
  await expect(flashedRows(page)).toHaveCount(await gridRows(page).count());
  const colours = await flashedRows(page).evaluateAll((rows) =>
    rows.map((r) => (r as HTMLElement).style.getPropertyValue("--kit-nudge-color"))
  );
  expect(colours.length).toBeGreaterThan(1);
  expect(colours.every((c) => /^var\(--/.test(c))).toBe(true);
  // Distinct per lane (the stacked layout splits a sound into two rows, so
  // compare against the number of distinct sounds rather than the row count).
  const sounds = await gridRows(page).evaluateAll((rows) =>
    rows.map((r) => r.querySelector(".cell[data-sound]")?.getAttribute("data-sound"))
  );
  expect(new Set(colours).size).toBe(new Set(sounds).size);
}

/** Press on a chip, travel past DRAG_SLOP, release over `target`. */
async function dragChip(page: Page, chip: Locator, target: Locator) {
  await chip.scrollIntoViewIfNeeded();
  const from = await chip.boundingBox();
  const to = await target.boundingBox();
  expect(from, "chip has a box").toBeTruthy();
  expect(to, "drop target has a box").toBeTruthy();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, {
    steps: 12,
  });
  await page.mouse.up();
}

/** Place a note in the first row, at `step`. */
function cellAt(page: Page, sound: string, step: number): Locator {
  return page
    .locator(`[data-tour="grid"] button.cell[data-sound="${sound}"][data-step="${step}"]`)
    .first();
}

test("the kit panel head names its job", async ({ page }) => {
  await gotoDaily(page);
  await expect(
    page.locator('[data-tour="palette"]').getByText(/hear your kit/i)
  ).toBeVisible();
});

test("dragging a chip onto the grid washes every lane and corrects the model", async ({
  page,
}) => {
  await gotoDaily(page);
  const chip = chips(page).first();

  await dragChip(page, chip, page.locator('[data-tour="grid-body"]'));

  await expectEveryRowWashedInItsOwnColour(page);
  await expect(nudge(page)).toBeVisible();
  await expect(nudge(page)).toContainText(/row determines what shape you place/i);
  await expect(nudge(page)).toContainText(/isolating one sound/i);

  // The drag placed nothing and — on the daily, where a chip tap costs a peek —
  // did not spend one either.
  await expect(page.locator("button.cell[aria-pressed='true']")).toHaveCount(0);
  await expect(chip).not.toHaveClass(/chip--isolated/);
});

test("using the kit as a brush is caught: chip, place, other chip, place", async ({
  page,
}) => {
  await gotoDaily(page);
  const first = chips(page).nth(0);
  const second = chips(page).nth(1);
  const firstId = await first.getAttribute("data-sound");

  // "Select a shape, stamp it down" — twice, with a different chip each time.
  await first.click();
  await cellAt(page, firstId!, 0).click();
  await expect(nudge(page)).toHaveCount(0); // one cycle proves nothing yet
  await first.click(); // deselect, as a player hunting for a brush would
  await second.click();
  await cellAt(page, firstId!, 4).click();

  await expect(nudge(page)).toBeVisible();
  await expect(nudge(page)).toContainText(/row determines what shape you place/i);
  await expectEveryRowWashedInItsOwnColour(page);
});

test("placing several notes under one selected chip is not flagged", async ({
  page,
}) => {
  await gotoDaily(page);
  const chip = chips(page).first();
  const id = await chip.getAttribute("data-sound");
  await chip.click();
  await cellAt(page, id!, 0).click();
  await cellAt(page, id!, 4).click();
  await cellAt(page, id!, 8).click();

  await expect(nudge(page)).toHaveCount(0);
  await expect(flashedRows(page)).toHaveCount(0);
});

test("caught even when each note lands in the held chip's own row", async ({
  page,
}) => {
  await gotoDaily(page);
  const first = chips(page).nth(0);
  const second = chips(page).nth(1);
  const firstId = await first.getAttribute("data-sound");
  const secondId = await second.getAttribute("data-sound");

  // Thud → place a thud → Tick → place a tick. Every note matches the chip in
  // hand, so the player gets the result they expected and the wrong model goes
  // unchallenged. Reaching for a chip before each note is the tell, not where the
  // note landed — an early version gated on a row mismatch and stayed silent here.
  await first.click();
  await cellAt(page, firstId!, 0).click();
  await second.click();
  await cellAt(page, secondId!, 4).click();

  await expect(nudge(page)).toBeVisible();
  await expectEveryRowWashedInItsOwnColour(page);
});

test("a plain chip tap still focuses the layer and shows no correction", async ({
  page,
}) => {
  await gotoDaily(page);
  const chip = chips(page).first();
  await chip.click();

  await expect(chip).toHaveClass(/chip--isolated/);
  await expect(nudge(page)).toHaveCount(0);
  await expect(flashedRows(page)).toHaveCount(0);
});

test("a drag that ends off the grid says nothing", async ({ page }) => {
  await gotoDaily(page);
  const chip = chips(page).first();
  // Release over the kit panel's own head — travel, but not onto the grid.
  await dragChip(page, chip, page.locator('[data-tour="palette"] .panel__head'));

  await expect(nudge(page)).toHaveCount(0);
  await expect(flashedRows(page)).toHaveCount(0);
});

test("the correction answers every attempt — there is no per-device budget", async ({
  page,
}) => {
  await gotoDaily(page);
  const chip = chips(page).first();
  const grid = page.locator('[data-tour="grid-body"]');

  // Four separate attempts, each dismissed in between (tapping a chip clears the
  // notice) so every assertion sees a fresh showing rather than a lingering one.
  for (let attempt = 0; attempt < 4; attempt++) {
    await dragChip(page, chip, grid);
    await expect(nudge(page), `attempt ${attempt + 1}`).toBeVisible();
    await chip.click();
    await expect(nudge(page)).toHaveCount(0);
  }
});

test("a reload does not buy the player out of the correction", async ({ page }) => {
  await gotoDaily(page);
  await dragChip(page, chips(page).first(), page.locator('[data-tour="grid-body"]'));
  await expect(nudge(page)).toBeVisible();

  await page.reload();
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
  await dragChip(page, chips(page).first(), page.locator('[data-tour="grid-body"]'));
  await expect(nudge(page)).toBeVisible();
});
