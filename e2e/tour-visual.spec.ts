import { test, expect } from "@playwright/test";
import { paletteBass } from "./helpers";

// Visual QA loop for the guided how-to tour. Captures each step of the scripted
// practice run (level 1 basics → level 2 isolation) so styling tweaks can be
// eyeballed in e2e/screenshots/tour-*.
const shot = (name: string) =>
  `e2e/screenshots/tour-${test.info().project.name}-${name}`;

function isPhone(testInfo: import("@playwright/test").TestInfo) {
  return testInfo.project.name === "phone";
}

async function openGuidedTour(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /how to play/i }).click();
  await expect(page.getByRole("dialog", { name: /how to play/i })).toBeVisible();
  // Let spotlight + callout layout settle after open.
  await page.waitForTimeout(350);
}

test("how-to tour — guided steps captured for visual review", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  // L1 step 1 — Welcome
  await expect(tour.getByRole("heading", { name: /welcome/i })).toBeVisible();
  await page.screenshot({ path: shot("l1-01-welcome.png") });
  await tour.getByRole("button", { name: /continue/i }).click();
  await page.waitForTimeout(350);

  // L1 step 2 — Hear the beat (idle → playing → Next)
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await page.screenshot({ path: shot("l1-02-hear-beat-idle.png") });
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("l1-02-hear-beat-playing.png") });
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // L1 step 3 — Hear the sound (row label)
  await expect(tour.getByRole("heading", { name: /hear the sound/i })).toBeVisible();
  await page.screenshot({ path: shot("l1-03-grid-label.png") });
  await page.locator('[data-tour="grid-label"]').first().click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // L1 step 4 — tap to place (no scroll-view step on level 1).
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();
  await page.screenshot({ path: shot("l1-04-grid.png") });
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // L1 step 5 — We start you slow (the unlock explainer)
  await expect(tour.getByRole("heading", { name: /start you slow/i })).toBeVisible();
  await page.screenshot({ path: shot("l1-05-slow.png") });
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // L1 step 6 — Hear yours (locked → idle → playing)
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
  await page.screenshot({ path: shot("l1-06-hear-yours-locked.png") });
  const cells = page.locator('[data-tour="grid"] button.cell');
  await cells.nth(0).click();
  await cells.nth(1).click();
  await page.screenshot({ path: shot("l1-06-hear-yours-idle.png") });
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("l1-06-hear-yours-playing.png") });
  await page.getByRole("button", { name: /stop/i }).first().click();
  await page.waitForTimeout(350);
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // L1 step 7 — Match it: locked (missing shapes) → then completed.
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await page.screenshot({ path: shot("l1-07-match-locked.png") });
  await cells.nth(2).click();
  await cells.nth(3).click();
  await page.screenshot({ path: shot("l1-07-match-done.png") });

  // Bridge: Check it → result → Next ▸ → level 2.
  await page.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("button", { name: /^next ▸$/i }).click();
  await page.waitForTimeout(350);

  // L2 step 1 — Two sounds now
  await expect(tour.getByRole("heading", { name: /two sounds now/i })).toBeVisible();
  await page.screenshot({ path: shot("l2-01-intro.png") });
  await tour.getByRole("button", { name: /continue/i }).click();
  await page.waitForTimeout(350);

  // L2 step 2 — See the whole grid (phone only): tap wrap, then grid spotlight.
  if (isPhone(testInfo)) {
    await expect(tour.getByRole("heading", { name: /see the whole grid/i })).toBeVisible();
    await page.screenshot({ path: shot("l2-02-scroll-view.png") });
    await page.locator('[data-tour="grid-layout-toggle"]').click();
    await page.waitForTimeout(350);
    await page.screenshot({ path: shot("l2-02-stacked-view.png") });
    await tour.getByRole("button", { name: /^next$/i }).click();
    await page.waitForTimeout(350);
  }

  // L2 step 2/3 — Loop it (screenshot while off, then player turns it on).
  await expect(tour.getByRole("heading", { name: /loop it/i })).toBeVisible();
  await page.screenshot({ path: shot("l2-02-loop.png") });
  await page.locator('[data-tour="loop"]').click();
  await page.waitForTimeout(350);
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // L2 step 3 — Looping the beat (loop-marker column spotlight).
  await expect(tour.getByRole("heading", { name: /looping the beat/i })).toBeVisible();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("l2-03-loop-marker.png") });
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // L2 step 4 — Your turn (intro ends; free build begins after Got it).
  await expect(tour.getByRole("heading", { name: /your turn/i })).toBeVisible();
  await page.screenshot({ path: shot("l2-04-your-turn.png") });
  await tour.getByRole("button", { name: /got it/i }).click();
  await page.waitForTimeout(350);

  // Free build → imperfect submit → post-submit isolation lesson.
  await cells.nth(0).click();
  await page.getByRole("button", { name: /check it/i }).click();
  await page.waitForTimeout(350);
  await expect(tour.getByRole("heading", { name: /catch what you missed/i })).toBeVisible();
  await page.screenshot({ path: shot("l2-04-isolate-preamble.png") });
  await tour.getByRole("button", { name: /continue|next/i }).click();
  await page.waitForTimeout(350);

  // Isolation interactive step (overlap column lit → armed → playing).
  await expect(tour.getByRole("heading", { name: /isolate a layer/i })).toBeVisible();
  await page.screenshot({ path: shot("l2-04-isolate-idle.png") });
  await paletteBass(page).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("l2-04-isolate-armed.png") });
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("l2-04-isolate-playing.png") });
});
