import { test, expect } from "@playwright/test";
import path from "node:path";
import fs from "node:fs";

test.use({
  launchOptions: {
    args: ["--autoplay-policy=no-user-gesture-required"],
  },
});

/**
 * Multi-cell span notes (Roll/Riser/…) must use the same playhead chrome as
 * single-cell keys on the active column only — and onset hits must not hide
 * the other stamps in the hold (stacking flicker).
 */
test.describe("span playhead chrome", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "desktop-only span playhead QA");
  });

  test("roll start/mid/end match bass playhead chrome during playback", async ({
    page,
  }) => {
    await page.goto("/#/soundlab");
    await page.waitForSelector(".grid");

    for (const step of [0, 1, 2, 3]) {
      await page.locator(`button[data-sound="bass"][data-step="${step}"]`).first().click();
    }
    const roll = page.locator('button[data-sound="roll"][data-step="0"]').first();
    await roll.scrollIntoViewIfNeeded();
    await roll.click();
    await page.mouse.move(5, 5);

    await page.getByRole("button", { name: /play/i }).first().click();

    const seen = new Set<string>();
    const outDir = path.join("e2e", "screenshots", "span-playhead");
    fs.mkdirSync(outDir, { recursive: true });

    // 32-step @ ~100 BPM ≈ 150ms/slot — poll fast and long enough to catch end.
    for (let i = 0; i < 120 && seen.size < 3; i++) {
      const sample = await page.evaluate(() => {
        const rollCells = [
          ...document.querySelectorAll('button[data-sound="roll"]'),
        ].slice(0, 4);
        const rollPh = rollCells.find((el) =>
          el.classList.contains("cell--playhead"),
        );
        const normalPh = document.querySelector(
          'button[data-sound="bass"].cell--playhead',
        );
        if (!rollPh || !normalPh) return null;
        const part = ["start", "mid", "end"].find((p) =>
          rollPh.classList.contains(`cell--span-${p}`),
        );
        if (!part) return null;

        const read = (el: Element) => {
          const cs = getComputedStyle(el);
          return {
            bg: cs.backgroundColor,
            borderW: parseFloat(cs.borderTopWidth),
            borderStyle: cs.borderTopStyle,
            transform: cs.transform,
          };
        };

        // Onset chrome is on .cell__playhead-face (button stays untransformed so
        // the capsule doesn’t cover mid/end stamps).
        const rollChrome =
          part === "start"
            ? rollPh.querySelector(".cell__playhead-face")
            : rollPh;
        if (!rollChrome) return null;

        // Mid/end stamps must stay painted while the onset column is lit.
        const continuationShapesVisible =
          part !== "start"
            ? true
            : rollCells.slice(1).every((cell) => {
                const shape = cell.querySelector(".cell__shape");
                if (!shape) return false;
                const r = shape.getBoundingClientRect();
                const cs = getComputedStyle(shape);
                return (
                  r.width > 0 &&
                  r.height > 0 &&
                  cs.visibility !== "hidden" &&
                  cs.opacity !== "0" &&
                  cs.display !== "none"
                );
              });

        return {
          part,
          holding: document.querySelectorAll(".cell--span-holding").length,
          rollPhCount: rollCells.filter((el) =>
            el.classList.contains("cell--playhead"),
          ).length,
          normal: read(normalPh),
          roll: read(rollChrome),
          continuationShapesVisible,
          startHasFace: !!rollPh.querySelector(".cell__playhead-face"),
          startTransform: getComputedStyle(rollPh).transform,
        };
      });

      if (sample && !seen.has(sample.part)) {
        seen.add(sample.part);
        expect(sample.holding, "no span-holding wash").toBe(0);
        expect(sample.rollPhCount, "one roll column lit").toBe(1);
        expect(sample.roll.borderStyle).not.toBe("none");
        expect(sample.roll.borderW).toBeGreaterThanOrEqual(2);
        expect(sample.roll.bg).toBe(sample.normal.bg);
        expect(sample.roll.transform).not.toBe("none");
        expect(
          sample.continuationShapesVisible,
          "onset playhead must not hide other span stamps",
        ).toBe(true);
        if (sample.part === "start") {
          expect(sample.startHasFace).toBe(true);
          // Button itself must not lift — that stacks the capsule over mid/end.
          expect(sample.startTransform).toBe("none");
        }

        await page.mouse.move(5, 5);
        await page.locator('button[data-sound="roll"].cell--playhead').first().screenshot({
          path: path.join(outDir, `e2e-${sample.part}.png`),
        });
      }
      await page.waitForTimeout(40);
    }

    expect([...seen].sort()).toEqual(["end", "mid", "start"]);
  });
});
