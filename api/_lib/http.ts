import type { VercelRequest, VercelResponse } from "@vercel/node";

// Small response/request helpers shared by all versus endpoints. Every JSON
// response carries `serverNow` so clients can offset their countdown clocks.

export function send(
  res: VercelResponse,
  status: number,
  body: Record<string, unknown>
): void {
  res.status(status).json({ ...body, serverNow: Date.now() });
}

export function ok(res: VercelResponse, body: Record<string, unknown>): void {
  send(res, 200, { ok: true, ...body });
}

export function fail(
  res: VercelResponse,
  status: number,
  error: string,
  extra?: Record<string, unknown>
): void {
  send(res, status, { ok: false, error, ...(extra ?? {}) });
}

/** First hop of x-forwarded-for (the client, per Vercel's proxy chain). */
export function clientIp(req: VercelRequest): string {
  const fwd = req.headers["x-forwarded-for"];
  const first = Array.isArray(fwd) ? fwd[0] : fwd;
  return (first ?? "").split(",")[0].trim() || "unknown";
}

const MAX_NAME = 16;
// Control chars plus the wire delimiters used by queue entries and codecs.
const NAME_STRIP = new RegExp("[\\u0000-\\u001f|,:]", "g");

/** Trim, strip control chars and our wire delimiters, cap length. */
export function sanitizeName(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const clean = raw.replace(NAME_STRIP, "").trim().slice(0, MAX_NAME);
  return clean || fallback;
}

/** Device tokens are client-minted UUIDs; accept a sane shape only. */
export function isValidToken(raw: unknown): raw is string {
  return (
    typeof raw === "string" &&
    raw.length >= 8 &&
    raw.length <= 64 &&
    /^[A-Za-z0-9-]+$/.test(raw)
  );
}
