import { defineConfig, devices } from "@playwright/test";

// Playwright is used here for dev-time visual QA of BeatMatch (not unit logic):
// it boots the Vite dev server, drives the game through its phases, and captures
// screenshots so the UI can be checked for the "vibrant, distinct, clear" goal.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  reporter: "list",
  use: {
    baseURL: "http://localhost:5173",
    viewport: { width: 1100, height: 900 },
    trace: "off",
  },
  // Responsive QA: the same flows are captured on a phone and a tablet (touch,
  // smaller viewports) alongside the laptop baseline so the mobile-first CSS can
  // be eyeballed in e2e/screenshots/. All three run on Chromium so only one
  // browser needs installing (tablet uses an iPad-portrait viewport + touch).
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    {
      name: "tablet",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 820, height: 1180 },
        isMobile: true,
        hasTouch: true,
      },
    },
    {
      name: "phone",
      use: { ...devices["Pixel 7"], defaultBrowserType: "chromium" },
    },
  ],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:5173",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
