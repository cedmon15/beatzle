import { test, expect } from "@playwright/test";
import { gotoPracticeBuilding, isPhone, stepCells } from "./bench-helpers";

// Benchmark: Practice mode — the level ladder, its result → Next/Retry loop, the
// header level picker, completion marks, and the isolation palette that arrives
// on level 3. Runs on desktop / tablet / phone. Each test gets a fresh context,
// so practice progress always starts empty.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("intro screen leads into the build grid on Start", async ({ page }) => {
  await page.goto("/#/practice");
  await expect(page.getByRole("heading", { name: /hear it/i })).toBeVisible();
  await expect(page.getByText(/steps \/ .* bpm/i)).toBeVisible();
  await page.getByRole("button", { name: /^start/i }).click();
  await expect(page.locator('[data-tour="grid"]')).toBeVisible();
});

test("level 1 hides the kit palette and locks loop", async ({ page }) => {
  await gotoPracticeBuilding(page);
  await expect(page.locator('[data-tour="palette"]')).toHaveCount(0);
  await expect(page.getByRole("button", { name: /loop unlocks/i })).toBeDisabled();
});

test("checking a placement opens the practice result with Next", async ({
  page,
}) => {
  await gotoPracticeBuilding(page);
  await stepCells(page).first().click();
  await page.getByRole("button", { name: /check it/i }).click();

  const result = page.getByRole("dialog", { name: /results/i });
  await expect(result).toBeVisible();
  await expect(result.getByText(/%\s*match/i)).toBeVisible();
  // Phone drops the matched/missed/extra stats row to buy vertical space.
  await expect(result.getByText(/matched/i)).toHaveCount(isPhone(page) ? 0 : 1);
  await expect(result.getByRole("button", { name: /retry/i })).toBeVisible();
  await expect(result.getByRole("button", { name: /next/i })).toBeVisible();
});

test("Next advances to level 2, marks level 1 complete, unlocks loop", async ({
  page,
}) => {
  await gotoPracticeBuilding(page);
  await stepCells(page).first().click();
  await page.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("dialog", { name: /results/i }).getByRole("button", { name: /next/i }).click();

  // Now building level 2: loop is unlocked and level 1 carries a completion mark.
  await expect(page.locator('[data-tour="grid"]')).toBeVisible();
  await expect(page.getByRole("button", { name: /^loop/i })).toBeEnabled();
  await expect(
    page.getByRole("button", { name: /level 1, completed/i })
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^level 2$/i })
  ).toHaveAttribute("aria-current", "true");
});

test("Retry returns to the same level without advancing", async ({ page }) => {
  await gotoPracticeBuilding(page);
  await stepCells(page).first().click();
  await page.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("dialog", { name: /results/i }).getByRole("button", { name: /retry/i }).click();

  await expect(page.locator('[data-tour="grid"]')).toBeVisible();
  // Still level 1 — loop remains locked and the picker shows no completion mark.
  await expect(page.getByRole("button", { name: /loop unlocks/i })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: /level 1, completed/i })
  ).toHaveCount(0);
});

test("the header level picker exposes six selectable levels", async ({ page }) => {
  await gotoPracticeBuilding(page);
  const picker = page.getByRole("navigation", { name: /practice levels/i });
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("button", { name: /^level \d/i })).toHaveCount(6);
});

test("picking level 3 jumps straight into it and reveals the isolation palette", async ({
  page,
}) => {
  await gotoPracticeBuilding(page); // level 1
  await expect(page.locator('[data-tour="palette"]')).toHaveCount(0);

  await page
    .getByRole("navigation", { name: /practice levels/i })
    .getByRole("button", { name: /^level 3$/i })
    .click();

  // Level 3 is the isolation lesson: the "Your kit" palette with peek pips appears.
  await expect(page.locator('[data-tour="palette"]')).toBeVisible();
  await expect(page.getByText(/your kit/i)).toBeVisible();
});
