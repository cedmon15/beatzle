import type { VercelRequest, VercelResponse } from "@vercel/node";
import { fromListenWire } from "../src/game/listenShare.js";
import type { ListenBeat } from "../src/game/listenShare.js";
import { decodeRemix } from "../src/game/share.js";
import { fail, ok } from "./_lib/http.js";
import { allowRate } from "./_lib/rateLimit.js";
import { hasRedisEnv } from "./_lib/redis.js";
import {
  isShareBeatId,
  loadListenBeat,
  saveListenBeat,
} from "./_lib/shareStore.js";

// POST /api/share — mint a short listen link (desktop clipboard shares).
// GET  /api/share?id= — resolve a listen beat for `#/listen?b=`.

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  if (!hasRedisEnv()) {
    fail(res, 503, "Share backend is not configured");
    return;
  }
  if (req.method === "POST") return create(req, res);
  if (req.method === "GET") return read(req, res);
  fail(res, 405, "Method not allowed");
}

async function create(req: VercelRequest, res: VercelResponse): Promise<void> {
  // Casual abuse cap — minting is cheap but we don't want a fill-Redis flood.
  if (!(await allowRate("share-create", req, 30))) {
    fail(res, 429, "Too many shares, slow down");
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const code = body.code;
  const seed = body.seed;
  if (typeof code !== "string" || typeof seed !== "number") {
    fail(res, 400, "Invalid share payload");
    return;
  }
  // Re-validate through the remix codec so we never store garbage.
  if (!decodeRemix(code) || !Number.isFinite(seed)) {
    fail(res, 400, "Invalid share payload");
    return;
  }
  const id = await saveListenBeat({ code, seed: seed >>> 0 });
  if (!id) {
    fail(res, 500, "Could not mint share id");
    return;
  }
  ok(res, { id });
}

async function read(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!(await allowRate("share-read", req, 120))) {
    fail(res, 429, "Too many requests, slow down");
    return;
  }
  const id = req.query.id;
  if (!isShareBeatId(id)) {
    fail(res, 400, "Invalid share id");
    return;
  }
  const wire = await loadListenBeat(id);
  if (!wire) {
    fail(res, 404, "Share not found");
    return;
  }
  const beat = fromListenWire(wire);
  if (!beat) {
    fail(res, 404, "Share not found");
    return;
  }
  ok(res, { beat: publicBeat(beat) });
}

function publicBeat(beat: ListenBeat): Record<string, unknown> {
  return {
    genre: beat.genre,
    steps: beat.steps,
    bpm: beat.bpm,
    pattern: beat.pattern,
    seed: beat.seed,
  };
}
