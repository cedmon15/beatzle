import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

/**
 * The guided tour's "Match it" step, still locked (grid does not match the
 * target yet).
 *
 * Assert on the callout's `howto--match-gate` class rather than a "Match it"
 * heading: HowToPlayTour deliberately suppresses its `<h2>` while the gate is
 * locked ("coaching body is enough"), so the heading does not exist at the
 * moment a test arrives at the step. The class is set from the same
 * `matchLocked` flag and only ever on this step, so it identifies it exactly.
 */
export async function expectMatchGate(tour: Locator) {
  await expect(tour).toHaveClass(/howto--match-gate/);
}

/** Deep-link to practice — the home screen routes new players via How to play instead. */
export async function gotoPractice(page: Page) {
  await page.goto("/#/practice");
}

/** Practice intro → building (clicks Start when the level intro is showing). */
export async function startPracticeBuilding(page: Page) {
  await gotoPractice(page);
  const start = page.getByRole("button", { name: /^start/i });
  if (await start.isVisible()) await start.click();
}

/** Boom chip in the interactive kit palette (not grid row labels). */
export function paletteBass(page: Page) {
  return page.locator('[data-tour="palette"] [data-sound="bass"]');
}

/** Building-phase grid — reliable on phone where the build prompt shows How to play. */
export function buildingGrid(page: Page) {
  return page.locator('[data-tour="grid"]');
}

export async function expectBuildingGrid(page: Page) {
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
  await expect(buildingGrid(page)).toBeVisible();
}

/** Level 6+ uses sixteen steps (caption on desktop; step buttons on phone). */
export async function expectSixteenStepGrid(page: Page) {
  await expect(
    page
      .getByText(/\b16-step grid\b/i)
      .or(page.getByRole("button", { name: /boom step 16/i }))
      .first()
  ).toBeVisible();
}
