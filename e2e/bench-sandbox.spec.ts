import { test, expect } from "@playwright/test";
import { stepCells } from "./bench-helpers";

// Benchmark: the Remix (sandbox) screen — free build with a tempo slider and a
// self-contained share link, but no scoring. Covers the controls, tempo range,
// share gating, clear, palette selection, and the encode → decode round-trip of
// a #remix= link. Runs on desktop / tablet / phone.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("remix screen shows transport and tempo but no scoring", async ({ page }) => {
  await page.goto("/#/sandbox");
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /play yours/i })).toBeVisible();
  await expect(page.getByRole("slider", { name: /tempo/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /share beat/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /check it/i })).toHaveCount(0);
});

test("share is disabled until the grid has a hit", async ({ page }) => {
  await page.goto("/#/sandbox");
  const share = page.getByRole("button", { name: /share beat/i });
  await expect(share).toBeDisabled();
  await stepCells(page).first().click();
  await expect(share).toBeEnabled();
});

test("tempo slider spans 60–180 bpm and updates the readout", async ({ page }) => {
  await page.goto("/#/sandbox");
  const slider = page.getByRole("slider", { name: /tempo/i });
  await expect(slider).toHaveAttribute("min", "60");
  await expect(slider).toHaveAttribute("max", "180");

  await slider.focus();
  await slider.press("Home");
  await expect(page.locator(".sandbox-bpm b")).toHaveText("60");
  await slider.press("End");
  await expect(page.locator(".sandbox-bpm b")).toHaveText("180");
});

test("clear empties the remix grid", async ({ page }) => {
  await page.goto("/#/sandbox");
  const cell = stepCells(page).first();
  await cell.click();
  const clear = page.getByRole("button", { name: /clear grid/i });
  await expect(clear).toBeEnabled();
  await clear.click();
  await expect(cell).toHaveAttribute("aria-pressed", "false");
  await expect(clear).toBeDisabled();
});

test("selecting a palette shape marks it current", async ({ page }) => {
  await page.goto("/#/sandbox");
  const chip = page.locator(".palette .chip").nth(1);
  await chip.click();
  await expect(chip).toHaveAttribute("aria-current", "true");
});

test("an invalid remix code loads the empty remix screen gracefully", async ({
  page,
}) => {
  await page.goto("/#/sandbox?remix=not-a-valid-code");
  await expect(page.getByRole("button", { name: /share beat/i })).toBeDisabled();
  await expect(page.locator('.grid .cell[aria-pressed="true"]')).toHaveCount(0);
});

test("a shared remix link round-trips the beat", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop clipboard fallback path");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/#/sandbox");
  await stepCells(page).first().click();
  await stepCells(page).nth(3).click();
  await page.getByRole("button", { name: /share beat/i }).click();
  await expect(page.getByRole("status")).toHaveText(/link copied/i);

  const text = await page.evaluate(() => navigator.clipboard.readText());
  const match = text.match(/#\/sandbox\?remix=[^\s]+/);
  expect(match).not.toBeNull();

  await page.goto("/" + match![0]);
  await expect(
    page.locator('.grid .cell[aria-pressed="true"]').first()
  ).toBeVisible();
});
