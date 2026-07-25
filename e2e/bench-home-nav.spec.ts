import { test, expect, type Page } from "@playwright/test";

// Benchmark: the landing screen and the hash router that ties every mode
// together. Covers the Home entry points, forward navigation into each mode,
// Back-to-menu, browser back/forward, deep links, and unknown-hash fallback.
// Runs on desktop / tablet / phone.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

/** Keep the multiplayer home screens hermetic — no live backend in this suite. */
async function stubApi(page: Page) {
  await page.route("**/api/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, serverNow: Date.now() }),
    })
  );
}

test("home shows every entry point", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: /today's daily puzzle/i })
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /how to play/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /beat party/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /beat battle/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /^feedback\/about/i })).toBeVisible();
  await expect(
    page.getByRole("link", { name: /keep beatzle ad free/i })
  ).toBeVisible();
});

test("daily hero navigates in and Back to menu returns home", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /today's daily puzzle/i }).click();
  await expect(page).toHaveURL(/#\/daily/);
  await expect(page.getByRole("button", { name: /check it/i })).toBeVisible();

  await page.getByRole("button", { name: /back to menu/i }).click();
  await expect(page).toHaveURL(/#\/$|\/$|#\/?$/);
  await expect(
    page.getByRole("button", { name: /today's daily puzzle/i })
  ).toBeVisible();
});

test("Beat Party, Beat Battle, and Feedback/About cards route correctly", async ({
  page,
}) => {
  await stubApi(page);
  await page.goto("/");

  await page.getByRole("button", { name: /beat battle/i }).click();
  await expect(page).toHaveURL(/#\/versus/);
  await expect(page.getByText(/beat battle/i).first()).toBeVisible();
  await page.getByRole("button", { name: /back to menu/i }).click();

  await page.getByRole("button", { name: /beat party/i }).click();
  await expect(page).toHaveURL(/#\/party/);
  await expect(page.getByText(/beat party/i).first()).toBeVisible();
  await page.getByRole("button", { name: /back to menu/i }).click();

  await page.getByRole("button", { name: /^feedback\/about/i }).click();
  await expect(page).toHaveURL(/#\/about/);
  await expect(
    page.getByRole("heading", { name: /are these beats ai generated/i })
  ).toBeVisible();
});

test("deep links open each single-player screen directly", async ({ page }) => {
  await page.goto("/#/daily");
  await expect(page.getByRole("button", { name: /check it/i })).toBeVisible();

  await page.goto("/#/practice");
  await expect(page.getByRole("button", { name: /^start/i })).toBeVisible();

  await page.goto("/#/sandbox");
  await expect(page.getByRole("button", { name: /share beat/i })).toBeVisible();
});

test("browser back/forward move between screens", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /today's daily puzzle/i }).click();
  await expect(page).toHaveURL(/#\/daily/);

  await page.goBack();
  await expect(
    page.getByRole("button", { name: /today's daily puzzle/i })
  ).toBeVisible();

  await page.goForward();
  await expect(page).toHaveURL(/#\/daily/);
  await expect(page.getByRole("button", { name: /check it/i })).toBeVisible();
});

test("an unknown hash falls back to the menu", async ({ page }) => {
  await page.goto("/#/does-not-exist");
  await expect(
    page.getByRole("button", { name: /today's daily puzzle/i })
  ).toBeVisible();
});
