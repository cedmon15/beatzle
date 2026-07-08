import { test, expect } from "@playwright/test";

// Behavioral validation of the guided "How to play" tutorial. "How to play" now
// routes into a scripted run of Practice levels 1 (basics + slow-unlock) and 2
// (layer isolation on the Boom/Crack overlap). Runs on all viewport projects so
// callout placement cannot block controls.

type Page = import("@playwright/test").Page;
type TestInfo = import("@playwright/test").TestInfo;

/** Phone project matches the 640px mobile-layout breakpoint in HowToPlayTour. */
function isPhone(testInfo: TestInfo) {
  return testInfo.project.name === "phone";
}

function l1StepCount() {
  return 7;
}

function l2IntroStepCount(testInfo: TestInfo) {
  return isPhone(testInfo) ? 5 : 4;
}

/** Launch the guided tutorial from the Home menu's prominent How-to-play button. */
async function openGuidedTour(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /how to play/i }).click();
  await expect(page.getByRole("dialog", { name: /how to play/i })).toBeVisible();
}

/** Real (interactive) grid cells — spacers are aria-hidden divs without data-step. */
const realCells = (page: Page) => page.locator('[data-tour="grid"] button.cell');

/** Advance past the phone-only scroll-view step on level-2 intro (before Loop it). */
async function advancePastL2ScrollViewIfPhone(
  page: Page,
  tour: ReturnType<Page["getByRole"]>,
  testInfo: TestInfo
) {
  if (!isPhone(testInfo)) return;
  await expect(tour.getByRole("heading", { name: /see the whole grid/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();
  await page.locator('[data-tour="grid-layout-toggle"]').click();
  await expect(tour.getByText(/stacked view/i)).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeEnabled();
  await tour.getByRole("button", { name: /^next$/i }).click();
}

/** Walk the guided level-1 steps up to (and including) clearing the placement gate. */
async function advanceL1ToHearYours(
  page: Page,
  tour: ReturnType<Page["getByRole"]>,
  testInfo: TestInfo
) {
  await tour.getByRole("button", { name: /continue/i }).click(); // 1 → 2
  await page.getByRole("button", { name: /play the beat/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click(); // 2 → 3
  await page.locator('[data-tour="grid-label"]').first().click();
  await tour.getByRole("button", { name: /^next$/i }).click(); // 3 → 4
  // Current L1 step-4 contract: Next unlocks only after exactly two placements.
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();
  await realCells(page).nth(0).click();
  await realCells(page).nth(1).click();
  await tour.getByRole("button", { name: /^next$/i }).click(); // tap to place → slow
  await tour.getByRole("button", { name: /^next$/i }).click(); // slow → hear yours
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
}

/** Level-2 intro: two sounds → scroll view (phone) → loop → beat marker → your turn. */
async function advanceL2Intro(
  page: Page,
  tour: ReturnType<Page["getByRole"]>,
  testInfo: TestInfo
) {
  await expect(tour.getByRole("heading", { name: /two sounds now/i })).toBeVisible();
  await tour.getByRole("button", { name: /continue/i }).click();
  await advancePastL2ScrollViewIfPhone(page, tour, testInfo);
  await expect(tour.getByRole("heading", { name: /loop it/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();
  await page.locator('[data-tour="loop"]').click();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeEnabled();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /looping the beat/i })).toBeVisible();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /your turn/i })).toBeVisible();
  await tour.getByRole("button", { name: /got it/i }).click();
}

/** Complete the post-submit isolation lesson (preamble → arm → play → Got it). */
async function completeL2Isolation(
  page: Page,
  tour: ReturnType<Page["getByRole"]>
) {
  // Preamble is step 1 — the footer shows Continue, not Next.
  await tour.getByRole("button", { name: /continue|next/i }).click();
  await expect(tour.getByRole("heading", { name: /isolate a layer/i })).toBeVisible();
  await page.locator('[data-tour="palette"] [data-sound="bass"]').click();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect(tour.getByText(/only the booms/i)).toBeVisible();
  await expect(tour.getByRole("button", { name: /got it/i })).toBeEnabled();
  await tour.getByRole("button", { name: /got it/i }).click();
}

/** Deterministic level-2 target: bass @ 0,3 and snare @ 1,3 (row-major cells). */
async function fillLevel2Target(page: Page) {
  const cells = realCells(page);
  await cells.nth(0).click();
  await cells.nth(3).click();
  await cells.nth(5).click();
  await cells.nth(7).click();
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

test("how to play launches the guided level-1 tutorial", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });
  const total = l1StepCount();

  // Level 1 is single-sound: 7 steps on all viewports.
  await expect(tour.getByText(`1 / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /welcome/i })).toBeVisible();
  await tour.getByRole("button", { name: /continue/i }).click();

  // Step 2 — play target, then Next (can replay before advancing).
  await expect(tour.getByText(`2 / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect(tour.getByText(/wait for it to finish|press stop/i)).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeEnabled();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Step 3 — preview via the row label (Next gated until tap).
  await expect(tour.getByText(`3 / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /hear the sound/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();
  await page.locator('[data-tour="grid-label"]').first().click();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeEnabled();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Step 4 — tap to place.
  await expect(tour.getByText(`4 / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();
  // L1 step-4 contract: placing 2 shapes only unlocks Next; it never auto-advances.
  await realCells(page).nth(0).click();
  await realCells(page).nth(1).click();
  await expect(tour.getByText(`4 / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeEnabled();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Slow-unlock explainer — step 5.
  await expect(tour.getByText(`5 / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /start you slow/i })).toBeVisible();
  await expect(tour.getByText(/spaced-out notes/i)).toBeVisible();
  await expect(tour.getByText(/unlock as you go/i)).toBeVisible();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Hear yours — gated: place 2 shapes, then play yours and stop.
  await expect(tour.getByText(`6 / ${total}`)).toBeVisible();
  // Step 4 now already placed two shapes, so Hear-yours opens directly unlocked for placement.
  await expect(tour.getByText(/press play yours to compare/i)).toBeVisible();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeEnabled();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Match it: with only 2 of 4 shapes down, submit stays locked behind the scrim.
  await expect(tour.getByText(`${total} / ${total}`)).toBeVisible();
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await expect(tour.getByText(/missing.*2 shapes/i)).toBeVisible();
  await expect(tour.getByRole("button", { name: /got it/i })).toBeHidden();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeHidden();
  // Submit is inert until the grid matches — clicking Check is blocked by the scrim.
  await expect(
    page.getByRole("button", { name: /check it/i }).click({ timeout: 1000 })
  ).rejects.toThrow();
});

test("level 1 → level 2 bridge: free build then isolation after submit", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  await advanceL1ToHearYours(page, tour, testInfo);
  // Helper already satisfies step-4 placement gate, so Hear-yours is ready.
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Match it: fill the remaining gaps so the grid matches, which unlocks submit.
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await realCells(page).nth(2).click();
  await realCells(page).nth(3).click();
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(tour).toBeHidden();

  // Result modal's Next ▸ advances to level 2 and the intro overlay resumes there.
  await page.getByRole("button", { name: /^next ▸$/i }).click();
  await expect(tour.getByText(`1 / ${l2IntroStepCount(testInfo)}`)).toBeVisible();
  await advanceL2Intro(page, tour, testInfo);
  await expect(tour).toBeHidden();

  // Free build — imperfect submit triggers the missed isolation lesson.
  await realCells(page).nth(0).click();
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(tour.getByRole("heading", { name: /catch what you missed/i })).toBeVisible();
  await expect(tour.getByText(/same step/i)).toBeVisible();
  await completeL2Isolation(page, tour);
  await expect(tour).toBeHidden();
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
});

test("level 2 intro end unlocks loop toggle for free build", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await enterPracticeLevel(page, 2);
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await advanceL2Intro(page, tour, testInfo);
  const loopBtn = page.locator('[data-tour="loop"]');
  await expect(loopBtn).toHaveAttribute("aria-pressed", "true");
  await expect(loopBtn).toBeEnabled();
  await loopBtn.click();
  await expect(loopBtn).toHaveAttribute("aria-pressed", "false");
});

test("level 2 perfect submit without peek shows pro-tip isolation lesson", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await enterPracticeLevel(page, 2);
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await advanceL2Intro(page, tour, testInfo);
  await fillLevel2Target(page);
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(tour.getByRole("heading", { name: /focus a layer/i })).toBeVisible();
  await expect(tour.getByText(/perfect match/i)).toBeVisible();
  await completeL2Isolation(page, tour);
  await expect(tour).toBeHidden();
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
});

test("level 2 loop stays locked during intro after turning it on", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await enterPracticeLevel(page, 2);
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await tour.getByRole("button", { name: /continue/i }).click();
  await advancePastL2ScrollViewIfPhone(page, tour, testInfo);
  const loopBtn = page.locator('[data-tour="loop"]');
  await loopBtn.click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /looping the beat/i })).toBeVisible();
  await expect(loopBtn).toBeDisabled();
});

test("practice level 2 how to play opens the level-2 tutorial", async ({ page }) => {
  await enterPracticeLevel(page, 2);
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour.getByRole("heading", { name: /two sounds now/i })).toBeVisible();
  await expect(page.locator('[data-level="2"]')).toBeVisible();
});

test("level 2 looping the beat keeps play the beat reachable on phone", async ({
  page,
}, testInfo) => {
  test.skip(!isPhone(testInfo));
  await enterPracticeLevel(page, 2);
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await tour.getByRole("button", { name: /continue/i }).click();
  await advancePastL2ScrollViewIfPhone(page, tour, testInfo);
  await page.locator('[data-tour="loop"]').click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /looping the beat/i })).toBeVisible();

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
      if (el.closest(".tour-callout")) return "blocked";
      if (el.classList.contains("tour-scrim")) return "blocked";
      return "other";
    }, label.source);

  expect(await topAt(/play the beat/i)).toBe("reachable");

  const arrowAnchoredOnColumn = await page.evaluate(() => {
    const arrow = document.querySelector(".tour-arrow");
    const cells = [...document.querySelectorAll('[data-step="0"]')];
    const callout = document.querySelector(".tour-callout");
    if (!arrow || cells.length === 0 || !callout) return false;
    const ar = arrow.getBoundingClientRect();
    const cor = callout.getBoundingClientRect();
    let top = Infinity;
    let bottom = -Infinity;
    for (const cell of cells) {
      const r = cell.getBoundingClientRect();
      top = Math.min(top, r.top);
      bottom = Math.max(bottom, r.bottom);
    }
    const distToColumn = Math.min(
      Math.abs(ar.top - top),
      Math.abs(ar.bottom - bottom),
      Math.abs(ar.top + ar.height / 2 - (top + bottom) / 2)
    );
    const distToCallout = Math.abs(ar.top + ar.height / 2 - cor.top);
    return distToColumn < distToCallout && ar.bottom <= cor.top + 4;
  });
  expect(arrowAnchoredOnColumn).toBe(true);
});

test("level 2 loop tutorial waits for the player to turn loop on", async ({ page }, testInfo) => {
  await enterPracticeLevel(page, 2);
  const loopBtn = page.locator('[data-tour="loop"]');
  await expect(loopBtn).toHaveAttribute("aria-pressed", "false");

  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await tour.getByRole("button", { name: /continue/i }).click();
  await advancePastL2ScrollViewIfPhone(page, tour, testInfo);
  await expect(tour.getByRole("heading", { name: /loop it/i })).toBeVisible();
  await expect(loopBtn).toHaveAttribute("aria-pressed", "false");
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();

  await loopBtn.click();
  await expect(loopBtn).toHaveClass(/loop-btn--on/);
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeEnabled();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /looping the beat/i })).toBeVisible();
  // Loop-marker column cells must stay spotlit after blockGridPlacement disables them.
  await expect(page.locator('[data-step="0"]').first()).toHaveClass(/tour-target--active/);
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeDisabled();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect(tour.getByRole("button", { name: /^next$/i })).toBeEnabled();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /your turn/i })).toBeVisible();
});

test("level 3+ how to play opens generic tour without resetting level", async ({
  page,
}) => {
  await enterPracticeLevel(page, 3);
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour.getByRole("heading", { name: /your goal/i })).toBeVisible();
  await expect(page.locator('[data-level="3"]')).toBeVisible();
});

test("non-highlighted controls are inert — scrim blocks all but the lit target", async ({
  page,
}, testInfo) => {
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await tour.getByRole("button", { name: /continue/i }).click();
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await expect(page.locator('[data-tour="play-target"]')).toHaveClass(
    /tour-target--active/
  );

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

  expect(await topAt(/play the beat/i)).toBe("reachable");
  expect(await topAt(/play yours/i)).not.toBe("reachable");
  expect(await topAt(/check it/i)).not.toBe("reachable");

  // Clicking the blocked control is intercepted by the scrim, so the tour stays put.
  await expect(
    page.getByRole("button", { name: /play yours/i }).click({ timeout: 1000 })
  ).rejects.toThrow();
  await expect(tour.getByText(`2 / ${l1StepCount()}`)).toBeVisible();
});

test("hear yours step unlocks after tap-to-place requirement is met", async ({
  page,
}, testInfo) => {
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await advanceL1ToHearYours(page, tour, testInfo);

  // Step-4 now enforces the two-shape requirement; Hear-yours should already be unlocked.
  await expect(tour.getByText(/press play yours to compare/i)).toBeVisible();
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
});

test("tap-to-place step lets the player scroll freely — no snap-back", async ({
  page,
}, testInfo) => {
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  await tour.getByRole("button", { name: /continue/i }).click();
  await page.getByRole("button", { name: /play the beat/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click(); // 2 → 3
  await page.locator('[data-tour="grid-label"]').first().click();
  await tour.getByRole("button", { name: /^next$/i }).click(); // 3 → tap to place
  await expect(tour.getByRole("heading", { name: /tap to place/i })).toBeVisible();

  // Scroll to a chosen offset; the tour must leave it there.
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

  // Jump to the last practice level via the header picker (all levels selectable).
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

  // Submit a (non-perfect) first attempt to surface the inline feedback link.
  await realCells(page).first().click();
  await page.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("button", { name: /isolating a layer/i }).click();

  // In-place tour opens directly on the "Focus a layer" step (daily context).
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour).toBeVisible();
  await expect(tour.getByRole("heading", { name: /focus a layer/i })).toBeVisible();
});

test("level 1 unlocks submit only once the grid matches the target", async ({
  page,
}, testInfo) => {
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  await advanceL1ToHearYours(page, tour, testInfo);
  // Helper leaves level 1 at exactly two hits, so Match-it should still block submit.
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await expect(tour.getByText(/doesn.t sound quite right/i)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /check it/i }).click({ timeout: 1000 })
  ).rejects.toThrow();

  // Complete the beat (all four hits) → the gate copy clears and Check unlocks.
  await realCells(page).nth(2).click();
  await realCells(page).nth(3).click();
  await expect(tour.getByText(/press.*check it/i)).toBeVisible();
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
});

test("retry after a guided submit does not restart the tour", async ({ page }, testInfo) => {
  await openGuidedTour(page);
  const tour = page.getByRole("dialog", { name: /how to play/i });

  // Match the level-1 beat fully (the only way to submit during the tour), check it.
  await advanceL1ToHearYours(page, tour, testInfo);
  // Step-4 placements are already present when entering Hear-yours.
  await page.getByRole("button", { name: /play yours/i }).click();
  await page.getByRole("button", { name: /stop/i }).first().click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /match it/i })).toBeVisible();
  await realCells(page).nth(2).click();
  await realCells(page).nth(3).click();
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(tour).toBeHidden();

  // Retry returns to the editable grid WITHOUT replaying the walkthrough.
  await page.getByRole("button", { name: /^retry$/i }).click();
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();
  await expect(tour).toBeHidden();
  // The previously placed shapes are still on the grid (retry keeps them).
  await expect(realCells(page).nth(0)).toHaveClass(/cell--on/);
});
