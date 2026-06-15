import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Vite config for the BeatMatch web app. The dev server port is fixed so the
// Playwright config (e2e/) can reliably target it during visual QA runs.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
  },
});
