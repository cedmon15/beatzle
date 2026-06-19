import { test, expect } from "@playwright/test";

// Behavioral validation of the how-to tour, including the layer-isolation step.
// Runs on all viewport projects so callout placement cannot block controls.

async function openDailyTour(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /daily puzzle/i }).click();
  await page.getByRole("button", { name: /how to play/i }).click();
  await expect(page.getByRole("dialog", { name: /how to play/i })).toBeVisible();
}

test("daily tour — full step progression with layer isolation last", async ({ page }) => {
  test.setTimeout(60_000);
  await openDailyTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  // 7 steps on daily (multi-sound kit); focus layer is last.
  await expect(tour.getByText("1 / 7")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /your goal/i })).toBeVisible();
  await tour.getByRole("button", { name: /continue/i }).click();

  // Step 2 — play target, then stop.
  await expect(tour.getByText("2 / 7")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect(tour.getByText(/press stop/i)).toBeVisible();
  await page.getByRole("button", { name: /stop/i }).first().click();

  // Step 3 — hear kit (brush audition, not peek mode).
  await expect(tour.getByText("3 / 7")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear the sounds/i })).toBeVisible();
  await page.locator('[data-tour="palette"] .chip').first().click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Step 4 — grid.
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Step 5 — play yours, then stop.
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();

  // Step 6 — score (Next, not Got it).
  await expect(tour.getByText("6 / 7")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /score it/i })).toBeVisible();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Step 7 — focus a layer: play target, tap chip, Got it closes tour.
  await expect(tour.getByText("7 / 7")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /focus a layer/i })).toBeVisible();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect(tour.getByText(/tap a shape to focus/i)).toBeVisible();
  await page.locator('[data-tour="palette"] .chip').first().click();
  await expect(page.getByRole("button", { name: /stop · hearing/i })).toBeVisible();
  await expect(tour.getByText(/you focused one layer/i)).toBeVisible();
  await tour.getByRole("button", { name: /got it/i }).click();
  await expect(tour).toBeHidden();
});

test("practice level 1 tour — skips focus step (single sound)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /practice/i }).click();
  await page.getByRole("button", { name: /^start/i }).click();
  await page.getByRole("button", { name: /how to play/i }).click();

  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour.getByText("1 / 6")).toBeVisible();
  await tour.getByRole("button", { name: /continue/i }).click();

  // Step 2 — hear the beat.
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();

  // Level 1 skips "Focus a layer"; next is kit audition.
  await expect(tour.getByText("3 / 6")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear the sounds/i })).toBeVisible();
  await expect(tour.getByRole("heading", { name: /focus a layer/i })).toBeHidden();
});

test("focus-to-kit transition — kit audition works after hear the beat", async ({
  page,
}) => {
  // Regression: focus step used to auto-advance into hear-the-sounds while
  // target playback was still active, leaving palette stuck in peek mode.
  await openDailyTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  await tour.getByRole("button", { name: /continue/i }).click();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();

  await expect(tour.getByRole("heading", { name: /hear the sounds/i })).toBeVisible();
  // With playback stopped, palette hint should be brush mode — not peek copy.
  await expect(page.getByText(/tap a shape to hear it/i)).toBeVisible();
  await expect(page.getByText(/focus that layer/i)).toBeHidden();
});
