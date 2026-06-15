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
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:5173",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
