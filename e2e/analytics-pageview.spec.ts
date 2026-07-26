import { test, expect } from "@playwright/test";

// Verifies each hash screen reports its own pageview to Web Analytics. The remote
// script is blocked, so window.va stays the queueing stub from @vercel/analytics
// and every call lands in window.vaq where we can read it — no network, no real
// analytics traffic.

type Queued = [string, { route?: string; path?: string }?];

async function pageviews(page: import("@playwright/test").Page) {
  const q = (await page.evaluate(
    () => (window as unknown as { vaq?: Queued[] }).vaq ?? []
  )) as Queued[];
  const seen = q
    .filter(([name]) => name === "pageview")
    .map(([, p]) => `${p?.route} ${p?.path}`);
  return [...new Set(seen)];
}

test("each screen reports its own path, not /", async ({ page }) => {
  await page.route("**/script*.js", (r) => r.abort());
  await page.goto("/");

  // Auto-tracking must be off, or the script would also report "/" for every screen.
  await expect(page.locator("script[data-disable-auto-track='1']")).toHaveCount(1);
  expect(await pageviews(page)).toEqual(["/ /"]);

  const go = async (hash: string) => {
    await page.evaluate((h) => {
      window.location.hash = h;
    }, hash);
    await page.waitForTimeout(150);
  };

  await go("#/daily");
  await go("#/about");
  await go("#/sandbox");
  await go("#/sandbox?remix=ABC123");
  await go("#/versus?room=R7X2");
  await go("#/");

  expect(await pageviews(page)).toEqual([
    "/ /",
    "/daily /daily",
    "/about /about",
    "/sandbox /sandbox",
    "/sandbox/shared /sandbox/shared",
    "/versus/[room] /versus/R7X2",
  ]);
});
