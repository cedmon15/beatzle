import { randomInt } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { GENRE_PROFILE } from "../src/game/levels.js";
import { pickVersusKit } from "../src/game/versusKit.js";
import { VERSUS_GENRES, VERSUS_STEPS } from "../src/game/versusTypes.js";
import { fail, isValidToken, ok, sanitizeName } from "./_lib/http.js";
import { hasRedisEnv, redis } from "./_lib/redis.js";
import { allowRate } from "./_lib/rateLimit.js";
import {
  buildRoom,
  newRoomId,
  newSeed,
  saveNewRoom,
} from "./_lib/roomStore.js";

// POST /api/queue { action: "join" | "poll" | "cancel", token, name }
// Random matchmaking. The queue is a Redis list of "token|name" entries with
// a short-TTL heartbeat per queued token; LPOP is atomic, so exactly one
// joiner can consume a given entry. Queue matches are always standard mode,
// algorithm-judged, 3-minute builds, 5-sound kits.

const QUEUE_KEY = "vs:queue";
const HEARTBEAT_TTL_S = 10;
const MATCH_TTL_S = 120;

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

  if (action === "join") return join(res, token, name);
  if (action === "poll") return pollQueue(res, token);
  if (action === "cancel") return cancel(res, token, name);
  fail(res, 400, "Unknown action");
}

async function join(
  res: VercelResponse,
  token: string,
  name: string
): Promise<void> {
  await redis().set(heartbeatKey(token), "1", { ex: HEARTBEAT_TTL_S });

  // Someone may have matched us between requests.
  const already = await redis().get<string>(matchKey(token));
  if (already) {
    ok(res, { matched: true, roomId: String(already) });
    return;
  }

  for (let i = 0; i < 10; i++) {
    const entry = await redis().lpop<string>(QUEUE_KEY);
    if (!entry) break;
    const sep = String(entry).indexOf("|");
    if (sep === -1) continue;
    const opToken = String(entry).slice(0, sep);
    const opName = String(entry).slice(sep + 1);
    if (opToken === token) continue; // our own stale entry
    const alive = await redis().exists(heartbeatKey(opToken));
    if (!alive) continue; // opponent gave up; entry is garbage

    const roomId = await createQueueRoom(opToken, opName, token, name);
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
  await redis().lrem(QUEUE_KEY, 0, selfEntry);
  await redis().rpush(QUEUE_KEY, selfEntry);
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
  name: string
): Promise<void> {
  await redis().del(heartbeatKey(token));
  await redis().lrem(QUEUE_KEY, 0, `${token}|${name}`);
  ok(res, {});
}

async function createQueueRoom(
  hostToken: string,
  hostName: string,
  guestToken: string,
  guestName: string
): Promise<string | null> {
  const genre = VERSUS_GENRES[randomInt(VERSUS_GENRES.length)];
  const seed = newSeed();
  const now = Date.now();
  for (let attempt = 0; attempt < 5; attempt++) {
    const room = buildRoom({
      id: newRoomId(),
      seed,
      matchMode: "standard",
      judge: "algo", // random opponents never get the voting option
      genre,
      bpm: GENRE_PROFILE[genre].bpm,
      steps: VERSUS_STEPS,
      buildSeconds: 180,
      kit: pickVersusKit(genre, 5, seed),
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
