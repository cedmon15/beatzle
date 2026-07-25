import { test, expect, type Page } from "@playwright/test";

// Visual QA + smoke for the feedback form on #/about. Web3Forms is mocked with
// page.route so these stay hermetic (and never send real mail). Screenshots land
// in e2e/screenshots/ prefixed by project name (desktop / tablet / phone).

const shot = (name: string) =>
  `e2e/screenshots/${test.info().project.name}-feedback-${name}`;

const ENDPOINT = "https://api.web3forms.com/submit";

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  // The cooldown persists across reloads; each test starts from a clean slate.
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("groovle-feedback-sent");
    } catch {
      /* storage disabled */
    }
  });
});

/** Capture the request body Web3Forms would have received. */
async function mockWeb3Forms(page: Page, sent: Record<string, unknown>[]) {
  await page.route(ENDPOINT, async (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, message: "Email sent" }),
    });
  });
}

test("the feedback button sits above the FAQ copy", async ({ page }) => {
  await page.goto("/#/about");

  const panel = page.locator(".feedback");
  const about = page.locator(".about");
  await expect(panel).toBeVisible();
  await expect(about).toBeVisible();

  const panelBox = await panel.boundingBox();
  const aboutBox = await about.boundingBox();
  expect(panelBox!.y).toBeLessThan(aboutBox!.y);

  await expect(
    page.getByRole("button", { name: /send feedback/i })
  ).toBeVisible();
  await page.screenshot({ path: `${shot("collapsed")}.png`, fullPage: true });
});

test("the form opens, gates on an empty message, and sends", async ({
  page,
}) => {
  const sent: Record<string, unknown>[] = [];
  await mockWeb3Forms(page, sent);
  await page.goto("/#/about");

  await page.getByRole("button", { name: /send feedback/i }).click();

  const message = page.getByLabel(/your feedback/i);
  await expect(message).toBeVisible();
  // Nothing typed yet — Send stays disabled.
  const send = page.getByRole("button", { name: /^send ▸$/i });
  await expect(send).toBeDisabled();
  await page.screenshot({ path: `${shot("open")}.png`, fullPage: true });

  await message.fill("The daily beat on hard mode is way too spicy.");
  await page.getByLabel(/your email/i).fill("player@example.com");
  await expect(send).toBeEnabled();
  await send.click();

  await expect(page.getByText(/thank you/i)).toBeVisible();
  await page.screenshot({ path: `${shot("sent")}.png`, fullPage: true });

  expect(sent).toHaveLength(1);
  expect(sent[0].message).toContain("way too spicy");
  expect(sent[0].replyto).toBe("player@example.com");
  expect(sent[0].subject).toBe("Beatzle feedback");
});

test("a blank email is sent without a Reply-To", async ({ page }) => {
  const sent: Record<string, unknown>[] = [];
  await mockWeb3Forms(page, sent);
  await page.goto("/#/about");

  await page.getByRole("button", { name: /send feedback/i }).click();
  await page.getByLabel(/your feedback/i).fill("Love it, no notes.");
  await page.getByRole("button", { name: /^send ▸$/i }).click();

  await expect(page.getByText(/thank you/i)).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(sent[0].replyto).toBeUndefined();
});

test("a failed send surfaces an error and keeps the draft", async ({ page }) => {
  await page.route(ENDPOINT, (route) =>
    route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({ success: false, message: "Access key invalid" }),
    })
  );
  await page.goto("/#/about");

  await page.getByRole("button", { name: /send feedback/i }).click();
  const message = page.getByLabel(/your feedback/i);
  await message.fill("This should fail to send.");
  await page.getByRole("button", { name: /^send ▸$/i }).click();

  await expect(page.getByRole("alert")).toContainText(/couldn't send/i);
  // The draft survives so nothing typed is lost on a retry.
  await expect(message).toHaveValue("This should fail to send.");
  await page.screenshot({ path: `${shot("error")}.png`, fullPage: true });
});

test("Cancel collapses back to the button", async ({ page }) => {
  await page.goto("/#/about");

  await page.getByRole("button", { name: /send feedback/i }).click();
  await expect(page.getByLabel(/your feedback/i)).toBeVisible();

  await page.getByRole("button", { name: /^cancel$/i }).click();
  await expect(page.getByLabel(/your feedback/i)).toBeHidden();
  await expect(
    page.getByRole("button", { name: /send feedback/i })
  ).toBeVisible();
});
