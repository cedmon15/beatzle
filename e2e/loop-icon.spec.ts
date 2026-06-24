import { test, expect } from "@playwright/test";

// Visual QA for the loop toggle in the step grid header — captures on/off states
// at multiple scales so the arrow glyph can be iterated without manual browser work.
const shot = (name: string) => `e2e/screenshots/loop-icon-${name}`;

async function gotoBuilding(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /daily puzzle/i }).click();
  await expect(page.getByRole("button", { name: /loop on/i })).toBeVisible();
}

test("loop button icon — on and off states", async ({ page }) => {
  await gotoBuilding(page);

  const loopBtn = page.getByRole("button", { name: /loop on/i });
  const gridHead = page.locator("[data-tour='grid'] .panel__head");

  await loopBtn.screenshot({ path: `${shot("btn-on")}.png` });
  await gridHead.screenshot({ path: `${shot("header-on")}.png` });

  await loopBtn.click();
  await expect(page.getByRole("button", { name: /loop off/i })).toBeVisible();

  const loopOff = page.getByRole("button", { name: /loop off/i });
  await loopOff.screenshot({ path: `${shot("btn-off")}.png` });
  await gridHead.screenshot({ path: `${shot("header-off")}.png` });

  // Magnified icon-only PNG for glyph QA (8× the on-screen size).
  const iconOnly = page.locator(".loop-btn__icon").first();
  await iconOnly.evaluate((el) => {
    el.setAttribute("width", "128");
    el.setAttribute("height", "128");
  });
  await iconOnly.screenshot({ path: `${shot("glyph-8x")}.png` });
});

test("grid header loop and clear match height on phone", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "phone layout only");

  await gotoBuilding(page);
  await page.locator(".panel__head--grid .loop-btn").evaluate((el) => el.blur());

  const layout = await page.evaluate(() => {
    const loop = document.querySelector(".panel__head--grid .loop-btn");
    const clear = document.querySelector(".panel__head--grid .btn--sm");
    const note = document.querySelector(".panel__head--grid .grid-note");
    if (!loop || !clear || !note) return null;
    const loopR = loop.getBoundingClientRect();
    const clearR = clear.getBoundingClientRect();
    return {
      heightDelta: Math.abs(loopR.height - clearR.height),
      noteHidden: getComputedStyle(note).display === "none",
    };
  });

  expect(layout).not.toBeNull();
  expect(layout!.noteHidden).toBe(true);
  expect(layout!.heightDelta).toBeLessThanOrEqual(1);

  await page
    .locator("[data-tour='grid'] .panel__head")
    .screenshot({ path: `${shot("header-aligned")}.png` });
});
