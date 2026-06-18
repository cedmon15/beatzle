import { test, expect } from "@playwright/test";

// Mobile layout audit: programmatic checks for step-grid regressions (label/cell
// overlap, row alignment, horizontal overflow). Runs on the phone project only.
test.describe("mobile step grid audit", () => {
  test.beforeEach(({ }, testInfo) => {
    test.skip(
      testInfo.project.name !== "phone",
      "phone-only layout audit",
    );
  });

  async function openPracticeGrid(page: import("@playwright/test").Page) {
    await page.goto("/");
    await page.getByRole("button", { name: /practice/i }).click();
    await page.getByRole("button", { name: /^start/i }).click();
    await expect(page.getByText(/step grid/i).first()).toBeVisible();
  }

  /** Layout metrics shared by the fit + scroll audit cases. */
  async function readGridMetrics(wrap: import("@playwright/test").Locator) {
    return wrap.evaluate((el) => {
      const overflow = el.scrollWidth - el.clientWidth;
      const hasScrollClass = el.classList.contains("grid-wrap--scroll");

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
      "4-step lane should not horizontally overflow on phone",
    ).toBeLessThanOrEqual(28);
    expect(metrics.scrollLeft, "grid should start at the first step").toBe(0);
    expect(
      metrics.hasScrollClass,
      "sticky class should stay off when the grid fits",
    ).toBe(false);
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

  test("16-step grid scrolls with aligned labels and no overlap at rest", async ({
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

    expect(metrics.overflow).toBeGreaterThan(28);
    expect(metrics.scrollLeft).toBe(0);
    expect(metrics.labelOverlapsCell).toBe(false);
    expect(metrics.rowAlignDelta).toBeLessThan(2);
    expect(metrics.cellGap).toBeGreaterThan(0);
    expect(
      metrics.hasScrollClass,
      "sticky labels should enable when the lane overflows",
    ).toBe(true);

    await page.screenshot({
      path: "e2e/screenshots/phone-audit-16-step.png",
      fullPage: true,
    });
  });

  test("daily 16-step grid is aligned at rest", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /daily puzzle/i }).click();
    await expect(page.getByText(/step grid/i).first()).toBeVisible();

    const wrap = page.locator(".grid-wrap").first();
    const metrics = await readGridMetrics(wrap);

    expect(metrics.overflow).toBeGreaterThan(28);
    expect(metrics.scrollLeft).toBe(0);
    expect(metrics.labelOverlapsCell).toBe(false);
    expect(metrics.rowAlignDelta).toBeLessThan(2);
    expect(metrics.cellGap).toBeGreaterThan(0);

    await page.screenshot({
      path: "e2e/screenshots/phone-audit-daily.png",
      fullPage: true,
    });
  });
});
