import { test, expect, type Page } from "@playwright/test";

/**
 * Wheel panning on a wide (32-step) step grid. Hardware mice have no easy
 * sideways axis, so a vertical wheel over an overflowing row is translated into
 * a horizontal pan. The interesting part is what happens at the end of the row:
 * the gesture stays latched to the grid until the wheel goes quiet, so a pan
 * that runs out of grid doesn't throw the whole page down mid-flick — but a
 * fresh scroll a moment later still scrolls the page, so the grid is never a
 * trap. Mouse-only, so the touch projects skip.
 */

/** Must exceed `LATCH_MS` in Grid.tsx (1000ms) — while the latch is live the grid
 *  keeps claiming the wheel, so a "fresh" gesture inside it never reaches the
 *  page. Keep a margin: this is the wait *before* the next wheel, not a race. */
const LATCH_RELEASE_MS = 1200;

/** A point over the grid that is actually inside the viewport — the Sound Lab
    row is taller than the window, so its bounding-box centre is off-screen. */
async function pointOverGrid(page: Page) {
  const box = await page.locator(".grid-wrap").first().boundingBox();
  if (!box) throw new Error("no grid wrap");
  return {
    x: box.x + box.width * 0.6,
    y: Math.min(box.y + 80, page.viewportSize()!.height - 60),
  };
}

const state = (page: Page) =>
  page.evaluate(() => {
    const w = document.querySelector(".grid-wrap")!;
    return {
      grid: Math.round(w.scrollLeft),
      max: Math.round(w.scrollWidth - w.clientWidth),
      page: Math.round(window.scrollY),
    };
  });

test.describe("wide grid wheel pan", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop",
      "wheel-to-pan is a hardware-mouse affordance — touch projects scroll natively",
    );
    await page.setViewportSize({ width: 900, height: 700 });
    await page.goto("/#/soundlab");
    await page.waitForSelector(".grid");
    const { max } = await state(page);
    test.skip(max < 40, "grid fits this viewport — nothing to pan");
  });

  test("a pan that runs to the end does not hand the page a shove", async ({
    page,
  }) => {
    const { x, y } = await pointOverGrid(page);
    await page.mouse.move(x, y);

    // One continuous gesture, deliberately overshooting the end of the row.
    for (let i = 0; i < 20; i++) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(60);
    }

    const mid = await state(page);
    console.log("[grid-wheel] after long pan", JSON.stringify(mid));
    // Panned all the way…
    expect(mid.grid).toBe(mid.max);
    // …and the page never moved, however far past the end the gesture ran.
    expect(mid.page).toBe(0);
  });

  test("a fresh gesture at the end still scrolls the page", async ({ page }) => {
    const { x, y } = await pointOverGrid(page);
    await page.mouse.move(x, y);

    for (let i = 0; i < 20; i++) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(60);
    }
    expect((await state(page)).page).toBe(0);

    // Wheel goes quiet: the latch releases and the grid stops claiming the wheel.
    await page.waitForTimeout(LATCH_RELEASE_MS);
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(250);

    const after = await state(page);
    console.log("[grid-wheel] after fresh gesture", JSON.stringify(after));
    expect(after.page).toBeGreaterThan(0);
    // The row stayed where the pan left it rather than snapping back.
    expect(after.grid).toBe(after.max);
  });

  test("wheeling back up pans the row instead of the page", async ({ page }) => {
    const { x, y } = await pointOverGrid(page);
    await page.mouse.move(x, y);

    for (let i = 0; i < 20; i++) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(60);
    }
    // Sitting at the far end. Reversing has somewhere to go, so it pans back.
    await page.waitForTimeout(LATCH_RELEASE_MS);
    for (let i = 0; i < 4; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(60);
    }

    const after = await state(page);
    console.log("[grid-wheel] after reverse", JSON.stringify(after));
    expect(after.grid).toBeLessThan(after.max);
    expect(after.page).toBe(0);
  });
});
