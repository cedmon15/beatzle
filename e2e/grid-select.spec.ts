import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * Desktop marquee tool: drag a box to select placed shapes, then work the block
 * as one unit — drag it to MOVE it, Ctrl+V to repeat it one in-time interval on,
 * Ctrl+Z to take an edit back, Delete to clear it. The block stays selected
 * wherever it lands, so all three chain without re-banding.
 * Mouse-only, so the touch projects skip.
 */

const cell = (page: Page, sound: string, step: number): Locator =>
  page.locator(`button[data-sound="${sound}"][data-step="${step}"]`);

async function centerOf(loc: Locator): Promise<{ x: number; y: number }> {
  const b = await loc.boundingBox();
  if (!b) throw new Error("cell has no box");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Rubber-band a box over one cell so it becomes the selection. */
async function marqueeOver(page: Page, target: Locator) {
  const b = await target.boundingBox();
  if (!b) throw new Error("cell has no box");
  await page.mouse.move(b.x + 3, b.y + 3);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 3, b.y + b.height - 3, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator(".grid-select__frame")).toBeVisible();
}

test.describe("grid marquee select, move, repeat", () => {
  test.beforeEach(async ({}, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop",
      "marquee needs a fine pointer — touch projects never arm it",
    );
  });

  test("a drag moves the selection, leaving nothing behind", async ({
    page,
  }, testInfo) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    const source = cell(page, "bass", 0);
    await source.click();
    await expect(source).toHaveAttribute("aria-pressed", "true");

    await marqueeOver(page, source);

    // Drag the box one beat right. An empty grid has no rhythm to match yet, so
    // the in-time cue falls back to the beat — landing on 4 lights up.
    const from = await centerOf(source);
    const to = await centerOf(cell(page, "bass", 4));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });

    const ghost = page.locator(".grid-select__ghost");
    await expect(ghost).toBeVisible();
    await expect(ghost).toHaveClass(/grid-select__ghost--in-time/);
    console.log(`[grid-select] ${testInfo.project.name} landing is in time`);

    await page.mouse.up();

    await expect(cell(page, "bass", 4)).toHaveAttribute("aria-pressed", "true");
    // A drag relocates: the shape left step 0 rather than being duplicated.
    // Repeating a figure is Ctrl+V's job now.
    await expect(source).toHaveAttribute("aria-pressed", "false");
    // The landing preview goes; the frame stays, now over the moved block — so
    // it can be nudged again without drawing a fresh band.
    await expect(ghost).toHaveCount(0);
    const frame = page.locator(".grid-select__frame");
    await expect(frame).toBeVisible();
    const frameBox = (await frame.boundingBox())!;
    const landing = (await cell(page, "bass", 4).boundingBox())!;
    expect(Math.abs(frameBox.x - landing.x)).toBeLessThan(4);
  });

  test("an overlapping slide keeps the shapes it just wrote", async ({ page }) => {
    // [0,4] moved by +4 makes step 4 both a source and a destination. Vacating
    // sources blindly would erase the shape the move had just written there.
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    await cell(page, "bass", 0).click();
    await cell(page, "bass", 4).click();

    const a = (await cell(page, "bass", 0).boundingBox())!;
    const b = (await cell(page, "bass", 4).boundingBox())!;
    await page.mouse.move(a.x + 2, a.y + 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width - 2, b.y + b.height - 2, { steps: 8 });
    await page.mouse.up();

    const from = await centerOf(cell(page, "bass", 0));
    const to = await centerOf(cell(page, "bass", 4));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();

    const on = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button[data-sound="bass"]'))
        .filter((el) => el.getAttribute("aria-pressed") === "true")
        .map((el) => Number(el.getAttribute("data-step"))),
    );
    console.log("[grid-select] overlapping slide", on);
    expect(on).toEqual([4, 8]);
  });

  test("shapes with nowhere to go stay put rather than being deleted", async ({
    page,
  }) => {
    // A block dragged against the right edge only partly fits. The shapes that
    // can't land must stay exactly where they are — a move is a relocation,
    // never a silent delete.
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    for (const step of [12, 13, 14, 15]) await cell(page, "bass", step).click();

    const a = (await cell(page, "bass", 12).boundingBox())!;
    const d = (await cell(page, "bass", 15).boundingBox())!;
    await page.mouse.move(a.x + 2, a.y + 2);
    await page.mouse.down();
    await page.mouse.move(d.x + d.width - 2, d.y + d.height - 2, { steps: 8 });
    await page.mouse.up();

    // Drag the run right until the pointer clamps on the last column: only the
    // first shape has anywhere to land (12 → 15); 13/14/15 would fall off.
    const from = await centerOf(cell(page, "bass", 12));
    const to = await centerOf(cell(page, "bass", 15));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();

    const on = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button[data-sound="bass"]'))
        .filter((el) => el.getAttribute("aria-pressed") === "true")
        .map((el) => Number(el.getAttribute("data-step"))),
    );
    console.log("[grid-select] partial landing", on);
    // 12 moved onto 15; the three that had nowhere to go were left alone.
    expect(on).toEqual([13, 14, 15]);
  });

  test("the in-time cue follows the rhythm already on the grid", async ({
    page,
  }) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    // Three shapes one step apart. The block wants to land one step after the
    // last of them (+3), not on the beat.
    for (const step of [0, 1, 2]) await cell(page, "bass", step).click();

    const first = await cell(page, "bass", 0).boundingBox();
    const third = await cell(page, "bass", 2).boundingBox();
    if (!first || !third) throw new Error("cells missing");
    await page.mouse.move(first.x + 2, first.y + 2);
    await page.mouse.down();
    await page.mouse.move(third.x + third.width - 2, third.y + third.height - 2, {
      steps: 8,
    });
    await page.mouse.up();
    await expect(page.locator(".grid-select__frame")).toBeVisible();

    const ghost = page.locator(".grid-select__ghost");
    const from = await centerOf(cell(page, "bass", 0));
    const offBeat = await centerOf(cell(page, "bass", 4));
    const inTime = await centerOf(cell(page, "bass", 3));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();

    // +4 lands on the beat but leaves a hole in the run — no cue.
    await page.mouse.move(offBeat.x, offBeat.y, { steps: 8 });
    await expect(ghost).not.toHaveClass(/grid-select__ghost--in-time/);

    // +3 continues the run — the one placement this grid is asking for.
    await page.mouse.move(inTime.x, inTime.y, { steps: 8 });
    await expect(ghost).toHaveClass(/grid-select__ghost--in-time/);

    await page.mouse.up();
    // The run moved wholesale: 0,1,2 vacated, 3,4,5 filled.
    const on = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button[data-sound="bass"]'))
        .filter((el) => el.getAttribute("aria-pressed") === "true")
        .map((el) => Number(el.getAttribute("data-step"))),
    );
    expect(on).toEqual([3, 4, 5]);
  });

  test("a box can be drawn from anywhere on the page", async ({ page }) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    const source = cell(page, "bass", 0);
    await source.click();

    const panel = await page.locator(".grid-wrap-frame").first().boundingBox();
    const b = await source.boundingBox();
    if (!panel || !b) throw new Error("no boxes");

    // Press on the bare page background, well outside the grid panel, and sweep
    // in. The band lives on <body>, so it draws over everything it crosses.
    const startX = Math.max(8, panel.x - 80);
    await page.mouse.move(startX, b.y - 60);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width - 3, b.y + b.height - 3, { steps: 10 });

    const band = page.locator("body > .grid-select__marquee");
    await expect(band).toBeVisible();
    const bandBox = await band.boundingBox();
    expect(bandBox!.x).toBeLessThan(panel.x);
    await page.mouse.up();

    await expect(page.locator(".grid-select__frame")).toBeVisible();
  });

  test("page controls keep their own drags", async ({ page }) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    // The tempo slider is a drag target of its own — a band must not hijack it.
    const slider = page.locator('input[type="range"]').first();
    const s = await slider.boundingBox();
    if (!s) throw new Error("no slider");
    await page.mouse.move(s.x + s.width * 0.4, s.y + s.height / 2);
    await page.mouse.down();
    await page.mouse.move(s.x + s.width * 0.8, s.y + s.height / 2, { steps: 8 });
    await expect(page.locator(".grid-select__marquee")).toHaveCount(0);
    await page.mouse.up();
  });

  test("chains drags to nudge a punch along, leaving no trail", async ({
    page,
  }) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    await cell(page, "bass", 0).click();

    // Band once, then walk the shape forward a beat at a time. Each drop hands
    // the selection to the block where it landed, so every later step is a drag
    // straight from there — no re-banding in between.
    await marqueeOver(page, cell(page, "bass", 0));
    for (const step of [4, 8, 12]) {
      const from = await centerOf(cell(page, "bass", step - 4));
      const to = await centerOf(cell(page, "bass", step));
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await page.mouse.up();
      await expect(cell(page, "bass", step)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(page.locator(".grid-select__frame")).toBeVisible();
    }

    // One shape walked to the end, not four shapes left in its wake.
    const on = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button[data-sound="bass"]'))
        .filter((el) => el.getAttribute("aria-pressed") === "true")
        .map((el) => Number(el.getAttribute("data-step"))),
    );
    expect(on).toEqual([12]);
  });

  test("Ctrl+V walks the selection across the bar and stops at the end", async ({
    page,
  }) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    const source = cell(page, "bass", 0);
    await source.click();
    await marqueeOver(page, source);

    // An empty grid has no rhythm yet, so the first paste falls back to the
    // beat; from there the lane's own spacing keeps the walk on 4s.
    for (const step of [4, 8, 12]) {
      await page.keyboard.press("Control+v");
      await expect(cell(page, "bass", step)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    }

    // Step 16 is off a 16-step grid: the walk stops rather than truncating, and
    // says so — the frame flashes red and shakes instead of doing nothing.
    await page.keyboard.press("Control+v");
    const frame = page.locator(".grid-select__frame");
    await expect(frame).toHaveClass(/grid-select__frame--blocked/);
    await expect(page.locator(".grid-select__tag")).toHaveClass(
      /grid-select__tag--blocked/,
    );

    const on = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button[data-sound="bass"]'))
        .filter((el) => el.getAttribute("aria-pressed") === "true")
        .map((el) => Number(el.getAttribute("data-step"))),
    );
    console.log("[grid-select] ctrl+V walk", on);
    expect(on).toEqual([0, 4, 8, 12]);

    // The selection survives the refusal — nothing to re-band, just undo or
    // drag from where it is.
    await expect(frame).toBeVisible();
  });

  test("the refusal shake replays on a second blocked press", async ({
    page,
  }) => {
    // The animation runs on a keyed remount, so a repeat press has to produce a
    // new element — otherwise the second Ctrl+V looks exactly like a dead key.
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    await cell(page, "bass", 12).click();
    await marqueeOver(page, cell(page, "bass", 12));

    // 12 + 4 is off a 16-step grid, so every press here is refused.
    await page.keyboard.press("Control+v");
    const first = await page
      .locator(".grid-select__frame--blocked")
      .evaluate((el) => el.getAttribute("style"));
    const firstHandle = await page.locator(".grid-select__frame").elementHandle();

    await page.keyboard.press("Control+v");
    const secondHandle = await page.locator(".grid-select__frame").elementHandle();
    const second = await page
      .locator(".grid-select__frame--blocked")
      .evaluate((el) => el.getAttribute("style"));

    // Same box, new element — the shake starts over rather than sitting idle.
    expect(second).toBe(first);
    expect(
      await page.evaluate(
        ([a, b]) => a === b,
        [firstHandle, secondHandle] as const,
      ),
    ).toBe(false);
  });

  test("the shortcut tag names the paste key and follows the block", async ({
    page,
  }) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    // No selection, no tag — it's chrome for a live block, not a toolbar.
    await expect(page.locator(".grid-select__tag")).toHaveCount(0);

    await cell(page, "bass", 0).click();
    await marqueeOver(page, cell(page, "bass", 0));

    const tag = page.locator(".grid-select__tag");
    await expect(tag).toBeVisible();
    await expect(tag).toHaveText(/Ctrl\+V|⌘V/);

    // It sits over the block, not parked in a corner of the page.
    const before = (await tag.boundingBox())!;
    const source = (await cell(page, "bass", 0).boundingBox())!;
    expect(Math.abs(before.x + before.width / 2 - (source.x + source.width / 2)))
      .toBeLessThan(20);

    // …and it travels with the block when Ctrl+V walks it along.
    await page.keyboard.press("Control+v");
    const after = (await tag.boundingBox())!;
    expect(after.x).toBeGreaterThan(before.x);
  });

  test("Ctrl+V repeats a whole block, lanes and all", async ({ page }) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    // A two-lane, two-step figure — the unit a marquee exists to move.
    await cell(page, "bass", 0).click();
    await cell(page, "snare", 2).click();

    const start = (await cell(page, "bass", 0).boundingBox())!;
    const end = (await cell(page, "snare", 2).boundingBox())!;
    await page.mouse.move(start.x + 2, start.y + 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width - 2, end.y + end.height - 2, {
      steps: 8,
    });
    await page.mouse.up();
    await expect(page.locator(".grid-select__frame")).toBeVisible();

    // Two shapes two apart read as a run of gap 2, so the copy lands +4.
    await page.keyboard.press("Control+v");
    await expect(cell(page, "bass", 4)).toHaveAttribute("aria-pressed", "true");
    await expect(cell(page, "snare", 6)).toHaveAttribute("aria-pressed", "true");
    // Originals untouched, as with every copy this tool makes.
    await expect(cell(page, "bass", 0)).toHaveAttribute("aria-pressed", "true");
    await expect(cell(page, "snare", 2)).toHaveAttribute("aria-pressed", "true");
  });

  test("Ctrl+V never lands a wide block on top of itself", async ({ page }) => {
    // Odd two-row marquee: lane rhythm can report a 1-step phase shorter than
    // the box. Paste must raise that to a slot the whole block clears — never
    // overlap the selection frame it just left.
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    await cell(page, "bass", 0).click();
    await cell(page, "bass", 4).click();
    await cell(page, "snare", 1).click();

    const start = (await cell(page, "bass", 0).boundingBox())!;
    const end = (await cell(page, "snare", 1).boundingBox())!;
    const far = (await cell(page, "bass", 4).boundingBox())!;
    await page.mouse.move(start.x + 2, start.y + 2);
    await page.mouse.down();
    await page.mouse.move(
      Math.max(end.x + end.width, far.x + far.width) - 2,
      Math.max(end.y + end.height, far.y + far.height) - 2,
      { steps: 10 },
    );
    await page.mouse.up();
    await expect(page.locator(".grid-select__frame")).toBeVisible();

    const before = (await page.locator(".grid-select__frame").boundingBox())!;
    await page.keyboard.press("Control+v");

    // Whole block cleared the original span [0..4] → lands at +5 (one-block
    // clearance when phase is shorter than the box).
    await expect(cell(page, "bass", 5)).toHaveAttribute("aria-pressed", "true");
    await expect(cell(page, "bass", 9)).toHaveAttribute("aria-pressed", "true");
    await expect(cell(page, "snare", 6)).toHaveAttribute("aria-pressed", "true");
    // Nothing new inside the old box.
    await expect(cell(page, "bass", 1)).toHaveAttribute("aria-pressed", "false");
    await expect(cell(page, "bass", 2)).toHaveAttribute("aria-pressed", "false");
    await expect(cell(page, "bass", 3)).toHaveAttribute("aria-pressed", "false");

    const after = (await page.locator(".grid-select__frame").boundingBox())!;
    expect(after.x).toBeGreaterThanOrEqual(before.x + before.width - 2);
  });

  test("Ctrl+Z takes back a move, then the click before it", async ({
    page,
  }) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    const source = cell(page, "bass", 0);
    await source.click();
    await marqueeOver(page, source);

    const from = await centerOf(source);
    const to = await centerOf(cell(page, "bass", 8));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
    await expect(cell(page, "bass", 8)).toHaveAttribute("aria-pressed", "true");

    // One press puts the moved block back where it started.
    await page.keyboard.press("Control+z");
    await expect(cell(page, "bass", 8)).toHaveAttribute("aria-pressed", "false");
    await expect(source).toHaveAttribute("aria-pressed", "true");

    // Undo isn't marquee-only — the next press walks back the plain cell click.
    await page.keyboard.press("Control+z");
    await expect(source).toHaveAttribute("aria-pressed", "false");

    // Nothing left in the stack: an extra press is a no-op, not a crash.
    await page.keyboard.press("Control+z");
    await expect(source).toHaveAttribute("aria-pressed", "false");
  });

  test("Ctrl+Z after Delete brings the shapes back, still selected", async ({
    page,
  }) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    const source = cell(page, "bass", 0);
    await source.click();
    await marqueeOver(page, source);
    await page.keyboard.press("Delete");
    await expect(source).toHaveAttribute("aria-pressed", "false");

    await page.keyboard.press("Control+z");
    await expect(source).toHaveAttribute("aria-pressed", "true");
    // Restored selected, so a mis-Delete is one keypress from being re-tried.
    await expect(page.locator(".grid-select__frame")).toBeVisible();
  });

  test("Delete on a selection clears it", async ({ page }) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    const source = cell(page, "bass", 0);
    await source.click();
    await marqueeOver(page, source);
    await page.keyboard.press("Delete");

    await expect(source).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(".grid-select__frame")).toHaveCount(0);
  });

  test("Delete tumbles the block off the grid", async ({ page }) => {
    // Deleting a selection reads as the same physical act as toggling each of
    // its cells off: the shapes detach and fall, they don't blink out.
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    const a = cell(page, "bass", 0);
    const b = cell(page, "bass", 1);
    await a.click();
    await b.click();

    const box = await a.boundingBox();
    const end = await b.boundingBox();
    if (!box || !end) throw new Error("cells have no box");
    await page.mouse.move(box.x + 3, box.y + 3);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width - 3, end.y + end.height - 3, {
      steps: 6,
    });
    await page.mouse.up();
    await expect(page.locator(".grid-select__frame")).toBeVisible();

    await page.keyboard.press("Delete");

    // One ghost per deleted shape, and they're actually simulating — the rAF
    // physics moves them, rather than a static overlay sitting on the cells.
    const particles = page.locator(".clear-burst__particle");
    await expect(particles).toHaveCount(2);
    const first = await particles.first().boundingBox();
    await expect
      .poll(async () => (await particles.first().boundingBox())?.y ?? 0, {
        timeout: 2000,
      })
      .not.toBe(first?.y ?? 0);

    await expect(a).toHaveAttribute("aria-pressed", "false");
    await expect(b).toHaveAttribute("aria-pressed", "false");
  });

  test("moving into a multi-cell lane snaps to that lane's onset", async ({
    page,
  }) => {
    // Sound Lab carries the full catalog, including the span-4 Roll. Every tile
    // of a hold reports its onset in data-step, so target the onset tile.
    await page.goto("/#/soundlab");
    await page.waitForSelector(".grid");

    const source = page.locator(
      'button[data-sound="roll"][data-step="0"].cell--span-start',
    );
    await source.click();
    await expect(source).toHaveAttribute("aria-pressed", "true");
    await marqueeOver(page, source);

    // Aim five columns right (Boom's lane gives a per-step x). A span-4 lane can
    // only hold an onset every 4 steps, so the note must land on 4 — never as an
    // invisible, unclickable bit on 5.
    const from = await centerOf(source);
    const column5 = await centerOf(cell(page, "bass", 5));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(column5.x, from.y, { steps: 10 });
    await page.mouse.up();

    const onsets = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(
          'button[data-sound="roll"].cell--span-start',
        ),
      )
        .filter((el) => el.getAttribute("aria-pressed") === "true")
        .map((el) => Number(el.getAttribute("data-step"))),
    );
    console.log("[grid-select] roll onsets", onsets);
    expect(onsets).toEqual([4]);
  });

  test("dragging to the edge of a wide grid pans it (no manual scroll)", async ({
    page,
  }) => {
    // Sound Lab shares the versus 32-step grid: wider than the panel, so the
    // whole point is reaching bar 2 without letting go to scroll first. Narrow
    // the window so the row overflows by several columns, not a stray pixel.
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto("/#/soundlab");
    await page.waitForSelector(".grid");
    const wrap = page.locator(".grid-wrap").first();
    const overflow = await wrap.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    test.skip(overflow < 40, "grid fits this viewport — nothing to pan");

    const source = cell(page, "bass", 0);
    await source.click();
    await marqueeOver(page, source);

    // Furthest step the pointer could reach without ever scrolling.
    const reachableUnaided = await page.evaluate(() => {
      const w = document.querySelector(".grid-wrap")!.getBoundingClientRect();
      return Math.max(
        ...Array.from(
          document.querySelectorAll('button[data-sound="bass"][data-step]'),
        )
          .filter((el) => el.getBoundingClientRect().left < w.right)
          .map((el) => Number(el.getAttribute("data-step"))),
      );
    });

    const from = await centerOf(source);
    const wrapBox = await wrap.boundingBox();
    if (!wrapBox) throw new Error("no wrap box");

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    // Park the pointer inside the right edge zone and hold — the RAF ramp pans.
    await page.mouse.move(wrapBox.x + wrapBox.width - 12, from.y, { steps: 10 });
    await page.waitForFunction(
      () => (document.querySelector(".grid-wrap")?.scrollLeft ?? 0) > 120,
      undefined,
      { timeout: 4000 },
    );
    const scrolled = await wrap.evaluate((el) => el.scrollLeft);
    console.log("[grid-select] auto-scrolled to", scrolled);
    await page.mouse.up();

    const stamped = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button[data-sound="bass"]'))
        .filter((el) => el.getAttribute("aria-pressed") === "true")
        .map((el) => Number(el.getAttribute("data-step"))),
    );
    console.log("[grid-select] bass steps", stamped, "unaided", reachableUnaided);
    // The shape moved, so step 0 is empty — and it landed past the columns the
    // pointer could have reached on its own.
    expect(stamped).not.toContain(0);
    expect(Math.max(...stamped)).toBeGreaterThan(reachableUnaided);
  });

  test("a band held at the right edge stops at the last column", async ({
    page,
  }) => {
    // The overlay boxes are absolutely positioned inside the scrollport, so an
    // unclamped rubber band would keep growing the content it is measured
    // against and auto-scroll would run off the end of the grid forever.
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto("/#/soundlab");
    await page.waitForSelector(".grid");
    const wrap = page.locator(".grid-wrap").first();
    const before = await wrap.evaluate((el) => ({
      max: el.scrollWidth - el.clientWidth,
      width: el.scrollWidth,
    }));
    test.skip(before.max < 40, "grid fits this viewport — nothing to pan");

    const wrapBox = await wrap.boundingBox();
    const start = await centerOf(cell(page, "bass", 0));
    if (!wrapBox) throw new Error("no wrap box");

    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(wrapBox.x + wrapBox.width - 8, start.y, { steps: 10 });
    // Hold well past the time it takes to ramp across the whole grid.
    await page.waitForTimeout(2000);
    const after = await wrap.evaluate((el) => ({
      left: el.scrollLeft,
      width: el.scrollWidth,
    }));
    await page.mouse.up();

    console.log("[grid-select] edge hold", before, after);
    expect(after.width).toBeLessThanOrEqual(before.width + 2);
    expect(after.left).toBeLessThanOrEqual(before.max + 2);
  });

  test("works on the versus build grid — the case it exists for", async ({
    page,
  }) => {
    // Minimal mock of the battle backend (see versus.spec.ts for the full
    // harness): one room parked in the build phase with a 5-sound kit.
    const room = {
      id: "BATTLE",
      phase: "build",
      matchMode: "standard",
      judge: "algo",
      bpm: 110,
      steps: 32,
      buildSeconds: 180,
      buildDeadline: Date.now() + 180_000,
      seed: 12345,
      kit: ["bass", "hat", "clap", "openHat", "sub"],
      players: [
        {
          name: "You",
          ready: true,
          you: true,
          submitted: false,
          closedVoting: false,
          connected: true,
          bpm: 110,
        },
        {
          name: "Ada",
          ready: true,
          you: false,
          submitted: false,
          closedVoting: false,
          connected: true,
          bpm: 110,
        },
      ],
      isQueueMatch: false,
      you: 0,
    };
    await page.route("**/api/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, serverNow: Date.now(), room }),
      }),
    );
    await page.goto("/#/versus?room=BATTLE");
    await page.waitForSelector(".grid--selectable");

    // Two kicks a beat apart, then work the pair across to the next bar.
    await cell(page, "bass", 0).click();
    await cell(page, "bass", 4).click();

    const a = await cell(page, "bass", 0).boundingBox();
    const b = await cell(page, "bass", 4).boundingBox();
    if (!a || !b) throw new Error("cells missing");
    await page.mouse.move(a.x + 2, a.y + 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width - 2, b.y + b.height - 2, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator(".grid-select__frame")).toBeVisible();

    const from = await centerOf(cell(page, "bass", 0));
    const to = await centerOf(cell(page, "bass", 8));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    // A pair four apart continues itself eight apart — that's the lit landing.
    await expect(page.locator(".grid-select__ghost")).toHaveClass(
      /grid-select__ghost--in-time/,
    );
    await page.screenshot({
      path: "e2e/screenshots/desktop-versus-grid-select.png",
    });
    await page.mouse.up();

    // The drag relocated the pair into bar 2…
    let on = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button[data-sound="bass"]'))
        .filter((el) => el.getAttribute("aria-pressed") === "true")
        .map((el) => Number(el.getAttribute("data-step"))),
    );
    expect(on).toEqual([8, 12]);

    // …and Ctrl+V repeats it a further eight on, still inside the 32-step grid.
    await page.keyboard.press("Control+v");
    on = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button[data-sound="bass"]'))
        .filter((el) => el.getAttribute("aria-pressed") === "true")
        .map((el) => Number(el.getAttribute("data-step"))),
    );
    console.log("[grid-select] versus bass steps", on);
    expect(on).toEqual([8, 12, 16, 20]);
  });

  test("Ctrl+V keeps the block on screen on the wide grid", async ({ page }) => {
    // The 32-step row is wider than the panel. A paste walking into bar 2 used
    // to land out of sight — shapes you only found when Clear rained them in
    // from off-screen. The grid has to follow the block.
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto("/#/soundlab");
    await page.waitForSelector(".grid");
    const wrap = page.locator(".grid-wrap").first();
    const overflow = await wrap.evaluate((el) => el.scrollWidth - el.clientWidth);
    test.skip(overflow < 40, "grid fits this viewport — nothing to pan");

    await cell(page, "bass", 0).click();
    await marqueeOver(page, cell(page, "bass", 0));
    for (let i = 0; i < 6; i++) await page.keyboard.press("Control+v");

    const report = await page.evaluate(() => {
      const w = document.querySelector(".grid-wrap")!;
      const box = w.getBoundingClientRect();
      const on = Array.from(
        document.querySelectorAll('button[data-sound="bass"]'),
      ).filter((el) => el.getAttribute("aria-pressed") === "true");
      const last = on[on.length - 1]!.getBoundingClientRect();
      return {
        steps: on.map((el) => Number((el as HTMLElement).dataset.step)),
        lastVisible: last.right <= box.right + 1 && last.left >= box.left - 1,
        scrollLeft: w.scrollLeft,
      };
    });
    console.log("[grid-select] paste follow", JSON.stringify(report));

    // Everything stayed on the grid (nothing written past step 31)…
    expect(Math.max(...report.steps)).toBeLessThan(32);
    // …and the wrap panned so the newest paste is actually in view.
    expect(report.scrollLeft).toBeGreaterThan(0);
    expect(report.lastVisible).toBe(true);
  });

  test("marquee and landing read correctly mid-drag (screenshot)", async ({
    page,
  }) => {
    await page.goto("/#/sandbox");
    await page.waitForSelector(".grid");

    await cell(page, "bass", 0).click();
    await cell(page, "bass", 2).click();
    await cell(page, "snare", 2).click();

    const start = await cell(page, "bass", 0).boundingBox();
    const end = await cell(page, "snare", 2).boundingBox();
    if (!start || !end) throw new Error("cells missing");

    // Rubber band across two lanes and three steps, captured mid-gesture.
    await page.mouse.move(start.x + 2, start.y + 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width - 2, end.y + end.height - 2, {
      steps: 10,
    });
    await expect(page.locator(".grid-select__marquee")).toBeVisible();
    await page.screenshot({
      path: "e2e/screenshots/desktop-grid-select-marquee.png",
    });
    await page.mouse.up();

    await expect(page.locator(".grid-select__frame")).toBeVisible();

    // Now drag the block a bar's worth and capture the lit landing.
    const from = await centerOf(cell(page, "bass", 0));
    const to = await centerOf(cell(page, "bass", 8));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await expect(page.locator(".grid-select__ghost")).toHaveClass(
      /grid-select__ghost--in-time/,
    );
    await page.screenshot({
      path: "e2e/screenshots/desktop-grid-select-stamp.png",
    });
    await page.mouse.up();

    await expect(cell(page, "bass", 8)).toHaveAttribute("aria-pressed", "true");
    await expect(cell(page, "bass", 10)).toHaveAttribute("aria-pressed", "true");
    await expect(cell(page, "snare", 10)).toHaveAttribute("aria-pressed", "true");
    // The block moved: bar 1 is empty again.
    await expect(cell(page, "bass", 0)).toHaveAttribute("aria-pressed", "false");
    await expect(cell(page, "snare", 2)).toHaveAttribute("aria-pressed", "false");
  });
});
