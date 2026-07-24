/**
 * Local backend for the multiplayer modes, without `vercel dev`.
 *
 *   npm run dev        # terminal 1 — Vite on :5173 (unchanged)
 *   npm run dev:api    # terminal 2 — this: serves :3000
 *   open http://localhost:3000
 *
 * It runs the real Vercel functions in api/ (same handlers, same Upstash Redis,
 * same CAS and rate limiting) behind a plain Node http server, and reverse
 * proxies everything that isn't /api/* to the Vite dev server so one origin
 * serves both — which is what the app expects, since it calls same-origin /api.
 *
 * Why not just `vercel dev`: it works, but it cold-compiles a fresh child
 * process per function and on Windows that has been observed spraying libuv
 * assertion failures and wedging for minutes at a time under the ~1.5s polling
 * a versus/party match does. This has no per-request process, so a nine-player
 * party stays responsive. `vercel dev` remains the higher-fidelity option (it
 * is the real Vercel router); use it when you want to check routing/headers,
 * and use this when you want to actually play the game.
 *
 * Vite does not need to be running: the bots in scripts/party-bots.ts only
 * touch /api, so this alone is enough to drive a headless match.
 */
import { createServer, request as httpRequest } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { connect } from "node:net";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");

// ---------- args ----------

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(`
dev-api — run the api/ serverless functions locally on one origin

  npx tsx scripts/dev-api.ts [--port 3000] [--vite 5173] [--no-proxy]

  --port N     port to listen on (default 3000)
  --vite N     Vite dev server port to proxy non-/api requests to (default 5173)
  --host H     bind address (default localhost). Pass 0.0.0.0 to let other devices
               on your LAN join a party — note that also exposes this server, which
               is talking to the real Redis your .env points at.
  --no-proxy   only serve /api; 404 everything else
`);
  process.exit(0);
}
const flag = (name: string, fallback: number): number => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? Number(argv[i + 1]) : fallback;
};
const PORT = flag("port", 3000);
const VITE_PORT = flag("vite", 5173);
const PROXY = !argv.includes("--no-proxy");
// Loopback by default: this process holds the real Upstash credentials from .env,
// so it should not be reachable from the network unless you ask for that.
const HOST = argv.includes("--host") ? String(argv[argv.indexOf("--host") + 1]) : "localhost";

// ---------- env ----------

/**
 * Load the Upstash credentials the way `vercel dev` would. Deliberately keeps
 * the first non-empty value it finds: `vercel env pull` writes the KV_* vars out
 * empty (the integration stores them as deploy-time references), so a naive
 * later-file-wins load would blank the real ones from .env.
 */
function loadEnv(): void {
  for (const file of [".env", ".env.local", ".env.development.local"]) {
    const path = resolve(ROOT, file);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      const value = m[2].trim().replace(/^["'](.*)["']$/, "$1");
      if (value && !process.env[m[1]]) process.env[m[1]] = value;
    }
  }
}
loadEnv();

// ---------- api/ dispatch ----------

type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void;
const handlers = new Map<string, { mtime: number; handler: Handler }>();

/**
 * Load api/<name>.ts, re-importing when the file's mtime changes. Without the
 * bust, a long-lived `dev:api` keeps serving the first compile — so a newly
 * added action like `unvote` would 400 until you restarted the process.
 */
async function handlerFor(name: string): Promise<Handler | null> {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) return null;
  const file = resolve(ROOT, "api", `${name}.ts`);
  if (!existsSync(file)) return null;
  const mtime = statSync(file).mtimeMs;
  const cached = handlers.get(name);
  if (cached && cached.mtime === mtime) return cached.handler;
  // Cache-bust the ESM URL so tsx actually recompiles the changed file.
  const mod = (await import(`${pathToFileURL(file).href}?t=${mtime}`)) as {
    default: Handler;
  };
  handlers.set(name, { mtime, handler: mod.default });
  return mod.default;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((done, fail) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      body += chunk;
      if (body.length > 256 * 1024) req.destroy();
    });
    req.on("end", () => done(body));
    req.on("error", fail);
  });
}

/**
 * Give the handler the two extras @vercel/node adds to the Node objects it
 * otherwise passes straight through: parsed `body`/`query` on the request, and
 * chainable `status()`/`json()`/`send()` on the response.
 */
async function serveApi(name: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const handler = await handlerFor(name);
  if (!handler) {
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false, error: `No api/${name}.ts` }));
    return;
  }

  const url = new URL(req.url ?? "/", "http://localhost");
  const raw = req.method === "GET" || req.method === "HEAD" ? "" : await readBody(req);
  let body: unknown = undefined;
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      body = raw;
    }
  }

  const vreq = req as IncomingMessage & { body?: unknown; query: Record<string, string> };
  vreq.body = body;
  vreq.query = Object.fromEntries(url.searchParams);

  const vres = res as ServerResponse & {
    status: (code: number) => typeof vres;
    json: (payload: unknown) => void;
    send: (payload: unknown) => void;
  };
  vres.status = (code: number) => {
    res.statusCode = code;
    return vres;
  };
  vres.json = (payload: unknown) => {
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.end(JSON.stringify(payload));
  };
  vres.send = (payload: unknown) => {
    if (typeof payload === "string") res.end(payload);
    else vres.json(payload);
  };

  try {
    await handler(vreq, vres);
  } catch (err) {
    console.error(`api/${name} threw:`, err);
    if (!res.headersSent) res.statusCode = 500;
    res.end(JSON.stringify({ ok: false, error: "Function threw — see the dev-api console" }));
  }
}

// ---------- vite proxy ----------

// "localhost", not "127.0.0.1": Vite binds to ::1 only on some Windows setups,
// and the literal IPv4 address would then be refused. Node's happy-eyeballs
// resolves the name and tries both families.
const VITE_HOST = "localhost";

function proxyToVite(req: IncomingMessage, res: ServerResponse): void {
  const upstream = httpRequest(
    {
      host: VITE_HOST,
      port: VITE_PORT,
      method: req.method,
      path: req.url,
      headers: req.headers,
    },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    }
  );
  upstream.on("error", () => {
    res.statusCode = 502;
    res.setHeader("content-type", "text/plain; charset=utf-8");
    res.end(
      `dev-api: nothing is serving the app on :${VITE_PORT}.\n` +
        `Start it in another terminal with:  npm run dev\n` +
        `(/api is being served right here, so the bots work either way.)\n`
    );
  });
  req.pipe(upstream);
}

const server = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  const api = path.match(/^\/api\/([^/]+)\/?$/);
  if (api) {
    void serveApi(api[1], req, res);
    return;
  }
  if (!PROXY) {
    res.statusCode = 404;
    res.end("dev-api: --no-proxy, only /api/* is served here\n");
    return;
  }
  proxyToVite(req, res);
});

// Vite's HMR runs over a websocket, so the upgrade has to be piped through raw.
server.on("upgrade", (req, socket, head) => {
  if (!PROXY) {
    socket.destroy();
    return;
  }
  const upstream = connect(VITE_PORT, VITE_HOST, () => {
    const headers = Object.entries(req.headers)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
      .join("\r\n");
    upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `\n  Port ${PORT} is already taken — a stale dev-api, or \`vercel dev\`.\n` +
        `  Free it, or run on another port:  npx tsx scripts/dev-api.ts --port 3001\n`
    );
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  const redisReady = Boolean(
    (process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL) &&
      (process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN)
  );
  console.log("");
  console.log(`  dev-api listening on http://localhost:${PORT}  (bound to ${HOST})`);
  console.log(`  /api/*  → api/*.ts   (Redis ${redisReady ? "configured" : "MISSING — every call will 503"})`);
  console.log(PROXY ? `  else    → Vite on :${VITE_PORT}` : "  else    → 404 (--no-proxy)");
  console.log("");
});
