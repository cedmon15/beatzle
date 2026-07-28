import type { ListenBeatWire } from "../../src/game/listenShare.js";
import { LISTEN_SHARE_TTL_S } from "../../src/game/listenShare.js";
import { redis } from "./redis.js";
import { newRoomId } from "./roomStore.js";

// Immutable listen-beat blobs for short `#/listen?b=` links. Write-once
// (SET NX) — no CAS needed. Reuses versus room-id alphabet so codes stay
// speakable.

export const shareBeatKey = (id: string): string => `share:beat:${id}`;

/** True if this looks like a minted listen id (same alphabet/length as rooms). */
export function isShareBeatId(raw: unknown): raw is string {
  return (
    typeof raw === "string" &&
    raw.length === 6 &&
    /^[ABCDEFGHJKMNPQRSTVWXYZ23456789]+$/.test(raw)
  );
}

/**
 * Persist a listen beat under a fresh short id. Returns the id, or null if
 * every NX attempt collided (extremely unlikely).
 */
export async function saveListenBeat(
  wire: ListenBeatWire
): Promise<string | null> {
  const body = JSON.stringify(wire);
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = newRoomId();
    const ok = await redis().set(shareBeatKey(id), body, {
      nx: true,
      ex: LISTEN_SHARE_TTL_S,
    });
    if (ok) return id;
  }
  return null;
}

/** Load a listen beat wire, or null if missing / corrupt JSON. */
export async function loadListenBeat(
  id: string
): Promise<ListenBeatWire | null> {
  const raw = await redis().get<string>(shareBeatKey(id));
  if (raw == null) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as ListenBeatWire;
    } catch {
      return null;
    }
  }
  // Upstash may already deserialize JSON values.
  if (typeof raw === "object") return raw as ListenBeatWire;
  return null;
}
