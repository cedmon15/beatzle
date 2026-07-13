import type { VercelRequest, VercelResponse } from "@vercel/node";
import { pickVersusKit } from "../src/game/versusKit.js";
import {
  VERSUS_DEFAULT_BPM,
  VERSUS_STEPS,
  type MatchMode,
} from "../src/game/versusTypes.js";
import { fail, isValidToken, ok, sanitizeName } from "./_lib/http.js";
import { hasRedisEnv, redis } from "./_lib/redis.js";
import { allowRate } from "./_lib/rateLimit.js";
import {
  buildRoom,
  newRoomId,
  newSeed,
  saveNewRoom,
} from "./_lib/roomStore.js";

// POST /api/queue { action: "join" | "poll" | "cancel", token, name, mode }
// Random matchmaking. There is one queue list per match mode ("standard" /
// "draft") so a draft-seeker only pairs with another draft-seeker; each list is
// "token|name" entries with a short-TTL heartbeat per queued token. LPOP is
// atomic, so exactly one joiner can consume a given entry. Queue matches are
// always algorithm-judged, 3-minute builds; standard uses a 5-sound kit.

const HEARTBEAT_TTL_S = 10;
const MATCH_TTL_S = 120;

/** Only the two real match modes queue; anything else falls back to standard. */
function parseMode(raw: unknown): MatchMode {
  return raw === "draft" ? "draft" : "standard";
}

const queueKey = (mode: MatchMode): string => `vs:queue:${mode}`;
const heartbeatKey = (token: string): string => `vs:qhb:${token}`;
const matchKey = (token: string): string => `vs:match:${token}`;

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  if (!hasRedisEnv()) {
    fail(res, 503, "Multiplayer backend is not configured");
    return;
  }
  if (req.method !== "POST") {
    fail(res, 405, "Method not allowed");
    return;
  }
  if (!(await allowRate("queue", req, 60))) {
    fail(res, 429, "Too many queue requests");
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  if (!isValidToken(body.token)) {
    fail(res, 400, "Invalid device token");
    return;
  }
  const token = body.token;
  const name = sanitizeName(body.name, "Challenger");
  const action = typeof body.action === "string" ? body.action : "";
  const mode = parseMode(body.mode);

  if (action === "join") return join(res, token, name, mode);
  if (action === "poll") return pollQueue(res, token);
  if (action === "cancel") return cancel(res, token, name, mode);
  fail(res, 400, "Unknown action");
}

async function join(
  res: VercelResponse,
  token: string,
  name: string,
  mode: MatchMode
): Promise<void> {
  await redis().set(heartbeatKey(token), "1", { ex: HEARTBEAT_TTL_S });

  // Someone may have matched us between requests.
  const already = await redis().get<string>(matchKey(token));
  if (already) {
    ok(res, { matched: true, roomId: String(already) });
    return;
  }

  for (let i = 0; i < 10; i++) {
    const entry = await redis().lpop<string>(queueKey(mode));
    if (!entry) break;
    const sep = String(entry).indexOf("|");
    if (sep === -1) continue;
    const opToken = String(entry).slice(0, sep);
    const opName = String(entry).slice(sep + 1);
    if (opToken === token) continue; // our own stale entry
    const alive = await redis().exists(heartbeatKey(opToken));
    if (!alive) continue; // opponent gave up; entry is garbage

    const roomId = await createQueueRoom(mode, opToken, opName, token, name);
    if (!roomId) {
      fail(res, 500, "Could not create the match room");
      return;
    }
    await redis().set(matchKey(opToken), roomId, { ex: MATCH_TTL_S });
    ok(res, { matched: true, roomId });
    return;
  }

  // Nobody waiting: get in line (dedupe our own earlier entry first).
  const selfEntry = `${token}|${name}`;
  await redis().lrem(queueKey(mode), 0, selfEntry);
  await redis().rpush(queueKey(mode), selfEntry);
  ok(res, { matched: false });
}

async function pollQueue(res: VercelResponse, token: string): Promise<void> {
  await redis().set(heartbeatKey(token), "1", { ex: HEARTBEAT_TTL_S });
  const roomId = await redis().get<string>(matchKey(token));
  ok(res, { matched: Boolean(roomId), roomId: roomId ? String(roomId) : undefined });
}

async function cancel(
  res: VercelResponse,
  token: string,
  name: string,
  mode: MatchMode
): Promise<void> {
  await redis().del(heartbeatKey(token));
  await redis().lrem(queueKey(mode), 0, `${token}|${name}`);
  ok(res, {});
}

async function createQueueRoom(
  mode: MatchMode,
  hostToken: string,
  hostName: string,
  guestToken: string,
  guestName: string
): Promise<string | null> {
  const seed = newSeed();
  const now = Date.now();
  for (let attempt = 0; attempt < 5; attempt++) {
    const room = buildRoom({
      id: newRoomId(),
      seed,
      matchMode: mode,
      judge: "algo", // random opponents never get the voting option
      bpm: VERSUS_DEFAULT_BPM,
      steps: VERSUS_STEPS,
      buildSeconds: 180,
      // Draft rooms have no shared kit — players draft from the full catalog.
      kit: mode === "standard" ? pickVersusKit(5, seed) : undefined,
      players: [
        { token: hostToken, name: hostName },
        { token: guestToken, name: guestName },
      ],
      isQueueMatch: true,
      now,
    });
    if (await saveNewRoom(room)) return room.id;
  }
  return null;
}
