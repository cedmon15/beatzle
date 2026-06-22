import { test, expect } from "@playwright/test";

// Visual QA loop for the interactive how-to tour. Captures each step on daily
// puzzle so styling tweaks can be eyeballed in e2e/screenshots/tour-*.
const shot = (name: string) =>
  `e2e/screenshots/tour-${test.info().project.name}-${name}`;

async function openDailyTour(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /daily puzzle/i }).click();
  await page.getByRole("button", { name: /how to play/i }).click();
  await expect(page.getByRole("dialog", { name: /how to play/i })).toBeVisible();
  // Let spotlight + callout layout settle after open.
  await page.waitForTimeout(350);
}

test("how-to tour — all steps captured for visual review", async ({ page }) => {
  test.setTimeout(60_000);
  await openDailyTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  // Step 1 — Your goal
  await expect(tour.getByRole("heading", { name: /your goal/i })).toBeVisible();
  await page.screenshot({ path: shot("01-goal.png") });

  await tour.getByRole("button", { name: /continue/i }).click();
  await page.waitForTimeout(350);

  // Step 2 — Play the beat (idle)
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await page.screenshot({ path: shot("02-play-beat-idle.png") });

  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("02-play-beat-playing.png") });

  await page.getByRole("button", { name: /stop/i }).first().click();
  await page.waitForTimeout(350);

  // Step 3 — row labels on the grid.
  await expect(tour.getByRole("heading", { name: /hear each sound/i })).toBeVisible();
  await page.screenshot({ path: shot("03-grid-labels.png") });

  await page.locator('[data-tour="grid-label"]').first().click();
  await page.locator('[data-tour="grid-label"]').nth(1).click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // Step 4 — Step grid
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();
  await page.screenshot({ path: shot("04-grid.png") });

  await page.getByRole("button", { name: /step/i }).first().click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // Step 5 — Play yours (gated: need 3 shapes; step 4 placed one, add two more)
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
  await page.screenshot({ path: shot("05-play-yours-locked.png") });

  await page.locator('[data-tour="grid"] .cell').nth(1).click();
  await page.locator('[data-tour="grid"] .cell').nth(2).click();
  await page.screenshot({ path: shot("05-play-yours-idle.png") });

  await page.getByRole("button", { name: /play yours/i }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("05-play-yours-playing.png") });

  await page.getByRole("button", { name: /stop/i }).first().click();
  await page.waitForTimeout(350);

  // Step 6 — Check it
  await expect(tour.getByRole("heading", { name: /score it/i })).toBeVisible();
  await page.screenshot({ path: shot("06-check.png") });

  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // Step 7 — Focus a layer: arm on kit, then play.
  await expect(tour.getByRole("heading", { name: /focus a layer/i })).toBeVisible();
  await page.screenshot({ path: shot("07-focus-layer-idle.png") });

  await page.locator('[data-tour="palette"] .chip').first().click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("07-focus-layer-armed.png") });

  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("07-focus-layer-playing.png") });
});
