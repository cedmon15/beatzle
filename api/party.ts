import type { VercelRequest, VercelResponse } from "@vercel/node";
import { VERSUS_KIT_MAX, VERSUS_KIT_MIN } from "../src/game/versusKit.js";
import {
  BUILD_SECONDS_OPTIONS,
  VERSUS_DEFAULT_BPM,
  VERSUS_STEPS,
  type BuildSeconds,
} from "../src/game/versusTypes.js";
import {
  TELEPHONE_STEPS,
  TELEPHONE_TURN_SECONDS_OPTIONS,
  type PartyGameMode,
  type PartyKitMode,
  type PartySeconds,
  type TelephoneTurnSeconds,
} from "../src/game/partyTypes.js";
import { buildTelephoneSource } from "../src/game/telephone.js";
import { fail, isValidToken, ok, sanitizeName } from "./_lib/http.js";
import { hasRedisEnv } from "./_lib/redis.js";
import { allowRate, allowRateSampled } from "./_lib/rateLimit.js";
import {
  buildPartyRoom,
  isPartyError,
  mutatePartyRoom,
  newRoomId,
  newSeed,
  partySeatOf,
  redactPartyRoom,
  saveNewPartyRoom,
} from "./_lib/partyStore.js";

// POST /api/party  — create an invite-only Beat Party room (host = seat 0).
// GET  /api/party?id=&token= — poll room state (the client's heartbeat).

/** Refresh a member's lastSeen at most this often, to keep write volume sane. */
const HEARTBEAT_WRITE_MS = 3_000;

const clampKitSize = (raw: unknown, fallback: number): number =>
  Math.min(VERSUS_KIT_MAX, Math.max(VERSUS_KIT_MIN, Math.floor(Number(raw) || fallback)));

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
  if (!(await allowRate("party-create", req, 10))) {
    fail(res, 429, "Too many parties created, slow down");
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;

  if (!isValidToken(body.token)) {
    fail(res, 400, "Invalid device token");
    return;
  }
  const gameMode = (body.gameMode ?? "tournament") as PartyGameMode;
  if (gameMode !== "tournament" && gameMode !== "telephone") {
    fail(res, 400, "Invalid game mode");
    return;
  }
  const telephone = gameMode === "telephone";

  const kitMode = body.kitMode as PartyKitMode;
  if (!telephone && kitMode !== "shared" && kitMode !== "randomEach" && kitMode !== "draft") {
    fail(res, 400, "Invalid kit mode");
    return;
  }

  // The two game modes run different timer ladders — telephone is sequential,
  // so its turns are much shorter (see TELEPHONE_TURN_SECONDS_OPTIONS).
  const buildSeconds = Number(body.buildSeconds) as PartySeconds;
  const timerOk = telephone
    ? TELEPHONE_TURN_SECONDS_OPTIONS.includes(buildSeconds as TelephoneTurnSeconds)
    : BUILD_SECONDS_OPTIONS.includes(buildSeconds as BuildSeconds);
  if (!timerOk) {
    fail(res, 400, "Invalid build timer");
    return;
  }
  const kitSize = clampKitSize(body.kitSize, 6);
  const picksPerPlayer = clampKitSize(body.picksPerPlayer, 6);

  const name = sanitizeName(body.name, "Player 1");
  const seed = newSeed();
  const now = Date.now();

  for (let attempt = 0; attempt < 5; attempt++) {
    const id = newRoomId();
    const room = buildPartyRoom({
      id,
      seed,
      gameMode,
      // Telephone assigns kits per turn, so kitMode is inert there.
      kitMode: telephone ? "shared" : kitMode,
      kitSize,
      picksPerPlayer,
      // Telephone's tempo is the source beat's own — it is part of what you are
      // copying, so there is no per-player slider and no default to seed.
      bpm: telephone ? buildTelephoneSource(seed).bpm : VERSUS_DEFAULT_BPM,
      steps: telephone ? TELEPHONE_STEPS : VERSUS_STEPS,
      buildSeconds,
      host: { token: body.token, name },
      now,
    });
    if (await saveNewPartyRoom(room)) {
      ok(res, { roomId: id, room: redactPartyRoom(room, body.token, now) });
      return;
    }
  }
  fail(res, 500, "Could not allocate a room id");
}

async function poll(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!(await allowRateSampled("party-poll", req, 200))) {
    fail(res, 429, "Polling too fast");
    return;
  }
  const id = typeof req.query.id === "string" ? req.query.id : "";
  const token = typeof req.query.token === "string" ? req.query.token : null;
  if (!id) {
    fail(res, 400, "Missing room id");
    return;
  }

  const outcome = await mutatePartyRoom(id, (room, now) => {
    if (!token) return "unchanged";
    const idx = partySeatOf(room, token);
    if (idx === null) return "unchanged";
    if (now - room.players[idx].lastSeen < HEARTBEAT_WRITE_MS) return "unchanged";
    room.players[idx].lastSeen = now;
  });
  if (isPartyError(outcome)) {
    fail(res, outcome.status, outcome.error, outcome.extra);
    return;
  }
  ok(res, { room: redactPartyRoom(outcome.room, token, Date.now()) });
}
