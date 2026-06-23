import { expect, test } from "@playwright/test";
import path from "node:path";

/** Reach the daily result modal with the Remix CTA (4th submit). */
async function openDailyRemixResult(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /daily puzzle/i }).click();

  const cells = page.getByRole("button", { name: /step/i });
  for (let i = 0; i < 3; i++) {
    await cells.nth(i).click();
    await page.getByRole("button", { name: /check it/i }).click();
    if (i < 2) await expect(page.locator(".attempt-tip")).toBeVisible();
  }

  const result = page.getByRole("dialog", { name: /results/i });
  await result.getByRole("button", { name: /keep playing/i }).click();
  await cells.nth(3).click();
  await page.getByRole("button", { name: /check it/i }).click();
  await expect(result).toBeVisible();
  await expect(result.getByRole("button", { name: /^remix$/i })).toBeVisible();
  return result;
}

test("remix pulse — capture action row frames", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only pulse QA");

  const result = await openDailyRemixResult(page);

  // Let the entrance pop finish so we only judge the CTA pulse.
  await page.waitForTimeout(400);

  const actions = result.locator(".result__actions");
  const out = path.join("e2e", "screenshots", "remix-pulse");

  await result.screenshot({
    path: path.join(out, "result-full-t0.png"),
  });
  await actions.screenshot({
    path: path.join(out, "actions-t0.png"),
  });

  // Peak of the pulse loop (2.2s cycle → sample at 1.1s).
  await page.waitForTimeout(1100);
  await result.screenshot({
    path: path.join(out, "result-full-peak.png"),
  });
  await actions.screenshot({
    path: path.join(out, "actions-peak.png"),
  });
});
