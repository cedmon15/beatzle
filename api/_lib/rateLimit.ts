import { createHash } from "node:crypto";
import type { VercelRequest } from "@vercel/node";
import { redis } from "./redis.js";
import { clientIp } from "./http.js";

// Soft IP rate limiting: INCR on a hashed-IP bucket with a TTL. Casual abuse
// protection only — determined actors can rotate IPs; that's an accepted
// trade-off of the no-accounts design.

function ipHash(req: VercelRequest): string {
  return createHash("sha1").update(clientIp(req)).digest("hex").slice(0, 16);
}

/** True if this request is within `limit` calls per `windowSeconds`. */
export async function allowRate(
  bucket: string,
  req: VercelRequest,
  limit: number,
  windowSeconds = 60
): Promise<boolean> {
  const key = `vs:rl:${bucket}:${ipHash(req)}`;
  const count = await redis().incr(key);
  if (count === 1) await redis().expire(key, windowSeconds);
  return count <= limit;
}

/**
 * Sampled variant of {@link allowRate} for the hot poll path (the ~1.5–3s
 * heartbeat), where the INCR is the single biggest Redis cost per request. Only
 * a `sampleRate` fraction of calls touch Redis at all; those count against a
 * proportionally smaller ceiling, so the effective limit of *real* requests per
 * window still lands at ≈ `limit`. Unsampled calls are free and always allowed.
 *
 * Trade-off vs. allowRate: the trip point is now statistical, not exact — a
 * short burst can slip a few extra requests through before a sampled one trips
 * the counter. Fine here; this is casual abuse protection (see the file header),
 * and the counter still catches any sustained flood far below the rate that
 * could actually dent Redis.
 *
 * Non-determinism note: the Math.random() here is intentional and correct. The
 * repo's "no Math.random" rule guards *beat-generation* parity (see CLAUDE.md);
 * rate-limit sampling is server-only and has nothing to do with it.
 */
export async function allowRateSampled(
  bucket: string,
  req: VercelRequest,
  limit: number,
  windowSeconds = 60,
  sampleRate = 0.25
): Promise<boolean> {
  if (Math.random() >= sampleRate) return true;
  const key = `vs:rl:${bucket}:${ipHash(req)}`;
  const count = await redis().incr(key);
  if (count === 1) await redis().expire(key, windowSeconds);
  return count <= Math.max(1, Math.round(limit * sampleRate));
}
