import type { Genre } from "../types";
import type {
  BuildSeconds,
  JudgeMode,
  MatchMode,
  RedactedRoom,
  VoteInfo,
} from "../game/versusTypes";

// Typed fetch wrappers for the versus backend (relative /api/* — same origin
// in production and under `vercel dev`). Every response carries `serverNow`;
// we keep an EMA of (serverNow − Date.now()) so countdown math can render the
// server's clock, not the device's.

let clockOffset = 0;
let offsetSamples = 0;

/** Approximate (serverTime − localTime) in ms. Add to Date.now() for countdowns. */
export function getClockOffset(): number {
  return clockOffset;
}

function noteServerNow(serverNow: unknown): void {
  if (typeof serverNow !== "number") return;
  const sample = serverNow - Date.now();
  // First sample snaps; later ones smooth out network jitter.
  clockOffset =
    offsetSamples === 0 ? sample : clockOffset * 0.7 + sample * 0.3;
  offsetSamples++;
}

export class ApiError extends Error {
  status: number;
  /** Extra fields from the error envelope (e.g. { full: true } on join). */
  extra: Record<string, unknown>;

  constructor(status: number, message: string, extra: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `/api/${path}`;
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    throw new ApiError(0, "Can't reach the multiplayer server", {});
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    /* non-JSON body; fall through to the status check */
  }
  noteServerNow(body.serverNow);
  if (!res.ok || body.ok === false) {
    const { ok: _ok, error, serverNow: _sn, ...extra } = body;
    throw new ApiError(
      res.status,
      typeof error === "string" ? error : `Request failed (${res.status})`,
      extra
    );
  }
  return body as T;
}

function post<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  return request<T>(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

// ---------- rooms ----------

export interface CreateRoomOpts {
  token: string;
  name: string;
  matchMode: MatchMode;
  judge: JudgeMode;
  genre: Genre | "random";
  buildSeconds: BuildSeconds;
  kitSize?: number;
}

export function createRoom(
  opts: CreateRoomOpts
): Promise<{ roomId: string; room: RedactedRoom }> {
  return post("room", { ...opts });
}

export function getRoom(
  id: string,
  token: string | null
): Promise<{ room: RedactedRoom }> {
  const params = new URLSearchParams({ id });
  if (token) params.set("token", token);
  return request(`room?${params}`);
}

export type RoomAction =
  | { action: "join"; name: string }
  | { action: "ready" }
  | { action: "pick"; sound: string }
  | { action: "submit"; pattern: string }
  | { action: "closeVoting" }
  | { action: "leave" };

export function roomAction(
  roomId: string,
  token: string,
  action: RoomAction
): Promise<{ room: RedactedRoom }> {
  return post("room-action", { roomId, token, ...action });
}

// ---------- queue ----------

export function queueAction(
  action: "join" | "poll" | "cancel",
  token: string,
  name: string
): Promise<{ matched: boolean; roomId?: string }> {
  return post("queue", { action, token, name });
}

// ---------- voting ----------

export function getVoteInfo(
  roomId: string,
  voterToken: string
): Promise<{ vote: VoteInfo }> {
  const params = new URLSearchParams({ id: roomId, voterToken });
  return request(`vote?${params}`);
}

export function castVote(
  roomId: string,
  voterToken: string,
  choice: "a" | "b"
): Promise<{ counted: boolean; tallies: { a: number; b: number } }> {
  return post("vote", { roomId, voterToken, choice });
}
