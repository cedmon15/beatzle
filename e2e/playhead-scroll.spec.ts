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
    /** Playhead offset within the row's content box — falls back when unlit. */
    playheadX: number;
    /** Playhead cell width (≈ one slot) and full scrollable content width. */
    playheadW: number;
    contentW: number;
  };

  /**
   * Record scroll/playhead state in-page on requestAnimationFrame for `ms`.
   *
   * Sampling from Node instead (one `evaluate` round trip per sample) cannot
   * observe a 60fps pan: the round trips cost several ms each, so samples land
   * ~53ms apart no matter what timeout you ask for, and a perfectly smooth pan
   * reads as a series of large jumps. Collecting frame-by-frame in the page and
   * shipping the trace back once measures what the player actually sees.
   */
  async function recordTrace(
    wrap: import("@playwright/test").Locator,
    ms: number,
  ): Promise<Sample[]> {
    return wrap.evaluate(
      (el: HTMLElement, duration: number) =>
        new Promise<Sample[]>((resolve) => {
          const out: Sample[] = [];
          const start = performance.now();
          const cs = getComputedStyle(el);
          const labelW = parseFloat(cs.getPropertyValue("--label-w")) || 36;
          const row = el.querySelector(".grid__row");
          const rowGap = row ? parseFloat(getComputedStyle(row).gap) || 12 : 12;
          const padL = parseFloat(cs.paddingLeft) || 0;
          const padR = parseFloat(cs.paddingRight) || 0;

          const tick = () => {
            const t = performance.now() - start;
            const wrapRect = el.getBoundingClientRect();
            const cellsLeft = wrapRect.left + padL + labelW + rowGap;
            const cellsRight = wrapRect.right - padR;
            const playhead = el.querySelector(".cell--playhead");

            let hasPlayhead = false;
            let inView = false;
            let playheadX = 0;
            let playheadW = 0;
            if (playhead) {
              hasPlayhead = true;
              const ph = playhead.getBoundingClientRect();
              const margin = 2;
              inView =
                ph.right > cellsLeft + margin &&
                ph.left < cellsRight - margin &&
                ph.bottom > wrapRect.top &&
                ph.top < wrapRect.bottom;
              // Content-box coordinate, so it advances monotonically through the
              // bar and only ever moves backwards when the loop restarts.
              playheadX = ph.left - wrapRect.left + el.scrollLeft;
              playheadW = ph.width;
            }

            out.push({
              t,
              scrollLeft: el.scrollLeft,
              hasPlayhead,
              inView,
              playheadX,
              playheadW,
              contentW: el.scrollWidth,
            });
            if (t < duration) requestAnimationFrame(tick);
            else resolve(out);
          };
          requestAnimationFrame(tick);
        }),
      ms,
    );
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

    // ~2 bars at 100 BPM, 16 slots.
    const samples = await recordTrace(wrap, 4800);

    const withPlayhead = samples.filter((s) => s.hasPlayhead);
    expect(
      withPlayhead.length,
      "playhead should be lit for most of the capture window",
    ).toBeGreaterThan(40);

    // The loop boundary is a discontinuity, not a stutter in the follow: the row
    // is already scrolled to max as the playhead runs into the last slots (so it
    // rides the right edge), then it snaps back to step 0 and the pan chases it
    // left. Steady-state measurements below exclude that boundary — the tail of
    // the bar through the catch-up after the restart.
    //
    // The old 53ms-apart sampling never landed inside this window, which is why
    // it reported a clean 0 out-of-view; at rAF resolution it is a few frames.
    const TAIL_SLOTS = 2.5;
    const REWIND_SETTLE_MS = 250;
    const rewindTimes: number[] = [];
    for (let i = 1; i < withPlayhead.length; i++) {
      if (withPlayhead[i].playheadX < withPlayhead[i - 1].playheadX - 20) {
        rewindTimes.push(withPlayhead[i].t);
      }
    }
    const atBarTail = (s: Sample) =>
      s.playheadW > 0 &&
      s.playheadX + s.playheadW >= s.contentW - TAIL_SLOTS * s.playheadW;
    const settlingAfterRewind = (s: Sample) =>
      rewindTimes.some((rt) => s.t >= rt && s.t - rt <= REWIND_SETTLE_MS);

    const steady = withPlayhead.filter(
      (s) => !atBarTail(s) && !settlingAfterRewind(s),
    );
    const outOfView = steady.filter((s) => !s.inView);

    // Forward deltas only — a negative step is the rewind itself.
    const deltas: number[] = [];
    let maxDeltaAt = 0;
    let maxDelta = 0;
    for (let i = 1; i < steady.length; i++) {
      const d = steady[i].scrollLeft - steady[i - 1].scrollLeft;
      if (d < 0) continue;
      deltas.push(d);
      if (d > maxDelta) {
        maxDelta = d;
        maxDeltaAt = Math.round(steady[i].t);
      }
    }
    deltas.sort((a, b) => a - b);
    const p95Delta = deltas[Math.floor(deltas.length * 0.95)] ?? 0;

    const report = {
      samples: samples.length,
      withPlayhead: withPlayhead.length,
      rewinds: rewindTimes.length,
      rewindTimes: rewindTimes.map((t) => Math.round(t)),
      steady: steady.length,
      outOfView: outOfView.length,
      outOfViewTimes: outOfView.map((s) => Math.round(s.t)),
      p95ScrollDeltaPx: p95Delta,
      maxScrollDeltaPx: maxDelta,
      maxScrollDeltaAtMs: maxDeltaAt,
      captureMs: Math.round(samples[samples.length - 1]?.t ?? 0),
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
