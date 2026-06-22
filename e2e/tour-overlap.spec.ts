import { test, expect, type Page, type Locator } from "@playwright/test";

// Verifies the how-to callout never covers the control the player is meant to use
// at each step — most at risk on the small phone viewport. We measure the callout
// box against the specific target control and assert the covered fraction stays
// under an allowed limit (0 for buttons/panels; the step grid is taller than the
// screen, so a small top sliver may be covered but the bulk must stay visible).

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function overlapArea(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return ix * iy;
}

const failures: string[] = [];

/** Assert the callout covers at most `maxPct`% of `target`; always screenshots. */
async function checkClear(
  page: Page,
  tour: Locator,
  target: Locator,
  label: string,
  maxPct = 0
) {
  await page.screenshot({ path: `e2e/screenshots/overlap-${label}.png` });
  const callout = await tour.boundingBox();
  const t = await target.boundingBox();
  if (!callout || !t) {
    failures.push(`${label}: missing box (callout=${!!callout}, target=${!!t})`);
    return;
  }
  const pct = Math.round((overlapArea(callout, t) / (t.width * t.height)) * 100);
  if (pct > maxPct) {
    failures.push(`${label}: callout covers ${pct}% of target (max ${maxPct}%)`);
  }
}

test("callout never blocks the control the step points at", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/");
  await page.getByRole("button", { name: /daily puzzle/i }).click();
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour).toBeVisible();

  // Step 1 — centered intro, nothing highlighted.
  await page.screenshot({ path: "e2e/screenshots/overlap-1-goal.png" });
  await tour.getByRole("button", { name: /continue/i }).click();

  // Step 2 — Play the beat, then Stop. Both must stay fully visible, and an arrow
  // must point at the button the player presses to proceed.
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await expect(page.locator(".tour-arrow")).toBeVisible();
  await checkClear(page, tour, page.getByRole("button", { name: /play the beat/i }), "2-hear-beat");
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect(tour.getByText(/press stop/i)).toBeVisible();
  await checkClear(page, tour, page.getByRole("button", { name: /stop/i }).first(), "2-stop");
  await page.getByRole("button", { name: /stop/i }).first().click();

  // Step 3 — row labels on the grid.
  await expect(tour.getByRole("heading", { name: /hear each sound/i })).toBeVisible();
  await checkClear(page, tour, page.locator('[data-tour="grid-label"]').first(), "3-grid-label", 35);
  await page.locator('[data-tour="grid-label"]').first().click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Step 4 — Step grid. It is taller than the phone screen, so allow a small
  // covered sliver but require the majority to remain visible.
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();
  await checkClear(page, tour, page.locator('[data-tour="grid-body"]'), "4-grid-body", 35);
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Step 5 — gated: the player places 3 shapes (grid highlighted), then Play yours
  // unlocks. The arrow must appear even when the callout docks far from the button.
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
  const cells = page.locator('[data-tour="grid"] .cell');
  await cells.nth(0).click();
  await cells.nth(1).click();
  await cells.nth(2).click();
  await expect(page.locator(".tour-arrow")).toBeVisible();
  await checkClear(page, tour, page.getByRole("button", { name: /play yours/i }), "5-play-yours");
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();

  // Step 6 — Check it.
  await expect(tour.getByRole("heading", { name: /score it/i })).toBeVisible();
  await checkClear(page, tour, page.getByRole("button", { name: /check it/i }), "6-score");
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Step 7 — Focus a layer: arm on kit, then play the beat.
  await expect(tour.getByRole("heading", { name: /focus a layer/i })).toBeVisible();
  await expect(page.locator(".tour-arrow")).toBeVisible();
  await checkClear(page, tour, page.locator('[data-tour="palette"]'), "7-focus-arm");
  await page.locator('[data-tour="palette"] .chip').first().click();
  await expect(tour.getByText(/layer focused/i)).toBeVisible();
  await checkClear(page, tour, page.getByRole("button", { name: /play the beat/i }), "7-focus-play");
  await page.getByRole("button", { name: /play the beat/i }).click();

  expect(failures, `popup blocks the control:\n${failures.join("\n")}`).toEqual([]);
});
