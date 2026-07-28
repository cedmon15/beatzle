import { test, expect } from "@playwright/test";
import { gotoPractice, startPracticeBuilding, expectSixteenStepGrid } from "./helpers";

// Visual QA pass over the app. The app now opens on a Home/mode-select screen,
// so each test routes into a mode first. Captures home -> intro -> building ->
// result for the puzzle loop, plus the sandbox and daily screens. These also act
// as smoke tests that the routing + state machines wire together end to end.
//
// This spec runs across the desktop / tablet / phone projects (see
// playwright.config.ts), so screenshots are prefixed with the project name to
// keep one set per device for responsive review.
const shot = (name: string) =>
  `e2e/screenshots/${test.info().project.name}-${name}`;

// Reduced motion keeps the captures deterministic (no half-played entrance
// animations) and, on phone, disarms the grid's load-time swipe hint — that
// bounce animates scrollLeft 600ms after a scroll-mode grid mounts, and a cell
// tap landing mid-bounce misses the cell entirely. Same convention as bench-*.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("home / mode select renders and is captured", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: /daily puzzle/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /how to play/i })).toBeVisible();
  await page.screenshot({ path: shot("00-home.png"), fullPage: true });
});

test("practice intro screen renders and is captured", async ({ page }) => {
  await gotoPractice(page);
  await expect(page.getByText("Hear it.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^start/i })).toBeVisible();
  await page.screenshot({ path: shot("01-intro.png"), fullPage: true });
});

test("building screen renders grid and transport", async ({ page }) => {
  await startPracticeBuilding(page);

  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
  // Practice L1–L2 hide Your kit (isolation palette starts at L3).
  await expect(page.locator('[data-tour="palette"]')).toHaveCount(0);

  // Place a couple of hits so the grid shows shapes in the screenshot.
  const cells = page.getByRole("button", { name: /step/i });
  await cells.nth(0).click();
  await cells.nth(2).click();

  await page.screenshot({ path: shot("02-building.png"), fullPage: true });
});

test("result overlay renders after checking", async ({ page }) => {
  await startPracticeBuilding(page);

  // Make at least one placement to enable the Check button, then submit.
  await page.getByRole("button", { name: /step/i }).first().click();
  await page.getByRole("button", { name: /check it/i }).click();

  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
  await expect(page.getByText("%", { exact: false })).toBeVisible();
  await expect(page.getByText(/your beat/i)).toBeVisible();
  await expect(page.getByText(/the real beat/i)).toBeVisible();

  // "Your beat" is the first feedback grid; scope feedback colors to it only.
  const feedback = page
    .getByRole("dialog", { name: /results/i })
    .locator(".result__feedback-wrap")
    .first();
  await expect(feedback).toBeVisible();
  // One placement gets green (correct) or red (wrong) feedback on that cell only.
  await expect(
    feedback.locator(".cell--matched, .cell--wrong").first(),
  ).toBeVisible();
  // Let the overlay's fade/rise animation settle before capturing.
  await page.waitForTimeout(600);
  await page.screenshot({ path: shot("03-result.png"), fullPage: true });
});

test("wide 16-step grid renders on a later level", async ({ page }) => {
  await startPracticeBuilding(page);
  // Advance to level 6, the first 16-step grid, by checking + moving on.
  for (let i = 0; i < 5; i++) {
    await page.getByRole("button", { name: /step/i }).first().click();
    await page.getByRole("button", { name: /check it/i }).click();
    const next = page.getByRole("button", { name: /^next/i });
    await next.scrollIntoViewIfNeeded();
    await next.click();
  }
  await expectSixteenStepGrid(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: shot("04-wide-grid.png"), fullPage: true });
});

test("remix screen renders daily-style controls and full kit", async ({ page }) => {
  await page.goto("/#/sandbox");
  // Same transport as the daily puzzle, plus a tempo slider — but no submit.
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /play yours/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /check it/i })).toHaveCount(0);
  await expect(page.getByText(/your kit/i).first()).toBeVisible();
  // Place a shape so the grid shows activity in the screenshot.
  await page.getByRole("button", { name: /step/i }).first().click();
  await expect(page.getByText(/remix/i).first()).toBeVisible();
  await page.waitForTimeout(200);
  await page.screenshot({ path: shot("05-sandbox.png"), fullPage: true });
});

test("daily puzzle opens straight to the grid", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /daily puzzle/i }).click();
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /how to play/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /check it/i })).toBeVisible();
  await page.screenshot({ path: shot("06-daily.png"), fullPage: true });
});

test("how-to tour opens with spotlight callout", async ({ page }) => {
  await page.goto("/");
  // The prominent Home button launches the guided tutorial at practice level 1.
  await page.getByRole("button", { name: /how to play/i }).click();

  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour).toBeVisible();
  await expect(tour.getByRole("heading", { name: /welcome/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /continue/i })).toBeVisible();
  await expect(page.locator(".tour-scrim")).toBeVisible();
  await expect(page.locator(".tour-callout")).toBeVisible();
  await expect(tour.getByRole("button", { name: /close how to play/i })).toBeVisible();
});

test("daily how-to-play routes into the guided practice tutorial", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /daily puzzle/i }).click();
  await page.getByRole("button", { name: /how to play/i }).click();

  // No longer an in-place daily overlay — it takes the player to practice level 1.
  await expect(page).toHaveURL(/#\/practice/);
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour.getByRole("heading", { name: /welcome/i })).toBeVisible();
});

test("daily result — keep playing returns to editable grid", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /daily puzzle/i }).click();

  const cells = page.getByRole("button", { name: /step/i });
  // One official try opens the full result modal.
  await cells.first().click();
  await page.getByRole("button", { name: /check it/i }).click();

  const result = page.getByRole("dialog", { name: /results/i });
  await expect(result).toBeVisible();
  // Share is always there; Remix is desktop/tablet only (phone uses beat-rating).
  await expect(result.getByRole("button", { name: /^share$/i })).toBeVisible();
  const phone = test.info().project.name === "phone";
  if (phone) {
    await expect(result.getByRole("button", { name: /^remix$/i })).toHaveCount(0);
  } else {
    await expect(result.getByRole("button", { name: /^remix$/i })).toBeVisible();
  }
  await result.getByRole("button", { name: /keep playing/i }).click();
  await expect(result).not.toBeVisible();

  // Grid is editable again; a free-play submit reopens the comparison modal.
  await cells.nth(1).click();
  await page.getByRole("button", { name: /check it/i }).click();
  const result2 = page.getByRole("dialog", { name: /results/i });
  await expect(result2).toBeVisible();
  await expect(result2.getByRole("button", { name: /^share$/i })).toBeVisible();
  if (!phone) {
    await expect(result2.getByRole("button", { name: /^remix$/i })).toBeVisible();
  }
});

test("result share copies a short listen link on desktop", async ({
  page,
  context,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only share copy");

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Mint without Redis — hermetic short id for the clipboard assertion.
  await page.route("**/api/share", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, id: "LISTEN", serverNow: Date.now() }),
      });
      return;
    }
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ ok: false, error: "Share not found" }),
    });
  });

  await startPracticeBuilding(page);
  await page.getByRole("button", { name: /step/i }).first().click();
  const mint = page.waitForResponse(
    (r) => r.url().includes("/api/share") && r.request().method() === "POST"
  );
  await page.getByRole("button", { name: /check it/i }).click();

  const result = page.getByRole("dialog", { name: /results/i });
  await expect(result).toBeVisible();
  await mint;
  await result.getByRole("button", { name: /^share$/i }).click();

  await expect(result.getByRole("status")).toHaveText("Link copied");

  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/#\/listen\?b=LISTEN/);
  expect(text).toContain("http");
  expect(text).toMatch(/\d+% match/);
});

test("sandbox share copies a short listen link on desktop", async ({
  page,
  context,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only share copy");

  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route("**/api/share", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, id: "SBOX01", serverNow: Date.now() }),
      });
      return;
    }
    await route.continue();
  });

  await page.goto("/#/sandbox");

  // Share is disabled until the grid has at least one hit.
  const shareBtn = page.getByRole("button", { name: /share beat/i });
  await expect(shareBtn).toBeDisabled();

  const mint = page.waitForResponse(
    (r) => r.url().includes("/api/share") && r.request().method() === "POST"
  );
  await page.getByRole("button", { name: /step/i }).first().click();
  await expect(shareBtn).toBeEnabled();
  await mint;
  await shareBtn.click();

  await expect(page.getByRole("status")).toHaveText("Link copied");

  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toMatch(/#\/listen\?b=SBOX01/);
  expect(text).toContain("http");
});

test("listen screen plays a shared beat", async ({ page }) => {
  await page.route("**/api/share**", async (route) => {
    const url = route.request().url();
    if (route.request().method() === "GET" && url.includes("id=")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          serverNow: Date.now(),
          beat: {
            genre: "boombap",
            steps: 16,
            bpm: 90,
            seed: 1,
            pattern: {
              bass: Array.from({ length: 16 }, (_, i) => i % 4 === 0),
            },
          },
        }),
      });
      return;
    }
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ ok: false, error: "Share not found" }),
    });
  });

  await page.goto("/#/listen?b=LISTEN");
  await expect(page.getByRole("button", { name: /play beat/i })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /try it yourself/i })
  ).toBeVisible();
  await page.getByRole("button", { name: /play beat/i }).click();
  await expect(page.getByRole("button", { name: /stop beat/i })).toBeVisible();
});
