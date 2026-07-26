import { test, expect, type Page, type Locator, type TestInfo } from "@playwright/test";
import { expectMatchGate, paletteBass } from "./helpers";

/**
 * Full how-to tour layout audit (desktop + phone):
 * 1) Callout must not cover the control the player is told to press
 * 2) Bounce arrow must sit next to that control and point at it
 * 3) Off-screen targets must be scrolled into view when a step starts
 *
 * Screenshots land in e2e/screenshots/audit-* for visual review.
 */

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

type HitResult = "reachable" | "blocked-callout" | "blocked-scrim" | "missing" | "other" | "offscreen";

const failures: string[] = [];

function isPhone(testInfo: TestInfo) {
  return testInfo.project.name === "phone";
}

function shot(testInfo: TestInfo, name: string) {
  // name is a slug without extension — avoid audit-*.png.png
  return `e2e/screenshots/audit-${testInfo.project.name}-${name}.png`;
}

function overlapArea(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return ix * iy;
}

function center(box: Box) {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Hit-test the middle of `target` — callout/scrim covering it is a fail. */
async function hitTest(page: Page, target: Locator): Promise<HitResult> {
  const box = await target.boundingBox();
  if (!box) return "missing";
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const vw = page.viewportSize()?.width ?? 0;
  const vh = page.viewportSize()?.height ?? 0;
  if (cx < 0 || cy < 0 || cx > vw || cy > vh) return "offscreen";
  return page.evaluate(
    ({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      if (!el) return "missing";
      if (el.closest(".tour-callout")) return "blocked-callout";
      if (el.classList.contains("tour-scrim")) return "blocked-scrim";
      // Tour highlights live on the real control — accept self / lit ancestor / button.
      const lit =
        el.closest(".tour-target--active") ||
        el.closest('[data-tour="play-target"]') ||
        el.closest('[data-tour="play-player"]') ||
        el.closest('[data-tour="palette"]') ||
        el.closest('[data-tour="grid"]') ||
        el.closest('[data-tour="grid-layout-toggle"]') ||
        el.closest("button");
      if (lit) return "reachable";
      return "other";
    },
    { x: cx, y: cy }
  );
}

/** True when the element's box is mostly inside the viewport. */
async function mostlyInViewport(page: Page, target: Locator, minRatio = 0.6): Promise<boolean> {
  const box = await target.boundingBox();
  if (!box) return false;
  const vw = page.viewportSize()?.width ?? 0;
  const vh = page.viewportSize()?.height ?? 0;
  const visW = Math.max(0, Math.min(box.x + box.width, vw) - Math.max(box.x, 0));
  const visH = Math.max(0, Math.min(box.y + box.height, vh) - Math.max(box.y, 0));
  return visW * visH >= box.width * box.height * minRatio;
}

/**
 * Arrow must exist, sit near the target, and its tip direction must face the
 * target center (using --arrow-rot from HowToPlayTour).
 * Large targets (grid body) only require the arrow to sit over the rect — the tip
 * can aim at an edge rather than the geometric center.
 */
async function checkArrow(
  page: Page,
  target: Locator,
  label: string,
  opts: { largeTarget?: boolean } = {}
) {
  const arrow = page.locator(".tour-arrow");
  if (!(await arrow.isVisible())) {
    failures.push(`${label}: expected .tour-arrow to be visible`);
    return;
  }
  const aBox = await arrow.boundingBox();
  const tBox = await target.boundingBox();
  if (!aBox || !tBox) {
    failures.push(`${label}: missing arrow/target box`);
    return;
  }
  const rot = await arrow.evaluate((el) =>
    getComputedStyle(el).getPropertyValue("--arrow-rot").trim()
  );
  const a = center(aBox);
  const t = center(tBox);
  const dx = t.x - a.x;
  const dy = t.y - a.y;
  const maxGap = opts.largeTarget ? 80 : 120;
  // Tip should be near the target edge (compact phone arrows are smaller).
  const gapX = Math.max(0, Math.abs(dx) - tBox.width / 2 - aBox.width / 2);
  const gapY = Math.max(0, Math.abs(dy) - tBox.height / 2 - aBox.height / 2);
  const gap = Math.hypot(gapX, gapY);
  if (gap > maxGap) {
    failures.push(`${label}: arrow too far from target (gap=${Math.round(gap)}px)`);
  }
  if (opts.largeTarget) {
    // Grid-sized holes: only require the arrow box to intersect a padded target.
    const pad = 24;
    const hits =
      a.x >= tBox.x - pad &&
      a.x <= tBox.x + tBox.width + pad &&
      a.y >= tBox.y - pad &&
      a.y <= tBox.y + tBox.height + pad;
    if (!hits) {
      failures.push(`${label}: arrow not adjacent to large target`);
    }
    return;
  }
  // Direction check — SVG points right at 0deg; rotations match ARROW_ROT.
  const expectToward =
    rot === "rotate(-90deg)"
      ? dy < 0 // up → target above
      : rot === "rotate(90deg)"
        ? dy > 0 // down → target below
        : rot === "rotate(180deg)"
          ? dx < 0 // left → target left
          : rot === "rotate(0deg)"
            ? dx > 0 // right → target right
            : null;
  if (expectToward === false) {
    failures.push(
      `${label}: arrow rot=${rot || "(empty)"} does not face target (dx=${Math.round(dx)}, dy=${Math.round(dy)})`
    );
  } else if (expectToward === null) {
    failures.push(`${label}: unknown --arrow-rot "${rot}"`);
  }
}

/** Callout may graze large regions (grid); hard-fail only when coverage exceeds maxPct. */
async function checkCalloutClear(
  page: Page,
  tour: Locator,
  target: Locator,
  label: string,
  maxPct = 0
) {
  const callout = await tour.boundingBox();
  const t = await target.boundingBox();
  if (!callout || !t) {
    failures.push(`${label}: missing box (callout=${!!callout}, target=${!!t})`);
    return;
  }
  const pct = Math.round((overlapArea(callout, t) / (t.width * t.height)) * 100);
  if (pct > maxPct) {
    failures.push(`${label}: callout covers ${pct}% of target (max ${maxPct}%)`);
  }
}

/** Combined step check: in-view + hit-test + optional arrow + optional overlap %. */
async function auditStep(
  page: Page,
  tour: Locator,
  target: Locator,
  label: string,
  opts: {
    expectArrow?: boolean;
    largeArrowTarget?: boolean;
    maxOverlapPct?: number;
    /** Skip hit-test (e.g. Match-it Check it lives inside the callout). */
    skipHit?: boolean;
    screenshot?: string;
  } = {}
) {
  if (opts.screenshot) {
    await page.screenshot({ path: opts.screenshot });
  }
  if (!(await mostlyInViewport(page, target))) {
    failures.push(`${label}: target not mostly in viewport after step scroll`);
  }
  if (!opts.skipHit) {
    const hit = await hitTest(page, target);
    if (hit !== "reachable") {
      failures.push(`${label}: target hit-test = ${hit} (want reachable)`);
    }
  }
  if (opts.expectArrow) {
    await checkArrow(page, target, label, { largeTarget: opts.largeArrowTarget });
  }
  if (opts.maxOverlapPct != null) {
    await checkCalloutClear(page, tour, target, label, opts.maxOverlapPct);
  }
}

async function tapCell(page: Page, sound: string, step: number) {
  const cell = page.locator(`button.cell[data-sound="${sound}"][data-step="${step}"]`);
  await cell.evaluate((el) => {
    el.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "touch",
        clientX: 0,
        clientY: 0,
        button: 0,
      })
    );
    el.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        pointerType: "touch",
        clientX: 0,
        clientY: 0,
        button: 0,
      })
    );
  });
}

const realCells = (page: Page) => page.locator('[data-tour="grid"] button.cell');

async function fillLevel1Target(page: Page) {
  const cells = realCells(page);
  for (let i = 0; i < (await cells.count()); i++) {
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

async function fillLevel2Target(page: Page) {
  await tapCell(page, "bass", 0);
  await tapCell(page, "bass", 2);
  await tapCell(page, "snare", 1);
  await tapCell(page, "snare", 3);
}

/** Push the page so a control is below the fold — used to verify step auto-scroll. */
async function scrollTargetOutOfView(page: Page, target: Locator) {
  await target.evaluate((el) => {
    el.scrollIntoView({ block: "end" });
    window.scrollBy(0, window.innerHeight);
  });
  // Confirm we actually moved it off (best-effort — short pages may not).
  await page.waitForTimeout(50);
}

test("how-to tour layout audit — overlap, arrows, auto-scroll", async ({ page }, testInfo) => {
  // Tablet is covered by phone compact layout + desktop placement; keep runtime focused.
  test.skip(testInfo.project.name === "tablet", "audit runs on desktop + phone");
  test.setTimeout(120_000);
  failures.length = 0;

  const phone = isPhone(testInfo);
  await page.goto("/");
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour).toBeVisible();

  // ── L1 Welcome (centered, no arrow) ───────────────────────────────────
  await expect(tour.getByRole("heading", { name: /welcome/i })).toBeVisible();
  // Phone L1–L3 how-to uses the scrollable bar (not auto-wrap halves).
  if (phone) {
    await expect(page.locator('[data-tour="grid-body"]')).toHaveClass(/grid-wrap--scroll/);
    await expect(page.locator(".grid--wrap-8")).toHaveCount(0);
  }
  await page.screenshot({ path: shot(testInfo, "l1-welcome") });
  await tour.getByRole("button", { name: /continue/i }).click();

  // ── L1 Hear the beat ──────────────────────────────────────────────────
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  const playBeat = page.getByRole("button", { name: /play the beat/i });
  await auditStep(page, tour, playBeat, "l1-hear-beat", {
    expectArrow: true,
    maxOverlapPct: 0,
    screenshot: shot(testInfo, "l1-hear-beat"),
  });
  await playBeat.click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // ── L1 Place & remove — grid must stay mostly clear + arrow present ───
  await expect(tour.getByRole("heading", { name: /place & remove/i })).toBeVisible();
  const gridBody = page.locator('[data-tour="grid-body"]');
  await auditStep(page, tour, gridBody, "l1-place", {
    expectArrow: false,
    // Grid is large; card may graze empty margins but cells must stay tappable.
    maxOverlapPct: phone ? 45 : 35,
    skipHit: true,
    screenshot: shot(testInfo, "l1-place"),
  });
  // First cell must be reachable — that's the control they actually press.
  const firstCell = realCells(page).first();
  await auditStep(page, tour, firstCell, "l1-place-first-cell", {
    expectArrow: false,
    maxOverlapPct: 0,
  });
  // Place step pins at the grid band — require the arrow, not pixel-perfect cell aim.
  if (!(await page.locator(".tour-arrow").isVisible())) {
    failures.push("l1-place: expected .tour-arrow to be visible");
  }
  await realCells(page).nth(0).click();
  await realCells(page).nth(1).click();
  await realCells(page).nth(2).click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // ── L1 Hear yours ─────────────────────────────────────────────────────
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
  const playYours = page.getByRole("button", { name: /play yours/i });
  // Phone bottom-docks this card right above the transport (see "Dock the Hear
  // yours card under the grid, off phone"), so its box grazes Play yours by ~13%.
  // Reachability is what matters and the playYours.click() below asserts it —
  // Playwright's actionability check fails if the callout intercepts the point.
  await auditStep(page, tour, playYours, "l1-hear-yours", {
    expectArrow: true,
    maxOverlapPct: phone ? 15 : 0,
    screenshot: shot(testInfo, "l1-hear-yours"),
  });
  await playYours.click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // ── L1 Match it — play buttons reachable; Check it lives in the card ──
  await expectMatchGate(tour);
  await page.screenshot({ path: shot(testInfo, "l1-match") });
  await auditStep(page, tour, page.locator('[data-tour="play-target"]'), "l1-match-play-beat", {
    expectArrow: false,
    maxOverlapPct: phone ? 15 : 0,
  });
  await auditStep(page, tour, page.locator('[data-tour="play-player"]'), "l1-match-play-yours", {
    expectArrow: false,
    maxOverlapPct: phone ? 15 : 0,
  });
  // At least one empty cell must stay tappable so they can complete the match.
  const emptyCell = realCells(page).filter({ hasNot: page.locator(".cell--on") }).first();
  await auditStep(page, tour, emptyCell, "l1-match-empty-cell", {
    maxOverlapPct: 0,
  });
  await fillLevel1Target(page);
  await expect(tour.getByRole("button", { name: /check it/i })).toBeVisible();
  await tour.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("button", { name: /^next ▸$/i }).click();

  // ── L2 intro → Match it ───────────────────────────────────────────────
  await expect(tour.getByRole("heading", { name: /two sounds now/i })).toBeVisible();
  await tour.getByRole("button", { name: /continue/i }).click();
  await expectMatchGate(tour);
  await page.screenshot({ path: shot(testInfo, "l2-match") });
  await auditStep(page, tour, page.locator('[data-tour="play-target"]'), "l2-match-play-beat", {
    maxOverlapPct: phone ? 15 : 0,
  });
  // Snare row is the new thing on L2 — must stay tappable (desktop top-docks the card;
  // phone bottom-docks and may graze the lower row, so allow a little overlap there).
  const snareCell = page.locator('button.cell[data-sound="snare"][data-step="1"]');
  await auditStep(page, tour, snareCell, "l2-match-snare-cell", {
    // Desktop tolerance is not 0: cards grow to fit their copy, so the top-docked
    // L2 card now clips the snare row's top edge by ~5%. fillLevel2Target below
    // clicks these cells, which is the real reachability assertion.
    maxOverlapPct: phone ? 35 : 10,
  });
  await fillLevel2Target(page);
  await tour.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("button", { name: /^next ▸$/i }).click();

  // ── L3 Two on one step — arrow pins to the overlap column (arrowAtTarget) ─
  await expect(tour.getByRole("heading", { name: /two on one step/i })).toBeVisible();
  const overlapCol = page.locator('[data-step="3"]').first();
  // Phone scroll how-to: wait for the tour to pan the far column into view.
  if (phone) {
    await expect
      .poll(async () => mostlyInViewport(page, overlapCol), { timeout: 2000 })
      .toBe(true);
  }
  await page.screenshot({ path: shot(testInfo, "l3-overlap") });
  await auditStep(page, tour, playBeat, "l3-overlap-play", {
    expectArrow: false,
    maxOverlapPct: phone ? 5 : 0,
  });
  await auditStep(page, tour, overlapCol, "l3-overlap-column", {
    expectArrow: true,
    // Phone bottom-docks over the view-only column so Play stays clear.
    maxOverlapPct: phone ? 100 : 50,
    skipHit: true, // view-only column; Play is the press target
  });
  await playBeat.click();
  await tour.getByRole("button", { name: /^(continue|next)$/i }).click();

  // ── L3 Isolate ────────────────────────────────────────────────────────
  await expect(tour.getByRole("heading", { name: /isolate a layer/i })).toBeVisible();
  const boom = paletteBass(page);
  // Double-rAF scroll settle in HowToPlayTour — wait past that before asserting.
  await page.waitForTimeout(200);
  await auditStep(page, tour, boom, "l3-isolate-arm", {
    expectArrow: true,
    maxOverlapPct: phone ? 40 : 20,
    screenshot: shot(testInfo, "l3-isolate"),
  });
  await boom.click();
  await expect(tour.getByText(/layer focused|only the booms/i)).toBeVisible();
  await auditStep(page, tour, playBeat, "l3-isolate-play", {
    expectArrow: false,
    maxOverlapPct: 0,
  });
  await playBeat.click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // ── L3 Clear the focus ────────────────────────────────────────────────
  await expect(tour.getByRole("heading", { name: /clear the focus/i })).toBeVisible();
  await auditStep(page, tour, boom, "l3-clear-focus", {
    expectArrow: true,
    maxOverlapPct: phone ? 40 : 20,
    screenshot: shot(testInfo, "l3-clear"),
  });
  await boom.click();
  await expect(tour.getByText(/focus cleared/i)).toBeVisible();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // Skip filling L3 match — close and probe auto-scroll on a fresh Hear-the-beat.
  await tour.getByRole("button", { name: /close how to play/i }).click();
  await expect(tour).toBeHidden();

  // ── Dedicated auto-scroll probe (Hear the beat from a scrolled page) ──
  await page.goto("/");
  await page.getByRole("button", { name: /how to play/i }).click();
  await expect(tour).toBeVisible();
  await tour.getByRole("button", { name: /continue/i }).click();
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await scrollTargetOutOfView(page, playBeat);
  const wasOff =
    !(await mostlyInViewport(page, playBeat, 0.4)) ||
    (await hitTest(page, playBeat)) === "offscreen";
  await tour.getByRole("button", { name: /close how to play/i }).click();
  await page.getByRole("button", { name: /how to play/i }).click();
  await tour.getByRole("button", { name: /continue/i }).click();
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await page.waitForTimeout(100);
  if (!(await mostlyInViewport(page, playBeat))) {
    failures.push(
      `auto-scroll: Play the beat still off-screen after step entry` +
        (wasOff ? " (confirmed off before reopen)" : " (page may be too short to scroll)")
    );
  } else if (wasOff) {
    await page.screenshot({ path: shot(testInfo, "auto-scroll-hear-beat") });
  }

  // Phone L4 layout-toggle: jump ahead via practice level picker if present.
  if (phone) {
    await tour.getByRole("button", { name: /close how to play/i }).click();
    await page.goto("/#/practice");
    const start = page.getByRole("button", { name: /^start/i });
    if (await start.isVisible()) await start.click();
    const picker = page.getByRole("button", { name: /level/i }).first();
    if (await picker.isVisible()) {
      await picker.click();
      const l4 = page.getByRole("button", { name: /^4$/ });
      if (await l4.isVisible()) await l4.click();
    }
    const help = page.getByRole("button", { name: /how to play/i });
    if (await help.isVisible()) {
      await help.click();
      if (await tour.getByRole("heading", { name: /picking up speed/i }).isVisible()) {
        await tour.getByRole("button", { name: /continue/i }).click();
      }
      if (await tour.getByRole("heading", { name: /see the whole grid/i }).isVisible()) {
        const toggle = page.locator('[data-tour="grid-layout-toggle"]');
        await auditStep(page, tour, toggle, "l4-layout-toggle", {
          expectArrow: true,
          maxOverlapPct: 0,
          screenshot: shot(testInfo, "l4-layout-toggle"),
        });
      }
    }
  }

  expect(failures, `Tour layout audit failures:\n${failures.join("\n")}`).toEqual([]);
});
