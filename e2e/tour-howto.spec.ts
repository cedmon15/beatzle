import { test, expect } from "@playwright/test";

// Behavioral validation of the how-to tour, including the layer-isolation step.
// Runs on all viewport projects so callout placement cannot block controls.

async function openDailyTour(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /daily puzzle/i }).click();
  await page.getByRole("button", { name: /how to play/i }).click();
  await expect(page.getByRole("dialog", { name: /how to play/i })).toBeVisible();
}

test("daily tour — full step progression with layer isolation last", async ({ page }) => {
  test.setTimeout(60_000);
  await openDailyTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  // 7 steps on daily (multi-sound kit); focus layer is last.
  await expect(tour.getByText("1 / 7")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /your goal/i })).toBeVisible();
  await tour.getByRole("button", { name: /continue/i }).click();

  // Step 2 — play target, then stop.
  await expect(tour.getByText("2 / 7")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect(tour.getByText(/press stop/i)).toBeVisible();
  await page.getByRole("button", { name: /stop/i }).first().click();

  // Step 3 — hear kit (brush audition, not peek mode).
  await expect(tour.getByText("3 / 7")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear the sounds/i })).toBeVisible();
  await page.locator('[data-tour="palette"] .chip').first().click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Step 4 — grid.
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Step 5 — gated: place 3 shapes first, then play yours and stop.
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
  const cells = page.locator('[data-tour="grid"] .cell');
  await cells.nth(0).click();
  await cells.nth(1).click();
  await cells.nth(2).click();
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();

  // Step 6 — score (Next, not Got it).
  await expect(tour.getByText("6 / 7")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /score it/i })).toBeVisible();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Step 7 — focus a layer: play target, tap chip, Got it closes tour.
  await expect(tour.getByText("7 / 7")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /focus a layer/i })).toBeVisible();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect(tour.getByText(/tap a shape to focus/i)).toBeVisible();
  await page.locator('[data-tour="palette"] .chip').first().click();
  await expect(page.getByRole("button", { name: /stop · hearing/i })).toBeVisible();
  await expect(tour.getByText(/you focused one layer/i)).toBeVisible();
  await tour.getByRole("button", { name: /got it/i }).click();
  await expect(tour).toBeHidden();
});

test("practice level 1 tour — skips focus step (single sound)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /practice/i }).click();
  await page.getByRole("button", { name: /^start/i }).click();
  await page.getByRole("button", { name: /how to play/i }).click();

  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour.getByText("1 / 6")).toBeVisible();
  await tour.getByRole("button", { name: /continue/i }).click();

  // Step 2 — hear the beat.
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();

  // Level 1 skips "Focus a layer"; next is kit audition.
  await expect(tour.getByText("3 / 6")).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear the sounds/i })).toBeVisible();
  await expect(tour.getByRole("heading", { name: /focus a layer/i })).toBeHidden();
});

test("focus-to-kit transition — kit audition works after hear the beat", async ({
  page,
}) => {
  // Regression: focus step used to auto-advance into hear-the-sounds while
  // target playback was still active, leaving palette stuck in peek mode.
  await openDailyTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  await tour.getByRole("button", { name: /continue/i }).click();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();

  await expect(tour.getByRole("heading", { name: /hear the sounds/i })).toBeVisible();
  // With playback stopped, palette hint should be brush mode — not peek copy.
  await expect(page.getByText(/tap a shape to hear it/i)).toBeVisible();
  await expect(page.getByText(/focus that layer/i)).toBeHidden();
});

test("non-highlighted controls are inert — scrim blocks all but the lit target", async ({
  page,
}) => {
  await openDailyTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await tour.getByRole("button", { name: /continue/i }).click();

  // Step 2 highlights "Play the beat"; "Play yours" / "Check it" must be inert.
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();

  // Hit-test the center of each control: the lit one reaches itself, the others
  // are covered by the scrim (so a tap there does nothing).
  const topAt = (label: RegExp) =>
    page.evaluate((src) => {
      const re = new RegExp(src, "i");
      const btn = [...document.querySelectorAll("button")].find((b) =>
        re.test(b.textContent || "")
      );
      if (!btn) return "missing";
      const r = btn.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!el) return "none";
      if (el === btn || btn.contains(el)) return "reachable";
      if (el.classList.contains("tour-scrim")) return "blocked";
      return "other";
    }, label.source);

  // The lit control reaches itself; the others are covered (by the scrim, or by
  // the callout) — either way they cannot be clicked.
  expect(await topAt(/play the beat/i)).toBe("reachable");
  expect(await topAt(/play yours/i)).not.toBe("reachable");
  expect(await topAt(/check it/i)).not.toBe("reachable");

  // Sanity: actually clicking the blocked control is intercepted by the scrim,
  // so playback never starts and the tour stays on step 2.
  await expect(
    page.getByRole("button", { name: /play yours/i }).click({ timeout: 1000 })
  ).rejects.toThrow();
  await expect(tour.getByText("2 / 7")).toBeVisible();
});

test("hear yours step is gated — needs 3 shapes before Play yours unlocks", async ({
  page,
}) => {
  await openDailyTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  // Walk to the "Hear yours" step without placing (continue → play/stop → next → next).
  await tour.getByRole("button", { name: /continue/i }).click();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();
  await tour.getByRole("button", { name: /^next$/i }).click(); // past kit
  await tour.getByRole("button", { name: /^next$/i }).click(); // past grid
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();

  // Locked: gate copy is shown and Play yours is inert (scrim blocks it).
  await expect(tour.getByText(/place at least.*3 shapes/i)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /play yours/i }).click({ timeout: 1000 })
  ).rejects.toThrow();

  // Place three shapes; the gate releases and the unlock copy appears.
  const cells = page.locator('[data-tour="grid"] .cell');
  await cells.nth(0).click();
  await cells.nth(1).click();
  await cells.nth(2).click();
  await expect(tour.getByText(/press play yours to compare/i)).toBeVisible();

  // Unlocked: Play yours now works and the play→stop flow advances to "Score it".
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();
  await expect(tour.getByRole("heading", { name: /score it/i })).toBeVisible();
});

test("step 4 always needs Next — placing shapes does not auto-advance", async ({
  page,
}) => {
  await openDailyTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  await tour.getByRole("button", { name: /continue/i }).click();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();
  await tour.getByRole("button", { name: /^next$/i }).click(); // past kit
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();

  // Placing 3 shapes must NOT move the player off the build step.
  const cells = page.locator('[data-tour="grid"] .cell');
  await cells.nth(0).click();
  await cells.nth(1).click();
  await cells.nth(2).click();
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeHidden();

  // Next then lands on the already-unlocked play step; Back returns to the grid.
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
  await expect(tour.getByText(/press play yours to compare/i)).toBeVisible();
  await tour.getByRole("button", { name: /back/i }).click();
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeHidden();
});

test("step 4 lets the player scroll freely — no snap-back to the target", async ({
  page,
}) => {
  await openDailyTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  await tour.getByRole("button", { name: /continue/i }).click();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();
  await tour.getByRole("button", { name: /^next$/i }).click(); // past kit
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();

  // Scroll to a chosen offset; the tour must leave it there (older code yanked the
  // page back to the target on every scroll event).
  const maxScroll = await page.evaluate(
    () => document.documentElement.scrollHeight - window.innerHeight
  );
  const want = Math.min(300, Math.max(0, maxScroll));
  await page.evaluate((y) => window.scrollTo(0, y), want);
  await page.waitForTimeout(300);
  const got = await page.evaluate(() => window.scrollY);
  expect(Math.abs(got - want)).toBeLessThan(8);
});
