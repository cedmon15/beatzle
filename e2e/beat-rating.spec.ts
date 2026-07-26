import { test, expect, type Page } from "@playwright/test";
import { expectBuilding, gotoDaily, stepCells } from "./bench-helpers";

// Smoke for the daily/personal result "How was this beat?" Good/Bad control.
// Mocks Web3Forms so nothing hits a real inbox; asserts the payload carries the
// seed + remix link needed to recreate the beat.

const ENDPOINT = "https://api.web3forms.com/submit";

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    try {
      // Clear both the about-form cooldown and any prior beat rating for today.
      localStorage.removeItem("groovle-feedback-sent");
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key?.startsWith("groovle-beat-rating:")) localStorage.removeItem(key);
      }
    } catch {
      /* storage disabled */
    }
  });
});

async function mockWeb3Forms(page: Page, sent: Record<string, unknown>[]) {
  await page.route(ENDPOINT, async (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, message: "Email sent" }),
    });
  });
}

async function exhaustTries(page: Page) {
  const cells = stepCells(page);
  const check = page.getByRole("button", { name: /check it/i });
  for (let i = 0; i < 3; i++) {
    await cells.nth(i).click();
    await check.click();
  }
  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
}

test("daily result Good sends seed + remix recreate info", async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  await mockWeb3Forms(page, sent);
  await gotoDaily(page);
  await exhaustTries(page);

  const rating = page.locator(".beat-rating");
  await expect(rating).toBeVisible();
  await expect(rating).toContainText(/how was this beat/i);
  await rating.getByRole("button", { name: /^good$/i }).click();

  await expect(rating.getByText(/thanks/i)).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0].subject).toBe("Beatzle beat: good (daily)");
  const message = String(sent[0].message);
  expect(message).toMatch(/Puzzle: daily/);
  expect(message).toMatch(/Seed: \d+/);
  expect(message).toMatch(/#remix=/);
  expect(message).toMatch(/getDailyLevel/);
});

test("a second rating the same day is blocked", async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  await mockWeb3Forms(page, sent);
  await gotoDaily(page);
  await exhaustTries(page);

  await page.locator(".beat-rating").getByRole("button", { name: /^bad$/i }).click();
  await expect(page.locator(".beat-rating")).toContainText(/thanks/i);
  expect(sent).toHaveLength(1);

  // Re-open results via Keep playing → Check again (free play still shows modal).
  await page.getByRole("dialog", { name: /results/i }).getByRole("button", {
    name: /keep playing/i,
  }).click();
  await expectBuilding(page);
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();

  // Already rated — no Good/Bad buttons, and no second email.
  await expect(page.locator(".beat-rating")).toContainText(/thanks/i);
  await expect(
    page.locator(".beat-rating").getByRole("button", { name: /^good$/i })
  ).toHaveCount(0);
  expect(sent).toHaveLength(1);
});
