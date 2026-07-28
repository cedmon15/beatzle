import { test, expect } from "@playwright/test";
import {
  gotoDaily,
  isPhone,
  placeExactFirstDailyRow,
  stepCells,
} from "./bench-helpers";

// Benchmark: the Daily Puzzle loop — the game's headline mode. Opens straight to
// the grid, feeds back a per-attempt match %, exhausts three tries into the full
// result modal (Share + Remix + Keep playing), and returns to an editable grid.
// Runs on desktop / tablet / phone.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("daily opens straight to a playable grid with tries", async ({ page }) => {
  await gotoDaily(page);
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /play yours/i })).toBeVisible();
  // The Check button carries the remaining-tries count in its accessible name.
  await expect(
    page.getByRole("button", { name: /check it.*tries left/i })
  ).toBeVisible();
});

test("a non-final attempt reports a match percentage", async ({ page }) => {
  await gotoDaily(page);
  await stepCells(page).first().click();
  await page.getByRole("button", { name: /check it/i }).click();
  const tip = page.locator(".attempt-tip");
  await expect(tip).toBeVisible();
  await expect(tip).toContainText(/%\s*match/i);
});

test("a non-final attempt marks exact and incorrect instrument rows", async ({
  page,
}) => {
  await gotoDaily(page);
  await placeExactFirstDailyRow(page);
  await page.getByRole("button", { name: /check it/i }).click();

  const grid = page.locator('[data-tour="grid"]');
  await expect(grid.locator(".grid__label").first()).toHaveAttribute(
    "data-row-result",
    "correct",
  );
  await expect(
    grid.locator('.grid__label[data-row-result="incorrect"]').first(),
  ).toBeVisible();

  // The legend names the verdicts; the colour itself is the ::before swatch on
  // each key, so assert the colour-carrying class rather than the word.
  const tip = page.locator(".attempt-tip");
  await expect(tip.locator(".attempt-tip__key--correct")).toHaveText(
    /row correct/i,
  );
  await expect(tip.locator(".attempt-tip__key--incorrect")).toHaveText(
    /needs changes/i,
  );

  // Editing dismisses the popup, but the prior verdict remains until the next Check.
  await grid
    .locator(".grid__row")
    .first()
    .locator(".cell:not(.cell--on):not(.cell--spacer)")
    .first()
    .click();
  await expect(tip).not.toBeVisible();
  await expect(grid.locator(".grid__label").first()).toHaveAttribute(
    "data-row-result",
    "correct",
  );

  // Submitting the edited lane replaces the retained verdict with its new result.
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(grid.locator(".grid__label").first()).toHaveAttribute(
    "data-row-result",
    "incorrect",
  );
});

test("three tries open the full result modal with share + remix", async ({
  page,
}) => {
  await gotoDaily(page);
  const cells = stepCells(page);
  const check = page.getByRole("button", { name: /check it/i });
  for (let i = 0; i < 3; i++) {
    await cells.nth(i).click();
    await check.click();
    if (i < 2) await expect(page.locator(".attempt-tip")).toBeVisible();
  }

  const result = page.getByRole("dialog", { name: /results/i });
  await expect(result).toBeVisible();
  await expect(result.getByText(/%\s*match/i)).toBeVisible();
  await expect(result.getByText(/your beat/i)).toBeVisible();
  await expect(result.getByText(/the real beat/i)).toBeVisible();
  await expect(result.getByRole("button", { name: /^share$/i })).toBeVisible();
  await expect(result.getByRole("button", { name: /keep playing/i })).toBeVisible();
  // Phone swaps matched/missed/extra + Remix for the stacked How-was-this-beat vote.
  if (isPhone(page)) {
    await expect(result.getByText(/matched/i)).toHaveCount(0);
    await expect(result.getByRole("button", { name: /^remix$/i })).toHaveCount(0);
    await expect(result.locator(".beat-rating")).toBeVisible();
  } else {
    await expect(result.getByText(/matched/i)).toBeVisible();
    await expect(result.getByRole("button", { name: /^remix$/i })).toBeVisible();
  }
  const feedbackGrids = result.locator(".result__feedback-wrap");
  await expect(
    feedbackGrids.first().locator(".grid__label[data-row-result]").first(),
  ).toBeVisible();
  // The target is reference-only; semantic labels describe the submitted beat.
  await expect(
    feedbackGrids.nth(1).locator(".grid__label[data-row-result]"),
  ).toHaveCount(0);
});

test("keep playing returns to an editable grid and re-check reopens results", async ({
  page,
}) => {
  await gotoDaily(page);
  const cells = stepCells(page);
  const check = page.getByRole("button", { name: /check it/i });
  for (let i = 0; i < 3; i++) {
    await cells.nth(i).click();
    await check.click();
  }
  const result = page.getByRole("dialog", { name: /results/i });
  await result.getByRole("button", { name: /keep playing/i }).click();
  await expect(result).not.toBeVisible();

  // Grid is editable again; another submit reopens the comparison modal.
  await cells.nth(4).click();
  await check.click();
  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
});

test("share copies a playable remix link", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop clipboard fallback path");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await gotoDaily(page);
  const cells = stepCells(page);
  const check = page.getByRole("button", { name: /check it/i });
  for (let i = 0; i < 3; i++) {
    await cells.nth(i).click();
    await check.click();
  }
  const result = page.getByRole("dialog", { name: /results/i });
  await result.getByRole("button", { name: /^share$/i }).click();
  await expect(result.getByRole("status")).toHaveText(/link copied/i);

  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/#\/sandbox\?remix=/);
  expect(text).toContain("http");
});
