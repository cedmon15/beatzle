import { test, expect } from "@playwright/test";
import { expectBuilding, gotoDaily, isPhone, stepCells } from "./bench-helpers";

// Benchmark: the Personal Challenge — the per-device bonus puzzle today's daily
// unlocks. Covers the gate (locked until the daily finishes), the result-screen
// hand-off, the two-way header switch, slot isolation between the two puzzles,
// and the hand-off from the personal result into Beat Battle.
//
// Reduced motion is on in every project, so the unlock pulse is frozen: assert on
// the switch's presence and its classes, never on the animation running.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

/** Spend the official try budget on the current challenge grid. */
async function exhaustTries(
  page: import("@playwright/test").Page,
  count: number
) {
  const cells = stepCells(page);
  const check = page.getByRole("button", { name: /check it/i });
  for (let i = 0; i < count; i++) {
    await cells.nth(i).click();
    await check.click();
  }
  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
}

test("the daily header tag is inert until the challenge is unlocked", async ({
  page,
}) => {
  await gotoDaily(page);
  await expect(page.locator(".tag", { hasText: /daily/i })).toBeVisible();
  await expect(page.locator(".tag--switch")).toHaveCount(0);
});

test("a locked #/personal link bounces back to the daily", async ({ page }) => {
  await page.goto("/#/personal");
  await expect(page).toHaveURL(/#\/daily$/);
  await expectBuilding(page);
});

test("finishing the daily offers the Personal Challenge above your beat", async ({
  page,
}) => {
  await gotoDaily(page);
  await exhaustTries(page, 1);

  const result = page.getByRole("dialog", { name: /results/i });
  const cta = result.getByRole("button", { name: /personal challenge/i });
  await expect(cta).toBeVisible();
  // It is the emphasized action-row button (glowing, not accent-filled); Remix
  // trades places with it on desktop. Phone drops Remix for the beat-rating slot.
  await expect(page.locator(".result__actions .btn--glow")).toHaveCount(1);
  await expect(cta).not.toHaveClass(/btn--primary/);
  const head = page.locator(".result__feedback-head");
  await expect(head).toContainText(/your beat/i);
  if (isPhone(page)) {
    await expect(head.getByRole("button", { name: /^remix$/i })).toHaveCount(0);
    await expect(result.locator(".beat-rating")).toBeVisible();
  } else {
    await expect(head.getByRole("button", { name: /^remix$/i })).toBeVisible();
  }

  await cta.click();
  await expect(page).toHaveURL(/#\/personal$/);
  await expectBuilding(page);
});

test("the header switch moves both ways once unlocked", async ({ page }) => {
  await gotoDaily(page);
  await exhaustTries(page, 1);
  await page.getByRole("dialog", { name: /results/i }).getByRole("button", {
    name: /keep playing/i,
  }).click();

  // Unlocked but never opened — the switch pulses.
  const daily = page.locator(".tag--switch");
  await expect(daily).toHaveText(/daily/i);
  await expect(daily).toHaveClass(/tag--pulse/);

  await daily.click();
  await expect(page).toHaveURL(/#\/personal$/);
  const personal = page.locator(".tag--switch");
  await expect(personal).toHaveText(/personal/i);

  // ...and back. The pulse is spent now that the challenge has been opened.
  await personal.click();
  await expect(page).toHaveURL(/#\/daily$/);
  const back = page.locator(".tag--switch");
  await expect(back).toHaveText(/daily/i);
  await expect(back).not.toHaveClass(/tag--pulse/);
});

test("each challenge keeps its own grid and tries", async ({ page }) => {
  await gotoDaily(page);
  await exhaustTries(page, 1);
  await page.getByRole("dialog", { name: /results/i }).getByRole("button", {
    name: /personal challenge/i,
  }).click();
  await expectBuilding(page);

  // The personal puzzle starts fresh: empty grid, all three tries intact. Match the
  // whole tries phrase — /3 tries left/ alone also matches "0 of 3 tries left".
  await expect(page.locator(".cell--on")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /check it\. 3 of 3 tries left/i })
  ).toBeVisible();

  // Switching back finds the daily exactly as it was left (spent, still placed).
  await page.locator(".tag--switch").click();
  await expectBuilding(page);
  await expect(page.locator(".cell--on")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: /check it\. 0 of 1 try left/i })
  ).toBeVisible();
});

test("a non-final personal attempt reports a match percentage", async ({
  page,
}) => {
  await gotoDaily(page);
  await exhaustTries(page, 1);
  await page.getByRole("dialog", { name: /results/i }).getByRole("button", {
    name: /personal challenge/i,
  }).click();
  await expectBuilding(page);

  await stepCells(page).first().click();
  await page.getByRole("button", { name: /check it/i }).click();
  const tip = page.locator(".attempt-tip");
  await expect(tip).toBeVisible();
  await expect(tip).toContainText(/%\s*match/i);
});

test("finishing the personal challenge hands off to Beat Battle", async ({
  page,
}) => {
  await gotoDaily(page);
  await exhaustTries(page, 1);
  await page.getByRole("dialog", { name: /results/i }).getByRole("button", {
    name: /personal challenge/i,
  }).click();
  await expectBuilding(page);
  await exhaustTries(page, 3);

  const result = page.getByRole("dialog", { name: /results/i });
  await expect(result).toContainText(/personal/i);
  // No onward pointer back to itself — the personal result points at multiplayer.
  await expect(
    result.getByRole("button", { name: /personal challenge/i })
  ).toHaveCount(0);

  await result.getByRole("button", { name: /beat battle/i }).click();
  await expect(page).toHaveURL(/#\/versus$/);
});
