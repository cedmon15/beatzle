import { test, expect } from "@playwright/test";
import path from "node:path";

test.use({
  launchOptions: {
    args: ["--autoplay-policy=no-user-gesture-required"],
  },
});

/** Phone scroll-mode QA: playhead stays visible and scroll pans smoothly during playback. */
test.describe("phone playhead scroll follow", () => {
  test.beforeEach(({ }, testInfo) => {
    test.skip(testInfo.project.name !== "phone", "phone-only playhead scroll QA");
  });

  type Sample = {
    t: number;
    scrollLeft: number;
    hasPlayhead: boolean;
    inView: boolean;
    scrollDelta: number;
  };

  async function readPlayheadSample(
    wrap: import("@playwright/test").Locator,
    prevScroll: number,
    t: number,
  ): Promise<Sample> {
    const metrics = await wrap.evaluate((el) => {
      const playhead = el.querySelector<HTMLElement>(".cell--playhead");
      const wrapRect = el.getBoundingClientRect();
      const labelW = parseFloat(getComputedStyle(el).getPropertyValue("--label-w")) || 36;
      const row = el.querySelector(".grid__row");
      const rowGap = row ? parseFloat(getComputedStyle(row).gap) || 12 : 12;
      const padL = parseFloat(getComputedStyle(el).paddingLeft) || 0;
      const padR = parseFloat(getComputedStyle(el).paddingRight) || 0;
      const cellsLeft = wrapRect.left + padL + labelW + rowGap;
      const cellsRight = wrapRect.right - padR;

      if (!playhead) {
        return { hasPlayhead: false, inView: false };
      }

      const ph = playhead.getBoundingClientRect();
      const margin = 2;
      const inView =
        ph.right > cellsLeft + margin &&
        ph.left < cellsRight - margin &&
        ph.bottom > wrapRect.top &&
        ph.top < wrapRect.bottom;

      return { hasPlayhead: true, inView };
    });

    const scrollLeft = await wrap.evaluate((el) => el.scrollLeft);
    return {
      t,
      scrollLeft,
      hasPlayhead: metrics.hasPlayhead,
      inView: metrics.inView,
      scrollDelta: Math.abs(scrollLeft - prevScroll),
    };
  }

  test("play yours keeps playhead in view with smooth horizontal pan", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("groovle-phone-grid-layout", "scroll");
    });

    await page.goto("/#/sandbox");
    await expect(page.getByRole("button", { name: /play yours/i })).toBeVisible();

    const wrap = page.locator(".grid-wrap").first();
    await expect(wrap).toBeVisible();

    // Let the load-time bounce hint finish without leaving the grid mid-scroll.
    await page.waitForTimeout(1200);

    await page.locator('.grid-wrap button[data-sound="bass"][data-step="0"]').click();
    await page.locator('.grid-wrap button[data-sound="bass"][data-step="8"]').click();
    await page.mouse.move(5, 5);

    await page.getByRole("button", { name: /play yours/i }).click();
    await expect(page.getByRole("button", { name: /stop/i })).toBeVisible();

    const samples: Sample[] = [];
    let prevScroll = await wrap.evaluate((el) => el.scrollLeft);
    const start = Date.now();

    // ~2 bars at 100 BPM, 16 slots — sample every frame-ish.
    while (Date.now() - start < 4800) {
      const t = Date.now() - start;
      const sample = await readPlayheadSample(wrap, prevScroll, t);
      samples.push(sample);
      prevScroll = sample.scrollLeft;
      await page.waitForTimeout(32);
    }

    const withPlayhead = samples.filter((s) => s.hasPlayhead);
    expect(
      withPlayhead.length,
      "playhead should be lit for most of the capture window",
    ).toBeGreaterThan(40);

    const outOfView = withPlayhead.filter((s) => !s.inView);
    const deltas = withPlayhead.slice(1).map((s, i) => {
      const prev = withPlayhead[i];
      return Math.abs(s.scrollLeft - prev.scrollLeft);
    });
    deltas.sort((a, b) => a - b);
    const p95Delta = deltas[Math.floor(deltas.length * 0.95)] ?? 0;
    const maxDelta = deltas[deltas.length - 1] ?? 0;

    const report = {
      samples: samples.length,
      withPlayhead: withPlayhead.length,
      outOfView: outOfView.length,
      p95ScrollDeltaPx: p95Delta,
      maxScrollDeltaPx: maxDelta,
    };

    await page.evaluate((r) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).__playheadScrollReport = r;
    }, report);

    const outDir = path.join("e2e", "screenshots", "playhead-scroll");
    await page.screenshot({
      path: path.join(outDir, "playback-end.png"),
      fullPage: true,
    });

    expect(
      outOfView.length,
      `playhead left the cells viewport ${outOfView.length} times — ${JSON.stringify(report)}`,
    ).toBe(0);

    expect(
      p95Delta,
      `scroll pan should be smooth (p95 delta ${p95Delta}px) — ${JSON.stringify(report)}`,
    ).toBeLessThan(14);

    expect(
      maxDelta,
      `scroll should never jump (max delta ${maxDelta}px) — ${JSON.stringify(report)}`,
    ).toBeLessThan(28);
  });
});
