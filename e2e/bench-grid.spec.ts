import { test, expect } from "@playwright/test";
import { gotoDaily, gotoPracticeBuilding, stepCells, isPhone } from "./bench-helpers";

/** Jump the practice picker to a chosen level (goes straight into building). */
async function selectPracticeLevel(page: import("@playwright/test").Page, n: number) {
  await page
    .getByRole("navigation", { name: /practice levels/i })
    .getByRole("button", { name: new RegExp(`^level ${n}$`, "i") })
    .click();
}

// Benchmark: the step-grid surface and transport — the controls every puzzle
// screen shares. Cell placement (pointer + keyboard), clear, loop gating, the
// play/stop transport, row-label preview, the resolution caption, and the phone
// scroll/stacked layout toggle. Runs on desktop / tablet / phone.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("clicking a cell toggles it on and off", async ({ page }) => {
  await gotoPracticeBuilding(page);
  const cell = stepCells(page).first();
  await expect(cell).toHaveAttribute("aria-pressed", "false");
  await cell.click();
  await expect(cell).toHaveAttribute("aria-pressed", "true");
  await cell.click();
  await expect(cell).toHaveAttribute("aria-pressed", "false");
});

test("cells are keyboard operable (Enter and Space)", async ({ page }) => {
  await gotoPracticeBuilding(page);
  const cell = stepCells(page).first();
  await cell.focus();
  await page.keyboard.press("Enter");
  await expect(cell).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Space");
  await expect(cell).toHaveAttribute("aria-pressed", "false");
});

test("clear is disabled until a hit exists, then empties the grid", async ({
  page,
}) => {
  await gotoPracticeBuilding(page);
  const clear = page.getByRole("button", { name: /clear grid/i });
  await expect(clear).toBeDisabled();

  const cell = stepCells(page).first();
  await cell.click();
  await expect(clear).toBeEnabled();

  await clear.click();
  await expect(cell).toHaveAttribute("aria-pressed", "false");
  await expect(clear).toBeDisabled();
});

test("loop is locked on level 1 and unlocked on the daily", async ({ page }) => {
  await gotoPracticeBuilding(page); // practice level 1
  await expect(page.getByRole("button", { name: /loop unlocks/i })).toBeDisabled();

  await gotoDaily(page);
  await expect(page.getByRole("button", { name: /^loop/i })).toBeEnabled();
});

test("play/stop transport toggles the button label", async ({ page }) => {
  await gotoDaily(page);
  const play = page.getByRole("button", { name: /play the beat/i });
  await play.click();
  const stop = page.getByRole("button", { name: /^stop/i }).first();
  await expect(stop).toBeVisible({ timeout: 10_000 });
  await stop.click();
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
});

test("row-label glyph previews the instrument without editing the grid", async ({
  page,
}) => {
  await gotoDaily(page);
  const preview = page.getByRole("button", { name: /^hear /i }).first();
  await expect(preview).toBeVisible();
  const firstCell = stepCells(page).first();
  const before = await firstCell.getAttribute("aria-pressed");
  await preview.click();
  await expect(firstCell).toHaveAttribute("aria-pressed", before ?? "false");
});

test("grid shows a resolution caption", async ({ page }) => {
  await gotoPracticeBuilding(page);
  await expect(page.locator(".grid-note").first()).toHaveText(/1\/\d+-note grid/i);
});

test("phone grid layout toggle switches scroll and stacked", async ({ page }) => {
  test.skip(!isPhone(page), "phone-only build-row layout toggle");
  // Practice L1–L3 pin scroll (toggle hidden). Live from L4+ and on Daily/Personal.
  await gotoPracticeBuilding(page);
  await selectPracticeLevel(page, 6);
  const toggle = page.locator('[data-tour="grid-layout-toggle"]');
  await expect(toggle).toBeVisible();
  // Default is the scrolling single row (aria-pressed = true).
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
});

test("daily phone grid layout toggle switches scroll and stacked", async ({ page }) => {
  test.skip(!isPhone(page), "phone-only build-row layout toggle");
  // Regression: daily uses level:0 — must not trip the practice L1–L3 scroll pin.
  await gotoDaily(page);
  const toggle = page.locator('[data-tour="grid-layout-toggle"]');
  await expect(toggle).toBeVisible();
  const grid = page.locator('[data-tour="grid-body"]');
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(grid).toHaveAttribute("data-phone-layout", "scroll");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(grid).toHaveAttribute("data-phone-layout", "stacked");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(grid).toHaveAttribute("data-phone-layout", "scroll");
});
