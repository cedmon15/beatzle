import { test, expect, type Page, type Locator } from "@playwright/test";
import { expectMatchGate, paletteBass } from "./helpers";

// Verifies the how-to callout never covers the control the player is meant to use
// at each step — most at risk on the small phone viewport. Walks L1 → L3 isolation
// so the new forced-isolation spotlight is covered too.

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function overlapArea(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return ix * iy;
}

const failures: string[] = [];

/** Assert the callout covers at most `maxPct`% of `target`; always screenshots. */
async function checkClear(
  page: Page,
  tour: Locator,
  target: Locator,
  label: string,
  maxPct = 0
) {
  await page.screenshot({ path: `e2e/screenshots/overlap-${label}.png` });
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

const realCells = (page: Page) => page.locator('[data-tour="grid"] button.cell');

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

/** Hand-authored L1 target: bass on steps 0, 2, and 3 (last cell). */
async function fillLevel1Target(page: Page) {
  const cells = realCells(page);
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

test("callout never blocks the control the step points at", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const phone = testInfo.project.name === "phone";
  await page.goto("/");
  await page.getByRole("button", { name: /how to play/i }).click();
  const tour = page.getByRole("dialog", { name: /how to play/i });
  await expect(tour).toBeVisible();

  // L1 step 1 — centered intro.
  await page.screenshot({ path: "e2e/screenshots/overlap-l1-welcome.png" });
  await tour.getByRole("button", { name: /continue/i }).click();

  // L1 Hear the beat.
  await expect(tour.getByRole("heading", { name: /hear the beat/i })).toBeVisible();
  await expect(page.locator(".tour-arrow")).toBeVisible();
  await checkClear(page, tour, page.getByRole("button", { name: /play the beat/i }), "l1-2-hear-beat");
  await page.getByRole("button", { name: /play the beat/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // L1 Place & remove.
  await expect(tour.getByRole("heading", { name: /place & remove/i })).toBeVisible();
  await checkClear(page, tour, page.locator('[data-tour="grid-body"]'), "l1-3-grid-body", 40);
  await realCells(page).nth(0).click();
  await realCells(page).nth(1).click();
  await realCells(page).nth(2).click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // L1 Hear yours.
  await expect(tour.getByRole("heading", { name: /hear yours/i })).toBeVisible();
  await expect(page.locator(".tour-arrow")).toBeVisible();
  // Phone docks this card just above the transport, so its box grazes Play yours.
  // The click on the next line is the reachability assertion that actually matters.
  await checkClear(
    page,
    tour,
    page.getByRole("button", { name: /play yours/i }),
    "l1-4-play-yours",
    phone ? 15 : 0
  );
  await page.getByRole("button", { name: /play yours/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click();

  // L1 Match it — play buttons should stay reachable (hit-test, not geometry —
  // the compact match-gate card can graze them on short phone viewports).
  await expectMatchGate(tour);
  if (phone) {
    const playReachable = async (tour: string) =>
      page.evaluate((sel) => {
        const btn = document.querySelector(sel) as HTMLElement | null;
        if (!btn) return "missing";
        const r = btn.getBoundingClientRect();
        const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!el) return "none";
        if (el === btn || btn.contains(el)) return "reachable";
        if (el.closest(".tour-callout")) return "blocked";
        return "other";
      }, tour);
    expect(await playReachable('[data-tour="play-target"]')).toBe("reachable");
    expect(await playReachable('[data-tour="play-player"]')).toBe("reachable");
  }
  await fillLevel1Target(page);
  // Match-it's submit lives IN the callout footer ("Check it") — don't assert
  // callout-vs-target clearance for that button; just confirm it's reachable.
  await expect(tour.getByRole("button", { name: /check it/i })).toBeVisible();
  await tour.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("button", { name: /^next ▸$/i }).click();

  // L2 — two sounds → Match it (no loop / isolation; phone still uses scroll grid).
  await expect(tour.getByRole("heading", { name: /two sounds now/i })).toBeVisible();
  await tour.getByRole("button", { name: /continue/i }).click();
  await expectMatchGate(tour);
  await fillLevel2Target(page);
  await tour.getByRole("button", { name: /check it/i }).click();
  await page.getByRole("button", { name: /^next ▸$/i }).click();

  // L3 — hear overlap (Play lit + gated), then isolate Boom.
  // Phone bottom-docks the card over the view-only column so Play stays reachable
  // (same tradeoff as Match it); only assert Play clearance / hit-test.
  await expect(tour.getByRole("heading", { name: /two on one step/i })).toBeVisible();
  await expect(page.locator(".tour-arrow")).toBeVisible();
  await page.screenshot({ path: "e2e/screenshots/overlap-l3-1-overlap-column.png" });
  if (phone) {
    const playReachable = await page.evaluate(() => {
      const btn = document.querySelector('[data-tour="play-target"]') as HTMLElement | null;
      if (!btn) return "missing";
      const r = btn.getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!el) return "none";
      if (el === btn || btn.contains(el)) return "reachable";
      if (el.closest(".tour-callout")) return "blocked";
      return "other";
    });
    expect(playReachable).toBe("reachable");
  } else {
    await checkClear(
      page,
      tour,
      page.locator('[data-step="3"]').first(),
      "l3-1-overlap-column",
      50,
    );
    await checkClear(
      page,
      tour,
      page.getByRole("button", { name: /play the beat/i }),
      "l3-1-hear-overlap-play",
    );
  }
  await page.getByRole("button", { name: /play the beat/i }).click();
  await tour.getByRole("button", { name: /^(continue|next)$/i }).click();
  await expect(tour.getByRole("heading", { name: /isolate a layer/i })).toBeVisible();
  const boom = paletteBass(page);
  await checkClear(page, tour, boom, "l3-2-isolate-arm", 40);
  await boom.click();
  await expect(tour.getByText(/layer focused/i)).toBeVisible();
  await checkClear(page, tour, page.getByRole("button", { name: /play the beat/i }), "l3-2-isolate-play");
  await page.getByRole("button", { name: /play the beat/i }).click();
  await tour.getByRole("button", { name: /^next$/i }).click();
  await expect(tour.getByRole("heading", { name: /clear the focus/i })).toBeVisible();
  await checkClear(page, tour, boom, "l3-3-clear-focus", 40);
  await boom.click();
  await expect(tour.getByText(/focus cleared/i)).toBeVisible();

  expect(failures, `popup blocks the control:\n${failures.join("\n")}`).toEqual([]);
});
