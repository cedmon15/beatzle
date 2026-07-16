import type { Page, Locator } from "@playwright/test";
import { expect } from "@playwright/test";

// Shared helpers for the functional benchmark suite (bench-*.spec.ts). These
// specs are the regression gate: unlike the visual-QA screenshot specs they
// assert behavior, and every test runs on all three projects (desktop / tablet
// / phone) so responsive breakpoints are exercised, not just eyeballed.

/** Whether the active project is the phone (Pixel 7) viewport. */
export function isPhone(page: Page): boolean {
  const vp = page.viewportSize();
  return !!vp && vp.width < 500;
}

/** Every interactive step cell in the build grid (label is `<Sound> step <n>`). */
export function stepCells(page: Page): Locator {
  return page.getByRole("button", { name: /step/i });
}

/** Click the first `count` step cells so the grid has placements. */
export async function placeHits(page: Page, count = 1): Promise<void> {
  const cells = stepCells(page);
  for (let i = 0; i < count; i++) {
    await cells.nth(i).click();
  }
}

/** Wait until a puzzle build screen is interactive (transport + grid present). */
export async function expectBuilding(page: Page): Promise<void> {
  await expect(
    page.getByRole("button", { name: /play the beat/i })
  ).toBeVisible();
  await expect(page.locator('[data-tour="grid"]')).toBeVisible();
}

/** Open the daily puzzle straight to its (intro-less) build grid. */
export async function gotoDaily(page: Page): Promise<void> {
  await page.goto("/#/daily");
  await expectBuilding(page);
}

/** Open practice level 1 and advance past its intro into building. */
export async function gotoPracticeBuilding(page: Page): Promise<void> {
  await page.goto("/#/practice");
  const start = page.getByRole("button", { name: /^start/i });
  await start.click();
  await expectBuilding(page);
}
