import { test, expect } from "@playwright/test";

test.use({
  launchOptions: {
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--disable-features=OverlayScrollbar",
    ],
  },
});

/**
 * Multi-cell span playhead must never open a vertical scrollbar on the step
 * grid. overflow-x alone pairs overflow-y to `auto`, so playhead lift / hit
 * sparks used to flash a right-edge gutter.
 */
test.describe("grid wrap vertical scrollbar", () => {
  test("span playhead never opens a vertical scrollbar (desktop + phone)", async ({
    page,
  }, testInfo) => {
    const isPhone = testInfo.project.name === "phone";
    // Tablet shares desktop overflow rules for soundlab; skip the middle size.
    test.skip(
      testInfo.project.name === "tablet",
      "desktop + phone cover the overflow pairing",
    );

    await page.goto("/#/soundlab");
    await page.waitForSelector(".grid");

    await page.evaluate(() => {
      document.querySelector('button[data-sound="roll"][data-step="0"]')?.click();
      document.querySelector('button[data-sound="riser"][data-step="4"]')?.click();
    });
    await page.mouse.move(5, 5);

    const baseline = await page.evaluate(() => {
      const wrap = document.querySelector(".grid-wrap");
      if (!wrap) return null;
      const cs = getComputedStyle(wrap);
      return {
        overflowX: cs.overflowX,
        overflowY: cs.overflowY,
        vScrollbarW: wrap.offsetWidth - wrap.clientWidth,
      };
    });
    console.log(`[grid-vscroll] ${testInfo.project.name} baseline`, baseline);

    expect(baseline, "grid-wrap present").toBeTruthy();
    // Pairing fix: Y must stay clipped even when X scrolls (phone-scroll / wide).
    expect(baseline!.overflowY).toBe("hidden");
    expect(baseline!.vScrollbarW).toBe(0);

    // RAF logger inside the page catches fleeting gutters during playback.
    await page.evaluate(() => {
      const wrap = document.querySelector(".grid-wrap");
      (window as unknown as { __vscrollSpikes: unknown[] }).__vscrollSpikes = [];
      (window as unknown as { __vscrollStop: boolean }).__vscrollStop = false;
      const tick = () => {
        const w = window as unknown as {
          __vscrollStop: boolean;
          __vscrollSpikes: Array<Record<string, unknown>>;
        };
        if (w.__vscrollStop || !wrap) return;
        const vScrollbarW = wrap.offsetWidth - wrap.clientWidth;
        const oy = getComputedStyle(wrap).overflowY;
        if (vScrollbarW > 0 || oy !== "hidden") {
          const ph = document.querySelector(".cell--playhead");
          w.__vscrollSpikes.push({
            vScrollbarW,
            overflowY: oy,
            sound: ph?.getAttribute("data-sound"),
            step: ph?.getAttribute("data-step"),
            part: ph
              ? ["start", "mid", "end"].find((p) =>
                  ph.classList.contains(`cell--span-${p}`),
                ) || "single"
              : null,
            hit: ph?.classList.contains("cell--hit") ?? false,
          });
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    await page.getByRole("button", { name: /play/i }).first().click();

    const seenParts = new Set<string>();
    for (let i = 0; i < (isPhone ? 140 : 100); i++) {
      const sample = await page.evaluate(() => {
        const wrap = document.querySelector(".grid-wrap");
        const ph = document.querySelector(
          'button[data-sound="roll"].cell--playhead, button[data-sound="riser"].cell--playhead',
        );
        if (!wrap || !ph) return null;
        const part =
          ["start", "mid", "end"].find((p) =>
            ph.classList.contains(`cell--span-${p}`),
          ) || null;
        return {
          part,
          sound: ph.getAttribute("data-sound"),
          overflowY: getComputedStyle(wrap).overflowY,
          vScrollbarW: wrap.offsetWidth - wrap.clientWidth,
        };
      });
      if (sample?.part) {
        const key = `${sample.sound}:${sample.part}`;
        if (!seenParts.has(key)) {
          seenParts.add(key);
          console.log(`[grid-vscroll] ${testInfo.project.name} span hit`, sample);
        }
        expect(sample.overflowY, "overflow-y stays hidden on span playhead").toBe(
          "hidden",
        );
        expect(sample.vScrollbarW, "no vertical scrollbar gutter").toBe(0);
      }
      await page.waitForTimeout(40);
    }

    await page.evaluate(() => {
      (window as unknown as { __vscrollStop: boolean }).__vscrollStop = true;
    });
    const spikes = await page.evaluate(
      () =>
        (window as unknown as { __vscrollSpikes: unknown[] }).__vscrollSpikes ||
        [],
    );
    console.log(
      `[grid-vscroll] ${testInfo.project.name} spike frames`,
      spikes.length,
      spikes.slice(0, 5),
    );
    expect(spikes, "RAF logger saw no vertical scrollbar spikes").toEqual([]);
    expect(
      [...seenParts].some((k) => k.includes(":start")),
      "saw at least one span onset playhead",
    ).toBe(true);
    expect(
      [...seenParts].some((k) => k.includes(":mid") || k.includes(":end")),
      "saw span mid or end playhead",
    ).toBe(true);
  });
});
