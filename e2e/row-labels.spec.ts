import { test, expect } from "@playwright/test";

// Visual QA for grid row-label audition buttons — tight crop for CSS iteration.
const shot = (name: string) =>
  `e2e/screenshots/${test.info().project.name}-row-labels-${name}`;

async function openDailyBuilding(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /daily puzzle/i }).click();
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
}

test("row label buttons — desktop crop", async ({ page }) => {
  await openDailyBuilding(page);
  const grid = page.locator('[data-tour="grid"] .grid-wrap');
  await expect(grid).toBeVisible();
  await grid.screenshot({ path: shot("grid-wrap.png") });

  const firstLabel = page.locator(".grid__label--btn").first();
  await expect(firstLabel).toBeVisible();
  await firstLabel.screenshot({ path: shot("single.png") });
  await firstLabel.hover();
  await firstLabel.screenshot({ path: shot("single-hover.png") });

  const labels = page.locator(".grid__label--btn");
  const count = await labels.count();
  await labels.nth(count - 1).screenshot({ path: shot("last.png") });
});

test("row label buttons — phone crop", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "phone-only crop");
  await openDailyBuilding(page);
  const grid = page.locator('[data-tour="grid"] .grid-wrap');
  await grid.screenshot({ path: shot("grid-wrap.png") });
});
