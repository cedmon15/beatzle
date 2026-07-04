import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/** Swap __GROOVLE_SITE_URL__ in HTML (in memory) and in dist/ SEO files at build time. */
function injectSiteUrl(siteUrl: string) {
  const normalized = siteUrl.replace(/\/$/, "");
  const apply = (text: string) => text.replaceAll("__GROOVLE_SITE_URL__", normalized);

  return {
    name: "inject-site-url",
    transformIndexHtml(html: string) {
      return apply(html);
    },
    closeBundle() {
      for (const file of ["robots.txt", "sitemap.xml"]) {
        const src = resolve(__dirname, "public", file);
        const out = resolve(__dirname, "dist", file);
        writeFileSync(out, apply(readFileSync(src, "utf8")));
      }
    },
  };
}

// Vite config for the Beatzle web app. The dev server port is fixed so the
// Playwright config (e2e/) can reliably target it during visual QA runs.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const siteUrl =
    env.VITE_SITE_URL?.replace(/\/$/, "") || "http://localhost:5173";

  if (mode === "production" && !env.VITE_SITE_URL) {
    console.warn(
      "[beatzle] Set VITE_SITE_URL in .env before deploy (see .env.example) so search/social links use your live URL."
    );
  }

  return {
    plugins: [react(), injectSiteUrl(siteUrl)],
    server: {
      port: 5173,
      strictPort: true,
    },
  };
});
