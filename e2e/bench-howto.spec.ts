import { test, expect } from "@playwright/test";

// Benchmark: the "How to play" guided tour — the onboarding the whole game hangs
// off. Covers launching from Home and from the Daily, the spotlight/scrim/callout
// chrome, stepping forward, and dismissing back to a usable grid. The exhaustive
// per-level step gating lives in tour-howto.spec; this is the cross-viewport
// contract that the tour opens, advances, and closes. Runs on desktop/tablet/phone.
test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("Home 'How to play' opens the guided tour with spotlight chrome", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: /how to play/i }).click();
  await expect(page).toHaveURL(/#\/practice/);

  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour).toBeVisible();
  await expect(tour.getByRole("heading", { name: /welcome/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /continue/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /close how to play/i })).toBeVisible();
  await expect(page.locator(".tour-scrim")).toBeVisible();
  await expect(page.locator(".tour-callout")).toBeVisible();
});

test("Daily 'How to play' routes into the guided practice tour", async ({ page }) => {
  await page.goto("/#/daily");
  await page.getByRole("button", { name: /how to play/i }).click();
  await expect(page).toHaveURL(/#\/practice/);
  await expect(
    page.getByRole("dialog", { name: /how to play/i }).getByRole("heading", { name: /welcome/i })
  ).toBeVisible();
});

test("Continue advances past the welcome step", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await tour.getByRole("button", { name: /continue/i }).click();

  // The next step is the "hear the beat" lesson: welcome is gone, a Next appears.
  await expect(tour.getByRole("heading", { name: /welcome/i })).toBeHidden();
  await expect(tour.getByRole("button", { name: /next/i })).toBeVisible();
});

test("closing the tour returns to a usable build grid", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour).toBeVisible();

  await tour.getByRole("button", { name: /close how to play/i }).click();
  await expect(tour).toBeHidden();
  await expect(page.locator('[data-tour="grid"]')).toBeVisible();
});
