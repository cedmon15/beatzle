import { test, expect } from "@playwright/test";
import { placeExactFirstDailyRow } from "./bench-helpers";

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

test("daily row feedback — desktop and phone", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "tablet", "desktop and phone visual review");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openDailyBuilding(page);
  await placeExactFirstDailyRow(page);
  await page.getByRole("button", { name: /check it/i }).click();

  await expect(
    page.locator('[data-tour="grid"] [data-row-result="correct"]').first(),
  ).toBeVisible();
  await expect(
    page.locator('[data-tour="grid"] [data-row-result="incorrect"]').first(),
  ).toBeVisible();
  await expect(page.locator(".attempt-tip__legend")).toBeVisible();

  // Keep hover paint out of the visual baseline so only row status colors appear.
  await page.mouse.move(5, 5);
  await page.screenshot({ path: shot("daily-feedback.png"), fullPage: true });

  // The third official submit moves the same row summary into "Your beat".
  const check = page.getByRole("button", { name: /check it/i });
  await check.click();
  await check.click();
  const result = page.getByRole("dialog", { name: /results/i });
  await expect(result).toBeVisible();
  const yourBeat = result.locator(".result__feedback-wrap").first();
  await expect(yourBeat.locator('[data-row-result="correct"]').first()).toBeVisible();
  await expect(yourBeat.locator('[data-row-result="incorrect"]').first()).toBeVisible();
  await page.screenshot({ path: shot("daily-result-feedback.png") });
});
