import { test, expect } from "@playwright/test";
import { startPracticeBuilding } from "./helpers";

// Result modal: row labels must match step-cell size (not the old fixed 22px strip).
const shot = (name: string) =>
  `e2e/screenshots/${test.info().project.name}-result-labels-${name}`;

async function openResultModal(page: import("@playwright/test").Page) {
  // This test covers the fit-to-card (stacked) result layout, where labels are
  // transparent, cell-sized squares. The scroll layout deliberately uses opaque
  // sticky labels instead (see .grid-wrap--scroll .grid__label), so pin stacked.
  await page.addInitScript(() => {
    localStorage.setItem("groovle-phone-grid-layout", "stacked");
  });
  await startPracticeBuilding(page);

  // The pin above is only honoured from level 4 up. Practice L1–L3 force the
  // one-row scroll grid on phone regardless of the stored preference
  // (`forceEarlyScroll` in Puzzle.tsx), which would put the result card in
  // scroll layout and give the labels their opaque tan fill. Level 6 is the
  // first 16-step grid and the one this sizing actually matters on.
  await page.getByRole("button", { name: /^level 6$/i }).click();
  await expect(page.locator('[data-tour="grid"]')).toBeVisible();

  await page.getByRole("button", { name: /step/i }).first().click();
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
}

test("result row labels match step cell size", async ({ page }) => {
  await openResultModal(page);

  const feedback = page
    .getByRole("dialog", { name: /results/i })
    .locator(".result__feedback-wrap")
    .first();
  const label = feedback.locator(".grid__label").first();
  const cell = feedback.locator(".cell:not(.cell--spacer)").first();

  await expect(label).toBeVisible();
  await expect(cell).toBeVisible();

  const labelBox = await label.boundingBox();
  const cellBox = await cell.boundingBox();
  expect(labelBox).not.toBeNull();
  expect(cellBox).not.toBeNull();

  // Same square footprint as a step cell (±2px for sub-pixel rounding). The two
  // are sized by different mechanisms and can never agree exactly: cells are
  // `1fr` grid tracks (fractional width), while the label is pinned to the
  // clamp()-derived --cell-size. The point of the check is "cell-sized square,
  // not the old fixed 22px strip", which a 2px window still enforces.
  expect(Math.abs(labelBox!.width - cellBox!.width)).toBeLessThanOrEqual(2);
  expect(Math.abs(labelBox!.height - cellBox!.height)).toBeLessThanOrEqual(2);

  // No white card fill — transparent so the tan wrap shows through.
  const labelBg = await label.evaluate((el) =>
    getComputedStyle(el).backgroundColor,
  );
  expect(labelBg).toBe("rgba(0, 0, 0, 0)");

  await feedback.screenshot({ path: shot("grid-wrap.png") });
  await label.screenshot({ path: shot("single.png") });
});
