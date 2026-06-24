import { test, expect } from "@playwright/test";
import { startPracticeBuilding, expectSixteenStepGrid } from "./helpers";

// Layout probe: measure where practice level chips sit vs the header center.
// Writes a screenshot + console metrics for responsive review of off-center bugs.
const shot = (name: string) =>
  `e2e/screenshots/${test.info().project.name}-${name}`;

type Box = { x: number; y: number; width: number; height: number };

function centerX(box: Box) {
  return box.x + box.width / 2;
}

test("practice header — level select alignment metrics", async ({ page }) => {
  await startPracticeBuilding(page);
  await expect(page.getByRole("button", { name: /play the beat/i })).toBeVisible();

  const header = page.locator("header.header--with-levels");
  await expect(header).toBeVisible();

  const brand = header.locator(".header__brand");
  const levels = header.locator(".header__levels");
  const track = header.locator(".level-select__track");
  const meta = header.locator(".header__meta");
  const current = header.locator(".level-select__item--current");

  await expect(current).toBeVisible();
  // Let scroll-to-level settle before measuring.
  await page.waitForTimeout(400);

  const metrics = await page.evaluate(() => {
    const q = (sel: string) => document.querySelector(sel);
    const box = (el: Element | null) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    const headerEl = q("header.header--with-levels");
    const trackEl = q(".header__levels .level-select__track");
    const currentEl = q(".level-select__item--current");
    const brandEl = q(".header__brand");
    const metaEl = q(".header__meta");
    const levelsEl = q(".header__levels");

    const headerBox = box(headerEl);
    const trackBox = box(trackEl);
    const currentBox = box(currentEl);
    const brandBox = box(brandEl);
    const metaBox = box(metaEl);
    const levelsBox = box(levelsEl);

    const cx = (b: { x: number; width: number } | null) =>
      b ? b.x + b.width / 2 : null;

    const headerCenter = cx(headerBox);
    const trackCenter = cx(trackBox);
    const currentCenter = cx(currentBox);
    const levelsCenter = cx(levelsBox);
    const brandCenter = cx(brandBox);
    const metaCenter = cx(metaBox);

    // Visual midpoint between brand right edge and meta left edge (true "between" slot).
    const betweenCenter =
      brandBox && metaBox
        ? (brandBox.x + brandBox.width + metaBox.x) / 2
        : null;

    const chips = Array.from(
      document.querySelectorAll(".header__levels .level-select__item"),
    );
    const chipBoxes = chips.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    const groupBox =
      chipBoxes.length > 0
        ? {
            x: chipBoxes[0].x,
            y: Math.min(...chipBoxes.map((b) => b.y)),
            width:
              chipBoxes[chipBoxes.length - 1].x +
              chipBoxes[chipBoxes.length - 1].width -
              chipBoxes[0].x,
            height: Math.max(...chipBoxes.map((b) => b.height)),
          }
        : null;

    const groupCenter = cx(groupBox);

    const trackScroll = trackEl
      ? {
          scrollLeft: (trackEl as HTMLElement).scrollLeft,
          scrollWidth: (trackEl as HTMLElement).scrollWidth,
          clientWidth: (trackEl as HTMLElement).clientWidth,
        }
      : null;

    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      header: headerBox,
      brand: brandBox,
      meta: metaBox,
      levels: levelsBox,
      track: trackBox,
      current: currentBox,
      centers: {
        header: headerCenter,
        betweenBrandAndMeta: betweenCenter,
        levelsNav: levelsCenter,
        track: trackCenter,
        chipGroup: groupCenter,
        currentChip: currentCenter,
        brand: brandCenter,
        meta: metaCenter,
      },
      offsetsFromBetweenCenter: {
        levelsNav:
          levelsCenter != null && betweenCenter != null
            ? levelsCenter - betweenCenter
            : null,
        track:
          trackCenter != null && betweenCenter != null
            ? trackCenter - betweenCenter
            : null,
        chipGroup:
          groupCenter != null && betweenCenter != null
            ? groupCenter - betweenCenter
            : null,
        currentChip:
          currentCenter != null && betweenCenter != null
            ? currentCenter - betweenCenter
            : null,
      },
      offsetsFromHeaderCenter: {
        levelsNav:
          levelsCenter != null && headerCenter != null
            ? levelsCenter - headerCenter
            : null,
        chipGroup:
          groupCenter != null && headerCenter != null
            ? groupCenter - headerCenter
            : null,
        currentChip:
          currentCenter != null && headerCenter != null
            ? currentCenter - headerCenter
            : null,
      },
      trackScroll,
      computed: {
        headerDisplay: headerEl
          ? getComputedStyle(headerEl).display
          : null,
        levelsJustify: levelsEl
          ? getComputedStyle(levelsEl).justifyContent
          : null,
        trackAlign: trackEl ? getComputedStyle(trackEl).alignItems : null,
      },
    };
  });

  // eslint-disable-next-line no-console
  console.log(
    `[${test.info().project.name}] level-select layout:`,
    JSON.stringify(metrics, null, 2),
  );

  await header.screenshot({ path: shot("level-select-header.png") });
  await page.screenshot({ path: shot("level-select-full.png"), fullPage: true });

  // Chip group should sit on the true header center (building screen, level 1).
  const drift = metrics.offsetsFromHeaderCenter.chipGroup;
  if (
    (test.info().project.name === "desktop" ||
      test.info().project.name === "tablet") &&
    drift != null
  ) {
    expect(Math.abs(drift)).toBeLessThan(8);
  }
});

test("practice header — level 6 stays centered on building screen", async ({
  page,
}) => {
  await startPracticeBuilding(page);

  // Jump to level 6 (matches the wide 16-step grid in QA screenshots).
  await page.getByRole("button", { name: /^level 6$/i }).click();
  await expectSixteenStepGrid(page);
  await page.waitForTimeout(400);

  const drift = await page.evaluate(() => {
    const chips = Array.from(
      document.querySelectorAll(".header__levels .level-select__item"),
    );
    if (chips.length === 0) return null;
    const first = chips[0].getBoundingClientRect();
    const last = chips[chips.length - 1].getBoundingClientRect();
    const groupCenter = (first.x + last.x + last.width) / 2;
    const header = document.querySelector("header.header--with-levels");
    if (!header) return null;
    const headerCenter =
      header.getBoundingClientRect().x + header.getBoundingClientRect().width / 2;
    return groupCenter - headerCenter;
  });

  expect(drift).not.toBeNull();
  // Phone header is a two-row grid — chip-group centering is checked on desktop/tablet only.
  if (
    drift != null &&
    (test.info().project.name === "desktop" ||
      test.info().project.name === "tablet")
  ) {
    expect(Math.abs(drift)).toBeLessThan(8);
  }
});
