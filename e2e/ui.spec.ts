import { test, expect } from "@playwright/test";

// Visual QA pass over the core loop. Captures intro -> building -> result so the
// UI can be reviewed at each phase. These also act as smoke tests that the
// gameplay state machine wires together end to end.

test("intro screen renders and is captured", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Hear it.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^start/i })).toBeVisible();
  await page.screenshot({ path: "e2e/screenshots/01-intro.png", fullPage: true });
});

test("building screen renders grid, transport and palette", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^start/i }).click();

  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
  await expect(page.getByText(/your kit/i).first()).toBeVisible();

  // Place a couple of hits so the grid shows shapes in the screenshot.
  const cells = page.getByRole("button", { name: /step/i });
  await cells.nth(0).click();
  await cells.nth(2).click();

  await page.screenshot({ path: "e2e/screenshots/02-building.png", fullPage: true });
});

test("result overlay renders after checking", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^start/i }).click();

  // Make at least one placement to enable the Check button, then submit.
  await page.getByRole("button", { name: /step/i }).first().click();
  await page.getByRole("button", { name: /check it/i }).click();

  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
  await expect(page.getByText("%", { exact: false })).toBeVisible();
  // Let the overlay's fade/rise animation settle before capturing.
  await page.waitForTimeout(600);
  await page.screenshot({ path: "e2e/screenshots/03-result.png", fullPage: true });
});

test("wide 16-step grid renders on a later level", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^start/i }).click();
  // Advance to level 6, the first 16-step grid, by checking + moving on.
  for (let i = 0; i < 5; i++) {
    await page.getByRole("button", { name: /step/i }).first().click();
    await page.getByRole("button", { name: /check it/i }).click();
    const next = page.getByRole("button", { name: /^next/i });
    await next.scrollIntoViewIfNeeded();
    await next.click();
  }
  await expect(page.getByText(/step grid/i).first()).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: "e2e/screenshots/04-wide-grid.png", fullPage: true });
});
