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
