import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

type DailyVote = "good" | "meh" | "bad";

interface DailyVoteRecord {
  date: string;
  vote: DailyVote;
  seed: number;
  genre: string;
  bpm: number;
  steps: number;
  sounds: string[];
  fresh: string[];
  /** Free-text why (especially useful for meh/bad when iterating the generator). */
  note?: string;
  /** Daily generation-experiment variant id used to generate this daily. */
  variant?: string;
  /** Resolved knob values used (snapshot for later analysis). Shape = GenKnobs. */
  knobs?: Record<string, unknown>;
}

// Vote pass 5 — first fully un-voted window (batch 4 covered offsets 100..199
// densely and wandered sparsely to ~299, so offset 300 = 2027-05-13 is fresh).
// Kept in its own file so each annotation round stays separable.
const DAILY_VOTES_PATH = resolve(__dirname, "data/daily-votes/daily-votes-7.txt");
const DAILY_VOTES_ROUTE = "/__daily-lab/votes";
const DAILY_VOTES_HEADER =
  "# Daily Lab votes — one JSON record per date; updated by the dev-only Daily Lab.\n";

function readDailyVotes(): DailyVoteRecord[] {
  if (!existsSync(DAILY_VOTES_PATH)) return [];
  return readFileSync(DAILY_VOTES_PATH, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.trimStart().startsWith("#"))
    .map((line) => JSON.parse(line) as DailyVoteRecord);
}

function isDailyVoteRecord(value: unknown): value is DailyVoteRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<DailyVoteRecord>;
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(record.date ?? "") &&
    (record.vote === "good" || record.vote === "meh" || record.vote === "bad") &&
    Number.isInteger(record.seed) &&
    typeof record.genre === "string" &&
    Number.isFinite(record.bpm) &&
    Number.isInteger(record.steps) &&
    Array.isArray(record.sounds) &&
    record.sounds.every((sound) => typeof sound === "string") &&
    Array.isArray(record.fresh) &&
    record.fresh.every((sound) => typeof sound === "string") &&
    (record.note === undefined || typeof record.note === "string") &&
    (record.variant === undefined || typeof record.variant === "string") &&
    (record.knobs === undefined ||
      (typeof record.knobs === "object" && record.knobs !== null))
  );
}

function writeDailyVotes(records: DailyVoteRecord[]): void {
  // Stable date ordering keeps the hand-inspectable dataset useful in diffs and scripts.
  const body = [...records]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((record) => JSON.stringify(record))
    .join("\n");
  writeFileSync(DAILY_VOTES_PATH, `${DAILY_VOTES_HEADER}${body}${body ? "\n" : ""}`);
}

/** Local file bridge for Daily Lab; configureServer means this never becomes a production API. */
function dailyLabVotes() {
  return {
    name: "daily-lab-votes",
    configureServer(server: {
      middlewares: {
        use: (
          handler: (
            req: import("node:http").IncomingMessage,
            res: import("node:http").ServerResponse,
            next: () => void
          ) => void
        ) => void;
      };
    }) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== DAILY_VOTES_ROUTE) {
          next();
          return;
        }

        res.setHeader("Content-Type", "application/json; charset=utf-8");
        if (req.method === "GET") {
          try {
            res.end(JSON.stringify(readDailyVotes()));
          } catch (error) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: `Could not read votes: ${String(error)}` }));
          }
          return;
        }

        if (req.method !== "POST") {
          res.statusCode = 405;
          res.setHeader("Allow", "GET, POST");
          res.end(JSON.stringify({ error: "Method not allowed" }));
          return;
        }

        let body = "";
        req.setEncoding("utf8");
        req.on("data", (chunk: string) => {
          body += chunk;
          if (body.length > 64 * 1024) req.destroy();
        });
        req.on("end", () => {
          try {
            const vote: unknown = JSON.parse(body);
            if (!isDailyVoteRecord(vote)) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: "Invalid Daily Lab vote" }));
              return;
            }
            // One row per date makes changing a rating an upsert, not a duplicate vote.
            const records = readDailyVotes().filter((record) => record.date !== vote.date);
            records.push(vote);
            writeDailyVotes(records);
            res.end(JSON.stringify(vote));
          } catch (error) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: `Could not save vote: ${String(error)}` }));
          }
        });
      });
    },
  };
}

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
    plugins: [
      react(),
      injectSiteUrl(siteUrl),
      ...(mode === "production" ? [] : [dailyLabVotes()]),
    ],
    server: {
      port: 5173,
      strictPort: true,
    },
  };
});
