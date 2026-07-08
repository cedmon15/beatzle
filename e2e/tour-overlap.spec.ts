import { test, expect, type Page, type Locator } from "@playwright/test";
import { paletteBass } from "./helpers";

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

test("callout never blocks the control the step points at", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const phone = testInfo.project.name === "phone";
  await page.goto("/");
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour).toBeVisible();

  // L1 step 1 — centered intro, nothing highlighted.
  await page.screenshot({ path: "e2e/screenshots/overlap-l1-welcome.png" });
  await tour.getByRole("button", { name: /continue/i }).click();

  // L1 step 2 — Play the beat, then Next. Both must stay fully visible, and an
  // arrow must point at the button the player presses to proceed.
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await expect(page.locator(".tour-arrow")).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();
  await checkClear(page, tour, page.getByRole("button", { name: /play the beat/i }), "l1-2-hear-beat");
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect(tour.getByText(/wait for it to finish|press stop/i)).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeEnabled();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // L1 step 3 — row label on the grid.
  await expect(tour.getByRole("heading", { name: /hear the sound/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();
  await checkClear(page, tour, page.locator('[data-tour="grid-label"]').first(), "l1-3-grid-label", 35);
  await page.locator('[data-tour="grid-label"]').first().click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // L1 step 4 — tap to place on all viewports.
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();
  await checkClear(page, tour, page.locator('[data-tour="grid-body"]'), "l1-4-grid-body", 40);
  await tour.getByRole("button", { name: /^next$/i }).click();

  // L1 step 5 — slow-unlock explainer (informational; advance via Next).
  await expect(tour.getByRole("heading", { name: /start you slow/i })).toBeVisible();
  await page.screenshot({ path: "e2e/screenshots/overlap-l1-5-slow.png" });
  await tour.getByRole("button", { name: /^next$/i }).click();

  // L1 step 6 — gated: place 2 shapes (grid highlighted), then Play yours unlocks.
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
  const cells = page.locator('[data-tour="grid"] button.cell');
  await cells.nth(0).click();
  await cells.nth(1).click();
  await expect(page.locator(".tour-arrow")).toBeVisible();
  await checkClear(page, tour, page.getByRole("button", { name: /play yours/i }), "l1-6-play-yours");
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // L1 step 7 — Match it.
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  // Locked gate: play buttons must stay clear so the player can A/B compare.
  if (phone) {
    await checkClear(
      page,
      tour,
      page.getByRole("button", { name: /play the beat/i }),
      "l1-7-match-locked-play-target",
    );
    await checkClear(
      page,
      tour,
      page.getByRole("button", { name: /play yours/i }),
      "l1-7-match-locked-play-yours",
    );
  }
  // Fill gaps so submit unlocks — the callout clears the (now spotlit) Check button.
  await cells.nth(2).click();
  await cells.nth(3).click();
  await checkClear(page, tour, page.getByRole("button", { name: /check it/i }), "l1-7-match");

  // Bridge to level 2.
  await page.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("button", { name: /^next ▸$/i }).click();

  // L2 step 1 — intro.
  await expect(tour.getByRole("heading", { name: /two sounds now/i })).toBeVisible();
  await tour.getByRole("button", { name: /continue/i }).click();

  // L2 step 2 — scroll view on phone (wrap button, then grid).
  if (phone) {
    await expect(tour.getByRole("heading", { name: /see the whole grid/i })).toBeVisible();
    await checkClear(
      page,
      tour,
      page.locator('[data-tour="grid-layout-toggle"]'),
      "l2-2-scroll-view",
      40,
    );
    await page.locator('[data-tour="grid-layout-toggle"]').click();
    await checkClear(page, tour, page.locator('[data-tour="grid"]'), "l2-2-stacked-view", 40);
    await tour.getByRole("button", { name: /^next$/i }).click();
  }

  // L2 step 2/3 — Loop it (off until the player taps it).
  await expect(tour.getByRole("heading", { name: /loop it/i })).toBeVisible();
  await checkClear(page, tour, page.locator('[data-tour="loop"]'), "l2-2-loop", 35);
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();
  await page.locator('[data-tour="loop"]').click();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeEnabled();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // L2 step 3 — Looping the beat (loop-marker column spotlight).
  await expect(tour.getByRole("heading", { name: /looping the beat/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeEnabled();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // L2 step 4 — Your turn (intro ends).
  await expect(tour.getByRole("heading", { name: /your turn/i })).toBeVisible();
  await page.screenshot({ path: "e2e/screenshots/overlap-l2-3-your-turn.png" });
  await tour.getByRole("button", { name: /got it/i }).click();

  // Free build → submit → post-submit isolation: kit then Play the beat must stay clear.
  await cells.nth(0).click();
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(tour.getByRole("heading", { name: /catch what you missed/i })).toBeVisible();
  await tour.getByRole("button", { name: /continue|next/i }).click();
  await expect(tour.getByRole("heading", { name: /isolate a layer/i })).toBeVisible();
  await expect(page.locator(".tour-arrow")).toBeVisible();
  const boom = paletteBass(page);
  await checkClear(page, tour, boom, "l2-4-isolate-arm", 40);
  await boom.click();
  await expect(tour.getByText(/layer focused/i)).toBeVisible();
  await checkClear(page, tour, page.getByRole("button", { name: /play the beat/i }), "l2-4-isolate-play");
  await page.getByRole("button", { name: /play the beat/i }).click();

  expect(failures, `popup blocks the control:\n${failures.join("\n")}`).toEqual([]);
});
