import { randomInt } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { Genre } from "../src/types.js";
import { GENRE_PROFILE } from "../src/game/levels.js";
import {
  VERSUS_KIT_MAX,
  VERSUS_KIT_MIN,
  pickVersusKit,
} from "../src/game/versusKit.js";
import {
  BUILD_SECONDS_OPTIONS,
  VERSUS_GENRES,
  VERSUS_STEPS,
  type BuildSeconds,
  type JudgeMode,
  type MatchMode,
} from "../src/game/versusTypes.js";
import { fail, isValidToken, ok, sanitizeName } from "./_lib/http.js";
import { hasRedisEnv } from "./_lib/redis.js";
import { allowRate } from "./_lib/rateLimit.js";
import { redactRoom } from "./_lib/redact.js";
import {
  buildRoom,
  isMutateError,
  mutateRoom,
  newRoomId,
  newSeed,
  playerIndexOf,
  saveNewRoom,
} from "./_lib/roomStore.js";
import { finalizeVoting, votingShouldClose } from "./_lib/voting.js";

// POST /api/room  — create a friend-challenge room.
// GET  /api/room?id=&token= — poll room state (the client's 1.5s heartbeat).

/** Refresh a member's lastSeen at most this often, to keep write volume sane. */
const HEARTBEAT_WRITE_MS = 3_000;

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  if (!hasRedisEnv()) {
    fail(res, 503, "Multiplayer backend is not configured");
    return;
  }
  if (req.method === "POST") return create(req, res);
  if (req.method === "GET") return poll(req, res);
  fail(res, 405, "Method not allowed");
}

async function create(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!(await allowRate("create", req, 10))) {
    fail(res, 429, "Too many rooms created, slow down");
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;

  if (!isValidToken(body.token)) {
    fail(res, 400, "Invalid device token");
    return;
  }
  const matchMode = body.matchMode as MatchMode;
  if (matchMode !== "standard" && matchMode !== "draft") {
    fail(res, 400, "Invalid match mode");
    return;
  }
  const judge = body.judge as JudgeMode;
  if (judge !== "algo" && judge !== "vote") {
    fail(res, 400, "Invalid judge mode");
    return;
  }
  const buildSeconds = Number(body.buildSeconds) as BuildSeconds;
  if (!BUILD_SECONDS_OPTIONS.includes(buildSeconds)) {
    fail(res, 400, "Invalid build timer");
    return;
  }
  let genre: Genre;
  if (body.genre === "random") {
    genre = VERSUS_GENRES[randomInt(VERSUS_GENRES.length)];
  } else if (VERSUS_GENRES.includes(body.genre as Genre)) {
    genre = body.genre as Genre;
  } else {
    fail(res, 400, "Invalid genre");
    return;
  }
  const kitSize = Math.min(
    VERSUS_KIT_MAX,
    Math.max(VERSUS_KIT_MIN, Math.floor(Number(body.kitSize) || 5))
  );

  const name = sanitizeName(body.name, "Player 1");
  const seed = newSeed();
  const now = Date.now();

  for (let attempt = 0; attempt < 5; attempt++) {
    const id = newRoomId();
    const room = buildRoom({
      id,
      seed,
      matchMode,
      judge,
      genre,
      bpm: GENRE_PROFILE[genre].bpm,
      steps: VERSUS_STEPS,
      buildSeconds,
      kit:
        matchMode === "standard"
          ? pickVersusKit(genre, kitSize, seed)
          : undefined,
      players: [{ token: body.token, name }],
      isQueueMatch: false,
      now,
    });
    if (await saveNewRoom(room)) {
      ok(res, { roomId: id, room: redactRoom(room, body.token, now) });
      return;
    }
  }
  fail(res, 500, "Could not allocate a room id");
}

async function poll(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!(await allowRate("poll", req, 150))) {
    fail(res, 429, "Polling too fast");
    return;
  }
  const id = typeof req.query.id === "string" ? req.query.id : "";
  const token = typeof req.query.token === "string" ? req.query.token : null;
  if (!id) {
    fail(res, 400, "Missing room id");
    return;
  }

  const outcome = await mutateRoom(id, (room, now) => {
    if (!token) return "unchanged";
    const idx = playerIndexOf(room, token);
    if (idx === null) return "unchanged";
    if (now - room.players[idx].lastSeen < HEARTBEAT_WRITE_MS) {
      return "unchanged";
    }
    room.players[idx].lastSeen = now;
  });
  if (isMutateError(outcome)) {
    fail(res, outcome.status, outcome.error, outcome.extra);
    return;
  }

  let room = outcome.room;
  // Repair path: close an expired (or fully agreed) vote even if the
  // close-voting action's finalize step never ran.
  if (votingShouldClose(room, Date.now())) {
    room = (await finalizeVoting(id)) ?? room;
  }
  ok(res, { room: redactRoom(room, token, Date.now()) });
}
