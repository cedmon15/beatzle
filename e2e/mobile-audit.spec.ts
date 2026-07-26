import { test, expect } from "@playwright/test";
import { startPracticeBuilding, expectBuildingGrid } from "./helpers";

// Mobile layout audit: programmatic checks for step-grid regressions (label/cell
// overlap, row alignment, horizontal overflow). Runs on the phone project only.
test.describe("mobile step grid audit", () => {
  // Reduced motion is not cosmetic here: the load-time swipe hint animates the
  // scroll row's scrollLeft 600ms after it enters scroll mode (Grid.tsx
  // scheduleSwipeHint), and a cell tap that lands mid-bounce slides out from
  // under the pointer and never toggles. prefersReducedMotion() short-circuits
  // the hint, same as every bench-*.spec.ts does.
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== "phone",
      "phone-only layout audit",
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  async function openPracticeGrid(page: import("@playwright/test").Page) {
    await startPracticeBuilding(page);
    await expectBuildingGrid(page);
  }

  /** Layout metrics shared by the fit + wrap audit cases. */
  async function readGridMetrics(wrap: import("@playwright/test").Locator) {
    return wrap.evaluate((el) => {
      const overflow = el.scrollWidth - el.clientWidth;
      const hasScrollClass = el.classList.contains("grid-wrap--scroll");
      const grid = el.querySelector(".grid");
      const hasWrapClass = grid?.classList.contains("grid--wrap-8") ?? false;

      const row = el.querySelector(".grid__row");
      const label = row?.querySelector(".grid__label");
      const firstCell = row?.querySelector(".cell");
      const labelRect = label?.getBoundingClientRect();
      const cellRect = firstCell?.getBoundingClientRect();

      const labelOverlapsCell =
        !!labelRect &&
        !!cellRect &&
        labelRect.right > cellRect.left + 2 &&
        labelRect.bottom > cellRect.top &&
        labelRect.top < cellRect.bottom;

      const labelCenterY = labelRect
        ? (labelRect.top + labelRect.bottom) / 2
        : 0;
      const cellCenterY = cellRect ? (cellRect.top + cellRect.bottom) / 2 : 0;
      const rowAlignDelta = Math.abs(labelCenterY - cellCenterY);

      return {
        overflow,
        scrollLeft: el.scrollLeft,
        hasScrollClass,
        hasWrapClass,
        labelOverlapsCell,
        rowAlignDelta,
        labelRight: labelRect?.right ?? 0,
        cellLeft: cellRect?.left ?? 0,
        cellGap: (cellRect?.left ?? 0) - (labelRect?.right ?? 0),
      };
    });
  }

  test("4-step practice grid fits with aligned labels and no overlap", async ({
    page,
  }) => {
    await openPracticeGrid(page);

    const wrap = page.locator(".grid-wrap").first();
    await expect(wrap).toBeVisible();
    const metrics = await readGridMetrics(wrap);

    expect(
      metrics.overflow,
      "scroll mode uses larger cells so the 16-slot bar may extend past the viewport",
    ).toBeGreaterThan(0);
    expect(metrics.scrollLeft, "grid should start at the first step").toBe(0);
    expect(
      metrics.hasScrollClass,
      "phone scroll mode keeps sticky labels even when the lane fits",
    ).toBe(true);
    expect(metrics.hasWrapClass, "4-step grid should stay in one row").toBe(false);
    expect(
      metrics.labelOverlapsCell,
      "instrument label should not cover the first step cell",
    ).toBe(false);
    expect(
      metrics.rowAlignDelta,
      "label icon should be vertically centered with its step row",
    ).toBeLessThan(2);
    expect(metrics.cellGap, "label should sit left of the first cell").toBeGreaterThan(0);

    await page.screenshot({
      path: "e2e/screenshots/phone-audit-4-step.png",
      fullPage: true,
    });
  });

  test("16-step grid scrolls horizontally by default with aligned labels", async ({
    page,
  }) => {
    await openPracticeGrid(page);

    for (let i = 0; i < 5; i++) {
      await page.getByRole("button", { name: /step/i }).first().click();
      await page.getByRole("button", { name: /check it/i }).click();
      const next = page.getByRole("button", { name: /^next/i });
      await next.scrollIntoViewIfNeeded();
      await next.click();
    }

    const wrap = page.locator(".grid-wrap").first();
    await expect(wrap).toBeVisible();
    const metrics = await readGridMetrics(wrap);

    expect(
      metrics.overflow,
      "16-step grid should extend past the viewport in scroll mode",
    ).toBeGreaterThan(28);
    expect(metrics.scrollLeft).toBe(0);
    expect(metrics.labelOverlapsCell).toBe(false);
    expect(metrics.rowAlignDelta).toBeLessThan(2);
    expect(metrics.cellGap).toBeGreaterThan(0);
    expect(
      metrics.hasWrapClass,
      "16-step grid should stay in one row by default",
    ).toBe(false);
    expect(
      metrics.hasScrollClass,
      "horizontal scroll mode should enable sticky labels",
    ).toBe(true);

    await page.screenshot({
      path: "e2e/screenshots/phone-audit-16-step.png",
      fullPage: true,
    });
  });

  test("layout toggle switches 16-step grid to stacked 8+8", async ({ page }) => {
    await openPracticeGrid(page);

    for (let i = 0; i < 5; i++) {
      await page.getByRole("button", { name: /step/i }).first().click();
      await page.getByRole("button", { name: /check it/i }).click();
      const next = page.getByRole("button", { name: /^next/i });
      await next.scrollIntoViewIfNeeded();
      await next.click();
    }

    await page.getByRole("button", { name: /horizontal grid/i }).click();

    const wrap = page.locator(".grid-wrap").first();
    const metrics = await readGridMetrics(wrap);

    expect(
      metrics.overflow,
      "stacked grid should not horizontally overflow on phone",
    ).toBeLessThanOrEqual(28);
    expect(metrics.hasWrapClass, "toggle should stack as 8+8").toBe(true);
    expect(metrics.hasScrollClass, "scroll class should clear when stacked").toBe(false);

    const halfAlign = await wrap.evaluate((el) => {
      const halves = el.querySelectorAll(".grid__half");
      if (halves.length < 2) return { delta: 0, ok: false };
      const topCell = halves[0].querySelector(".cell")?.getBoundingClientRect();
      const bottomCell = halves[1].querySelector(".cell")?.getBoundingClientRect();
      if (!topCell || !bottomCell) return { delta: 0, ok: false };
      return { delta: Math.abs(topCell.left - bottomCell.left), ok: true };
    });
    expect(halfAlign.ok, "wrapped grid should render two halves").toBe(true);
    expect(halfAlign.delta).toBeLessThan(2);
  });

  test("daily 16-step grid scrolls horizontally by default", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /daily puzzle/i }).click();
    await expectBuildingGrid(page);

    const wrap = page.locator(".grid-wrap").first();
    const metrics = await readGridMetrics(wrap);

    expect(
      metrics.overflow,
      "daily grid should extend past the viewport in scroll mode",
    ).toBeGreaterThan(28);
    expect(metrics.scrollLeft).toBe(0);
    expect(metrics.labelOverlapsCell).toBe(false);
    expect(metrics.rowAlignDelta).toBeLessThan(2);
    expect(metrics.cellGap).toBeGreaterThan(0);
    expect(metrics.hasWrapClass).toBe(false);
    expect(metrics.hasScrollClass).toBe(true);

    await page.screenshot({
      path: "e2e/screenshots/phone-audit-daily.png",
      fullPage: true,
    });
  });

  test("result feedback grid fits on phone with aligned labels", async ({
    page,
  }) => {
    // Pin stacked so the result card uses fit-to-width 8+8 (scroll mode overflows).
    await page.addInitScript(() => {
      localStorage.setItem("groovle-phone-grid-layout", "stacked");
    });
    await openPracticeGrid(page);

    // Reach level 6 (first 16-step grid), then submit for the result overlay.
    for (let i = 0; i < 5; i++) {
      await page.getByRole("button", { name: /step/i }).first().click();
      await page.getByRole("button", { name: /check it/i }).click();
      const next = page.getByRole("button", { name: /^next/i });
      await next.scrollIntoViewIfNeeded();
      await next.click();
    }
    await page.getByRole("button", { name: /step/i }).first().click();
    await page.getByRole("button", { name: /check it/i }).click();

    await expect(page.getByRole("dialog", { name: /results/i })).toBeVisible();
    // "Your beat" feedback grid — first of two result wraps on the overlay.
    const wrap = page
      .getByRole("dialog", { name: /results/i })
      .locator(".result__feedback-wrap")
      .first();
    await expect(wrap).toBeVisible();
    await expect(wrap.locator(".cell--matched, .cell--wrong").first()).toBeVisible();

    const metrics = await readGridMetrics(wrap);
    expect(
      metrics.overflow,
      "result feedback grid should not horizontally overflow on phone",
    ).toBeLessThanOrEqual(28);
    expect(metrics.scrollLeft).toBe(0);
    expect(metrics.labelOverlapsCell).toBe(false);
    expect(metrics.rowAlignDelta).toBeLessThan(2);
    expect(metrics.cellGap).toBeGreaterThan(0);
    expect(
      metrics.hasWrapClass,
      "16-step result grid should stack as 8+8 when the lane would overflow",
    ).toBe(true);
    expect(metrics.hasScrollClass).toBe(false);
  });
});
