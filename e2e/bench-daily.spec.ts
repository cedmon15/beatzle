import { test, expect } from "@playwright/test";
import {
  gotoDaily,
  isPhone,
  placeExactFirstDailyRow,
  stepCells,
} from "./bench-helpers";

// Benchmark: the Daily Puzzle loop — the game's headline mode. Opens straight to
// the grid, one Check opens the full result modal (Share + Remix + Keep playing),
// and returns to an editable grid. Runs on desktop / tablet / phone.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("daily opens straight to a playable grid with one try", async ({ page }) => {
  await gotoDaily(page);
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /play yours/i })).toBeVisible();
  // The Check button carries the remaining-try count in its accessible name.
  await expect(
    page.getByRole("button", { name: /check it\. 1 of 1 try left/i })
  ).toBeVisible();
});

test("one check opens the full result modal with share + remix", async ({
  page,
}) => {
  await gotoDaily(page);
  await stepCells(page).first().click();
  await page.getByRole("button", { name: /check it/i }).click();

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

test("result modal marks exact and incorrect instrument rows", async ({
  page,
}) => {
  await gotoDaily(page);
  await placeExactFirstDailyRow(page);
  await page.getByRole("button", { name: /check it/i }).click();

  const result = page.getByRole("dialog", { name: /results/i });
  await expect(result).toBeVisible();
  const yourBeat = result.locator(".result__feedback-wrap").first();
  await expect(yourBeat.locator(".grid__label").first()).toHaveAttribute(
    "data-row-result",
    "correct",
  );
  await expect(
    yourBeat.locator('.grid__label[data-row-result="incorrect"]').first(),
  ).toBeVisible();
});

test("keep playing returns to an editable grid and re-check reopens results", async ({
  page,
}) => {
  await gotoDaily(page);
  const cells = stepCells(page);
  const check = page.getByRole("button", { name: /check it/i });
  await cells.first().click();
  await check.click();
  const result = page.getByRole("dialog", { name: /results/i });
  await result.getByRole("button", { name: /keep playing/i }).click();
  await expect(result).not.toBeVisible();

  // Grid is editable again; another submit reopens the comparison modal.
  await cells.nth(4).click();
  await check.click();
  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
});

test("share copies a short listen link", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop clipboard fallback path");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route("**/api/share", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, id: "DAILY1", serverNow: Date.now() }),
      });
      return;
    }
    await route.continue();
  });
  await gotoDaily(page);
  const cells = stepCells(page);
  const check = page.getByRole("button", { name: /check it/i });
  const mint = page.waitForResponse(
    (r) => r.url().includes("/api/share") && r.request().method() === "POST"
  );
  await cells.first().click();
  await check.click();
  const result = page.getByRole("dialog", { name: /results/i });
  await expect(result).toBeVisible();
  await mint;
  await result.getByRole("button", { name: /^share$/i }).click();
  await expect(result.getByRole("status")).toHaveText(/link copied/i);

  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/#\/listen\?b=DAILY1/);
  expect(text).toContain("http");
});
