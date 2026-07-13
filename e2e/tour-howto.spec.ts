import { test, expect } from "@playwright/test";

// Behavioral validation of the guided "How to play" tutorial spread across
// practice levels 1–4 (bare bones → two sounds → forced isolation → faster +
// phone layout). Runs on all viewport projects so callout placement cannot
// block controls.

type Page = import("@playwright/test").Page;
type TestInfo = import("@playwright/test").TestInfo;

/** Phone project matches the 640px mobile-layout breakpoint in HowToPlayTour. */
function isPhone(testInfo: TestInfo) {
  return testInfo.project.name === "phone";
}

/** How-to L1–L3 on phone force horizontal scroll (one timeline), not auto-wrap 8+8. */
async function expectPhoneTourScrollGrid(page: Page) {
  const wrap = page.locator('[data-tour="grid-body"]').or(page.locator(".grid-wrap").first());
  await expect(wrap).toHaveClass(/grid-wrap--scroll/);
  await expect(page.locator(".grid--wrap-8")).toHaveCount(0);
}

function l1StepCount() {
  return 5;
}

function l2StepCount() {
  return 2;
}

function l3StepCount() {
  return 4;
}

function l4StepCount(testInfo: TestInfo) {
  // Phone: intro + layout toggle. Desktop: intro only (Got it — no Match it).
  return isPhone(testInfo) ? 2 : 1;
}

/** Launch the guided tutorial from the Home menu's prominent How-to-play button. */
async function openGuidedTour(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /how to play/i }).click();
  await expect(page.getByRole("dialog", { name: /how to play/i })).toBeVisible();
}

/** Real (interactive) grid cells — spacers are aria-hidden divs without data-step. */
const realCells = (page: Page) => page.locator('[data-tour="grid"] button.cell');

/** Tour Next uses aria-disabled (not native disabled) so gated clicks still fire.
 *  Step 1 labels the primary as Continue; later steps use Next / Check it. */
async function expectNextGated(tour: ReturnType<Page["getByRole"]>) {
  await expect(
    tour.getByRole("button", { name: /^(continue|next|check it)$/i })
  ).toHaveAttribute("aria-disabled", "true");
}

async function expectNextOpen(tour: ReturnType<Page["getByRole"]>) {
  const btn = tour.getByRole("button", { name: /^(continue|next|check it)$/i });
  await expect(btn).not.toHaveAttribute("aria-disabled", "true");
}

/** Walk guided L1 up to (and including) clearing the place/remove gate → Hear yours. */
async function advanceL1ToHearYours(
  page: Page,
  tour: ReturnType<Page["getByRole"]>
) {
  await tour.getByRole("button", { name: /continue/i }).click(); // Welcome → Hear the beat
  await page.getByRole("button", { name: /play the beat/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click(); // → Place & remove
  await expect(tour.getByRole("heading", { name: /place & remove/i })).toBeVisible();
  // Place gate needs three shapes (matches the 3-Boom L1 target density).
  await realCells(page).nth(0).click();
  await realCells(page).nth(1).click();
  await realCells(page).nth(2).click();
  await tour.getByRole("button", { name: /^next$/i }).click(); // → Hear yours
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
}

/** Tap a grid cell via pointer events — Cell toggles on pointerup (not click), and
 *  Playwright's force-click can still lose to the tour callout hit-test on phone. */
async function tapCell(page: Page, sound: string, step: number) {
  const cell = page.locator(`button.cell[data-sound="${sound}"][data-step="${step}"]`);
  await cell.evaluate((el) => {
    const down = new PointerEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: "touch",
      clientX: 0,
      clientY: 0,
      button: 0,
    });
    const up = new PointerEvent("pointerup", {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: "touch",
      clientX: 0,
      clientY: 0,
      button: 0,
    });
    el.dispatchEvent(down);
    el.dispatchEvent(up);
  });
}

/** Hand-authored L1 target: bass on steps 0, 2, and 3 (last cell). */
async function fillLevel1Target(page: Page) {
  const cells = page.locator('[data-tour="grid"] button.cell');
  for (let i = 0; i < await cells.count(); i++) {
    const cell = cells.nth(i);
    if (await cell.evaluate((el) => el.classList.contains("cell--on"))) {
      const sound = await cell.getAttribute("data-sound");
      const step = Number(await cell.getAttribute("data-step"));
      if (sound) await tapCell(page, sound, step);
    }
  }
  await tapCell(page, "bass", 0);
  await tapCell(page, "bass", 2);
  await tapCell(page, "bass", 3);
}

/** Hand-authored L2 target: bass@0,2 / snare@1,3 — no overlap. */
async function fillLevel2Target(page: Page) {
  await tapCell(page, "bass", 0);
  await tapCell(page, "bass", 2);
  await tapCell(page, "snare", 1);
  await tapCell(page, "snare", 3);
}

/** Hand-authored L3 target: bass@0,2,3 / snare@1,3 (overlap at step 3). */
async function fillLevel3Target(page: Page) {
  await tapCell(page, "bass", 0);
  await tapCell(page, "bass", 2);
  await tapCell(page, "bass", 3);
  await tapCell(page, "snare", 1);
  await tapCell(page, "snare", 3);
}

/** Enter practice building on a given level (skips intro when resuming). */
async function enterPracticeLevel(page: Page, level: number) {
  await page.goto("/#/practice");
  const start = page.getByRole("button", { name: /^start/i });
  if (await start.isVisible()) await start.click();
  if (level !== 1) {
    await page.locator(`[data-level="${level}"]`).click();
  }
}

test("how to play launches the guided level-1 tutorial", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });
  const total = l1StepCount();

  await expect(tour.getByText(`1 / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /welcome/i })).toBeVisible();
  // Kit palette, isolation, and layout toggle stay hidden on bare-bones L1.
  await expect(page.locator('[data-tour="palette"]')).toHaveCount(0);
  await expect(page.locator(".peek-pips")).toHaveCount(0);
  await expect(page.locator('[data-tour="grid-layout-toggle"]')).toHaveCount(0);
  // Phone L1–L3 how-to: scrollable 16-slot bar (not stacked halves).
  if (isPhone(testInfo)) {
    await expect(page.locator('[data-tour="grid-body"]')).toHaveAttribute(
      "data-phone-layout",
      "scroll"
    );
    await expectPhoneTourScrollGrid(page);
  }
  await tour.getByRole("button", { name: /continue/i }).click();

  // Hear the beat — forced play, pulsing target + arrow.
  await expect(tour.getByText(`2 / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await expect(page.locator('[data-tour="play-target"]')).toHaveClass(/tour-target--active/);
  await expect(page.locator(".tour-arrow")).toBeVisible();
  await expectNextGated(tour);
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expectNextOpen(tour);
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Place & remove — Next gated until three placements.
  await expect(tour.getByText(`3 / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /place & remove/i })).toBeVisible();
  await expectNextGated(tour);
  await realCells(page).nth(0).click();
  await realCells(page).nth(1).click();
  await realCells(page).nth(2).click();
  await expectNextOpen(tour);
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Hear yours.
  await expect(tour.getByText(`4 / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
  await expectNextGated(tour);
  await page.getByRole("button", { name: /play yours/i }).click();
  await expectNextOpen(tour);
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Match it: Submit Next stays gated until 100%; disabled click pops the tip.
  await expect(tour.getByText(`${total} / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /got it/i })).toBeHidden();
  await expectNextGated(tour);
  await tour.getByRole("button", { name: /check it/i }).click({ force: true });
  await expect(page.locator(".howto__gate-tip")).toHaveText(/get 100% to continue/i);
});

test("level 1 → 2 → 3 → 4 chain, then L5 has no auto-overlay", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  // --- L1 ---
  if (isPhone(testInfo)) await expectPhoneTourScrollGrid(page);
  await advanceL1ToHearYours(page, tour);
  await page.getByRole("button", { name: /play yours/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await fillLevel1Target(page);
  await expectNextOpen(tour);
  await tour.getByRole("button", { name: /check it/i }).click();
  await expect(tour).toBeHidden();
  await page.getByRole("button", { name: /^next ▸$/i }).click();

  // --- L2: two sounds, still no kit palette / isolation / layout button ---
  await expect(tour.getByText(`1 / ${l2StepCount()}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /two sounds now/i })).toBeVisible();
  await expect(page.locator('[data-tour="palette"]')).toHaveCount(0);
  await expect(page.locator(".peek-pips")).toHaveCount(0);
  await expect(page.locator('[data-tour="grid-layout-toggle"]')).toHaveCount(0);
  if (isPhone(testInfo)) await expectPhoneTourScrollGrid(page);
  await tour.getByRole("button", { name: /continue/i }).click();
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await fillLevel2Target(page);
  await expectNextOpen(tour);
  await tour.getByRole("button", { name: /check it/i }).click();
  await expect(tour).toBeHidden();
  await page.getByRole("button", { name: /^next ▸$/i }).click();

  // --- L3: forced isolation (hear overlap → Boom focus → clear focus → Match it) ---
  await expect(tour.getByText(`1 / ${l3StepCount()}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /two on one step/i })).toBeVisible();
  await expect(page.locator('[data-tour="palette"]')).toBeVisible();
  if (isPhone(testInfo)) await expectPhoneTourScrollGrid(page);
  await expect(page.locator('[data-step="3"]').first()).toHaveClass(/tour-target--active/);
  await expect(page.locator('[data-tour="play-target"]')).toHaveClass(/tour-target--active/);
  await expect(page.locator(".tour-arrow")).toBeVisible();
  await expect(page.locator(".peek-pips")).toBeVisible();
  await expectNextGated(tour);
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expectNextOpen(tour);
  await tour.getByRole("button", { name: /^(continue|next)$/i }).click();
  await expect(tour.getByRole("heading", { name: /isolate a layer/i })).toBeVisible();
  await expectNextGated(tour);
  await page.locator('[data-tour="palette"] [data-sound="bass"]').click();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect(tour.getByText(/only the booms/i)).toBeVisible();
  await expectNextOpen(tour);
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /clear the focus/i })).toBeVisible();
  await expectNextGated(tour);
  await page.locator('[data-tour="palette"] [data-sound="bass"]').click();
  await expect(tour.getByText(/focus cleared/i)).toBeVisible();
  await expectNextOpen(tour);
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await fillLevel3Target(page);
  await expectNextOpen(tour);
  await tour.getByRole("button", { name: /check it/i }).click();
  await expect(tour).toBeHidden();
  await page.getByRole("button", { name: /^next ▸$/i }).click();

  // --- L4: getting faster (+ phone layout toggle); no Match it — free after Got it ---
  const l4Total = l4StepCount(testInfo);
  await expect(tour.getByText(`1 / ${l4Total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /picking up speed/i })).toBeVisible();
  if (isPhone(testInfo)) {
    await tour.getByRole("button", { name: /continue/i }).click();
    await expect(page.locator('[data-tour="grid-layout-toggle"]')).toBeVisible();
    await expect(tour.getByRole("heading", { name: /see the whole grid/i })).toBeVisible();
    // Last step uses Got it (native disabled until wrap is tapped).
    await expect(tour.getByRole("button", { name: /got it/i })).toBeDisabled();
    await page.locator('[data-tour="grid-layout-toggle"]').click({ force: true });
    await expect(tour.getByText(/stacked view/i)).toBeVisible();
    await expect(tour.getByRole("button", { name: /got it/i })).toBeEnabled();
    await tour.getByRole("button", { name: /got it/i }).click();
  } else {
    // Desktop L4 is intro-only — Got it frees them (no layout toggle / Match it).
    await expect(page.locator('[data-tour="grid-layout-toggle"]')).toHaveCount(0);
    await tour.getByRole("button", { name: /got it/i }).click();
  }
  await expect(tour).toBeHidden();

  // --- L5: no auto-guided overlay ---
  await page.locator('[data-level="5"]').click();
  await expect(page.getByRole("dialog", { name: /how to play/i })).toBeHidden();
  await page.getByRole("button", { name: /how to play/i }).click();
  // Manual help on L5+ opens the generic (non-guided) tour.
  await expect(tour.getByRole("heading", { name: /your goal/i })).toBeVisible();
});

test("practice level 2 how to play opens the bare-bones two-sound tour", async ({
  page,
}) => {
  await enterPracticeLevel(page, 2);
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour.getByRole("heading", { name: /two sounds now/i })).toBeVisible();
  await expect(page.locator('[data-level="2"]')).toBeVisible();
  await expect(page.locator('[data-tour="palette"]')).toHaveCount(0);
  await expect(page.locator(".peek-pips")).toHaveCount(0);
});

test("practice level 3 how to play opens the forced-isolation tour", async ({
  page,
}) => {
  await enterPracticeLevel(page, 3);
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour.getByRole("heading", { name: /two on one step/i })).toBeVisible();
  await expect(page.locator('[data-step="3"]').first()).toHaveClass(/tour-target--active/);
  await expect(page.locator(".peek-pips")).toBeVisible();
});

test("practice level 5+ how to play opens generic tour without resetting level", async ({
  page,
}) => {
  await enterPracticeLevel(page, 5);
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour.getByRole("heading", { name: /your goal/i })).toBeVisible();
  await expect(page.locator('[data-level="5"]')).toBeVisible();
});

test("non-highlighted controls are inert — scrim blocks all but the lit target", async ({
  page,
}) => {
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await tour.getByRole("button", { name: /continue/i }).click();
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await expect(page.locator('[data-tour="play-target"]')).toHaveClass(
    /tour-target--active/
  );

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

  expect(await topAt(/play the beat/i)).toBe("reachable");
  expect(await topAt(/play yours/i)).not.toBe("reachable");
  expect(await topAt(/check it/i)).not.toBe("reachable");

  await expect(
    page.getByRole("button", { name: /play yours/i }).click({ timeout: 1000 })
  ).rejects.toThrow();
  await expect(tour.getByText(`2 / ${l1StepCount()}`)).toBeVisible();
});

test("hear yours step unlocks after place & remove requirement is met", async ({
  page,
}) => {
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await advanceL1ToHearYours(page, tour);

  await expect(tour.getByText(/press play yours/i)).toBeVisible();
  await page.getByRole("button", { name: /play yours/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
});

test("place & remove step lets the player scroll freely — no snap-back", async ({
  page,
}) => {
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  await tour.getByRole("button", { name: /continue/i }).click();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /place & remove/i })).toBeVisible();

  const maxScroll = await page.evaluate(
    () => document.documentElement.scrollHeight - window.innerHeight
  );
  const want = Math.min(300, Math.max(0, maxScroll));
  await page.evaluate((y) => window.scrollTo(0, y), want);
  await page.waitForTimeout(300);
  const got = await page.evaluate(() => window.scrollY);
  expect(Math.abs(got - want)).toBeLessThan(8);
});

test("clearing the last practice level points the player to the Daily", async ({
  page,
}) => {
  await page.goto("/#/practice");
  await page.getByRole("button", { name: /^start/i }).click();

  await page.locator('[data-level="6"]').click();
  await realCells(page).first().click();
  await page.getByRole("button", { name: /check it/i }).click();

  const daily = page.getByRole("button", { name: /play the daily puzzle/i });
  await expect(daily).toBeVisible();
  await daily.click();
  await expect(page).toHaveURL(/#\/daily/);
});

test("daily 'isolate a layer' link still opens the in-place focus tour", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: /daily puzzle/i }).click();

  await realCells(page).first().click();
  await page.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("button", { name: /isolating a layer/i }).click();

  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour).toBeVisible();
  await expect(tour.getByRole("heading", { name: /focus a layer/i })).toBeVisible();
});

test("level 1 unlocks submit only once the grid matches the target", async ({
  page,
}) => {
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  await advanceL1ToHearYours(page, tour);
  await page.getByRole("button", { name: /play yours/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await expectNextGated(tour);
  await tour.getByRole("button", { name: /check it/i }).click({ force: true });
  await expect(page.locator(".howto__gate-tip")).toBeVisible();

  await fillLevel1Target(page);
  await expect(tour.getByText(/press.*check it/i)).toBeVisible();
  await expectNextOpen(tour);
  await tour.getByRole("button", { name: /check it/i }).click();
  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
});

test("retry after a guided submit does not restart the tour", async ({ page }) => {
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  await advanceL1ToHearYours(page, tour);
  await page.getByRole("button", { name: /play yours/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await fillLevel1Target(page);
  await tour.getByRole("button", { name: /check it/i }).click();
  await expect(tour).toBeHidden();

  await page.getByRole("button", { name: /^retry$/i }).click();
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
  await expect(tour).toBeHidden();
  await expect(realCells(page).nth(0)).toHaveClass(/cell--on/);
});

test("phone forced steps scroll target into view and callout stays clear", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(testInfo));
  test.setTimeout(60_000);
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await tour.getByRole("button", { name: /continue/i }).click();
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();

  const hit = await page.evaluate(() => {
    const btn = document.querySelector('[data-tour="play-target"]') as HTMLElement | null;
    const callout = document.querySelector(".tour-callout");
    if (!btn || !callout) return "missing";
    const r = btn.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!el) return "none";
    if (el === btn || btn.contains(el)) return "reachable";
    if (el.closest(".tour-callout")) return "blocked";
    if (el.classList.contains("tour-scrim")) return "blocked";
    return "other";
  });
  expect(hit).toBe("reachable");
  await expect(page.locator(".tour-arrow")).toBeVisible();
});
