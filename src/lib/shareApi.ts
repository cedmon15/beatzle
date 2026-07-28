import type { ListenBeat } from "../game/listenShare";
import { toListenWire } from "../game/listenShare";
import { ApiError, post, request } from "./versusApi";

// Client for short listen-share links (`#/listen?b=`). Mint on the desktop
// clipboard path; resolve when someone opens the link. Reuses versusApi's
// fetch/error helpers (same-origin /api).

export async function mintListenShare(beat: ListenBeat): Promise<string> {
  const wire = toListenWire(beat);
  const res = await post<{ id: string }>("share", {
    code: wire.code,
    seed: wire.seed,
  });
  if (typeof res.id !== "string") {
    throw new ApiError(500, "Share mint returned no id", {});
  }
  return res.id;
}

export async function fetchListenShare(id: string): Promise<ListenBeat> {
  const res = await request<{ beat: ListenBeat }>(
    `share?id=${encodeURIComponent(id)}`
  );
  if (!res.beat || typeof res.beat !== "object") {
    throw new ApiError(500, "Share payload missing", {});
  }
  return res.beat;
}
