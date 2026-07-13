import { test, expect } from "@playwright/test";
import { paletteBass } from "./helpers";

// Visual QA loop for the guided how-to tour. Captures each step of the scripted
// practice run (L1 bare bones → L2 two sounds → L3 isolation → L4 faster/layout)
// so styling tweaks can be eyeballed in e2e/screenshots/tour-*.
const shot = (name: string) =>
  `e2e/screenshots/tour-${test.info().project.name}-${name}`;

function isPhone(testInfo: import("@playwright/test").TestInfo) {
  return testInfo.project.name === "phone";
}

async function openGuidedTour(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /how to play/i }).click();
  await expect(page.getByRole("dialog", { name: /how to play/i })).toBeVisible();
  await page.waitForTimeout(350);
}

const realCells = (page: import("@playwright/test").Page) =>
  page.locator('[data-tour="grid"] button.cell');

async function tapCell(page: import("@playwright/test").Page, sound: string, step: number) {
  const cell = page.locator(`button.cell[data-sound="${sound}"][data-step="${step}"]`);
  await cell.evaluate((el) => {
    el.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "touch",
        clientX: 0,
        clientY: 0,
        button: 0,
      })
    );
    el.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "touch",
        clientX: 0,
        clientY: 0,
        button: 0,
      })
    );
  });
}

async function fillLevel1Target(page: import("@playwright/test").Page) {
  const cells = realCells(page);
  for (let i = 0; i < await cells.count(); i++) {
    const cell = cells.nth(i);
    if (await cell.evaluate((el) => el.classList.contains("cell--on"))) {
      const sound = await cell.getAttribute("data-sound");
      const step = Number(await cell.getAttribute("data-step"));
      if (sound) await tapCell(page, sound, step);
    }
  }
  // L1 target: three Booms on steps 0, 2, and 3 (last cell).
  await tapCell(page, "bass", 0);
  await tapCell(page, "bass", 2);
  await tapCell(page, "bass", 3);
}

async function fillLevel2Target(page: import("@playwright/test").Page) {
  await tapCell(page, "bass", 0);
  await tapCell(page, "bass", 2);
  await tapCell(page, "snare", 1);
  await tapCell(page, "snare", 3);
}

test("how-to tour — guided steps captured for visual review", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  // L1 step 1 — Welcome
  await expect(tour.getByRole("heading", { name: /welcome/i })).toBeVisible();
  // Phone guided L1–L3: one scrollable row (layout toggle arrives on L4).
  if (isPhone(testInfo)) {
    await expect(page.locator('[data-tour="grid-body"]')).toHaveClass(/grid-wrap--scroll/);
  }
  await page.screenshot({ path: shot("l1-01-welcome.png") });
  await tour.getByRole("button", { name: /continue/i }).click();
  await page.waitForTimeout(350);

  // L1 Hear the beat
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await page.screenshot({ path: shot("l1-02-hear-beat-idle.png") });
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("l1-02-hear-beat-playing.png") });
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // L1 Place & remove
  await expect(tour.getByRole("heading", { name: /place & remove/i })).toBeVisible();
  await page.screenshot({ path: shot("l1-03-place.png") });
  await realCells(page).nth(0).click();
  await realCells(page).nth(1).click();
  await realCells(page).nth(2).click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // L1 Hear yours
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
  await page.screenshot({ path: shot("l1-04-hear-yours.png") });
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("l1-04-hear-yours-playing.png") });
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);

  // L1 Match it (locked tip → completed)
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await page.screenshot({ path: shot("l1-05-match-locked.png") });
  await tour.getByRole("button", { name: /check it/i }).click({ force: true });
  await expect(page.locator(".howto__gate-tip")).toBeVisible();
  await page.screenshot({ path: shot("l1-05-match-gate-tip.png") });
  await fillLevel1Target(page);
  await page.screenshot({ path: shot("l1-05-match-done.png") });
  await tour.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("button", { name: /^next ▸$/i }).click();
  await page.waitForTimeout(350);

  // L2 — Two sounds → Match it
  await expect(tour.getByRole("heading", { name: /two sounds now/i })).toBeVisible();
  await page.screenshot({ path: shot("l2-01-intro.png") });
  await tour.getByRole("button", { name: /continue/i }).click();
  await page.waitForTimeout(350);
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await page.screenshot({ path: shot("l2-02-match.png") });
  await fillLevel2Target(page);
  await tour.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("button", { name: /^next ▸$/i }).click();
  await page.waitForTimeout(350);

  // L3 — hear overlap → isolate → clear focus
  await expect(tour.getByRole("heading", { name: /two on one step/i })).toBeVisible();
  await page.screenshot({ path: shot("l3-01-overlap.png") });
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.waitForTimeout(350);
  await tour.getByRole("button", { name: /^(continue|next)$/i }).click();
  await page.waitForTimeout(350);
  await expect(tour.getByRole("heading", { name: /isolate a layer/i })).toBeVisible();
  await page.screenshot({ path: shot("l3-02-isolate-idle.png") });
  await paletteBass(page).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("l3-02-isolate-armed.png") });
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("l3-02-isolate-playing.png") });
  await tour.getByRole("button", { name: /^next$/i }).click();
  await page.waitForTimeout(350);
  await expect(tour.getByRole("heading", { name: /clear the focus/i })).toBeVisible();
  await page.screenshot({ path: shot("l3-03-clear-focus.png") });
  await paletteBass(page).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: shot("l3-03-clear-done.png") });
  // Close and jump to L4 for the layout lesson screenshot (skip perfect match).
  await page.getByRole("button", { name: /close how to play/i }).click();
  await page.locator('[data-level="4"]').click();
  await page.getByRole("button", { name: /how to play/i }).click();
  await page.waitForTimeout(350);

  // L4 — getting faster (+ phone layout). No Match it — free after Got it.
  await expect(tour.getByRole("heading", { name: /picking up speed/i })).toBeVisible();
  await page.screenshot({ path: shot("l4-01-faster.png") });
  if (isPhone(testInfo)) {
    await tour.getByRole("button", { name: /continue/i }).click();
    await page.waitForTimeout(350);
    await expect(tour.getByRole("heading", { name: /see the whole grid/i })).toBeVisible();
    await page.screenshot({ path: shot("l4-02-scroll-view.png") });
    await page.locator('[data-tour="grid-layout-toggle"]').click({ force: true });
    await page.waitForTimeout(350);
    await page.screenshot({ path: shot("l4-02-stacked-view.png") });
    await tour.getByRole("button", { name: /got it/i }).click();
  } else {
    // Desktop L4 is intro-only — footer is Got it (not Continue).
    await tour.getByRole("button", { name: /got it/i }).click();
  }
  await expect(tour).toBeHidden();
});
