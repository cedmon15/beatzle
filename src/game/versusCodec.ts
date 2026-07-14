import type { Pattern, SoundId } from "../types.js";
import { ALL_SOUND_IDS } from "./soundIds.js";
import { spanOf } from "./generator.js";

// Strict pattern codec for the versus mode. Unlike decodeRemix (which is
// deliberately lenient for shareable links), this codec crosses a trust
// boundary — patterns are submitted to the server and replayed on opponents'
// and voters' devices — so decode rejects anything that doesn't exactly match
// the match's kit and step count. It also runs in both the browser and the
// Vercel Node runtime, so base64 goes through a dual-environment helper
// instead of bare btoa/atob.

const VERSION = "v1";
/** Hard cap on the decoded payload; a 16-lane 64-step grid is well under this. */
const MAX_DECODED_BYTES = 1024;

type BufferCtor = {
  from(data: string, encoding: string): { toString(encoding: string): string };
};

function toBase64(raw: string): string {
  if (typeof btoa === "function") return btoa(raw);
  return (globalThis as { Buffer?: BufferCtor }).Buffer!.from(
    raw,
    "binary"
  ).toString("base64");
}

function fromBase64(code: string): string {
  if (typeof atob === "function") return atob(code);
  return (globalThis as { Buffer?: BufferCtor }).Buffer!.from(
    code,
    "base64"
  ).toString("binary");
}

/** The kit in canonical (ALL_SOUND_IDS) order, deduped. */
function canonicalKit(kit: SoundId[]): SoundId[] {
  const wanted = new Set(kit);
  return ALL_SOUND_IDS.filter((id) => wanted.has(id));
}

/**
 * Encode a versus pattern. Every kit lane is always present (even when empty)
 * in canonical order, so the payload shape is fully determined by the kit and
 * the decoder can verify it lane-for-lane.
 */
export function encodeVersusPattern(
  pattern: Pattern,
  kit: SoundId[],
  steps: number
): string {
  const lanes = canonicalKit(kit).map((id) => {
    const row = pattern[id] ?? [];
    let bits = "";
    for (let i = 0; i < steps; i++) bits += row[i] ? "1" : "0";
    return `${id}:${bits}`;
  });
  return toBase64(`${VERSION}|${lanes.join(",")}`);
}

/**
 * Decode a versus pattern, or null if it is malformed in any way. Rejects:
 * wrong version, lane count mismatch, ids that aren't exactly the kit in
 * canonical order (covers unknown ids and duplicates), bitstring length that
 * doesn't equal `steps`, characters other than 0/1, and oversized payloads.
 */
export function decodeVersusPattern(
  code: string,
  kit: SoundId[],
  steps: number
): Pattern | null {
  if (typeof code !== "string" || code.length === 0 || code.length > 2048) {
    return null;
  }
  let raw: string;
  try {
    raw = fromBase64(code);
  } catch {
    return null;
  }
  if (raw.length > MAX_DECODED_BYTES) return null;
  const sep = raw.indexOf("|");
  if (sep === -1 || raw.slice(0, sep) !== VERSION) return null;

  const expected = canonicalKit(kit);
  const lanes = raw.slice(sep + 1).split(",");
  if (lanes.length !== expected.length) return null;

  const pattern: Pattern = {};
  for (let i = 0; i < lanes.length; i++) {
    const parts = lanes[i].split(":");
    if (parts.length !== 2) return null;
    const [id, bits] = parts;
    if (id !== expected[i]) return null;
    if (bits.length !== steps) return null;
    if (!/^[01]*$/.test(bits)) return null;
    const lane = bits.split("").map((c) => c === "1");
    // Multi-cell span sounds may only start a note on step multiples of their
    // span (that's all the grid/toggle ever produces). Drop any stray hits a
    // hand-crafted payload might place inside/off a note's slot so replay and
    // grading match what the grid can actually build.
    const span = spanOf(id);
    if (span > 1) {
      for (let i = 0; i < lane.length; i++) {
        if (lane[i] && i % span !== 0) lane[i] = false;
      }
    }
    pattern[id] = lane;
  }
  return pattern;
}
