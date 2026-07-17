import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { SoundId } from "../src/types.js";
import { DRAFT_POOL_SIZE, pickDraftPool } from "../src/game/versusKit.js";
import { decodeVersusPattern } from "../src/game/versusCodec.js";
import {
  BUILD_GRACE_MS,
  DRAFT_ORDER,
  PICK_SECONDS,
  VERSUS_BPM_MAX,
  VERSUS_BPM_MIN,
  type Room,
} from "../src/game/versusTypes.js";
import { fail, isValidToken, ok, sanitizeName } from "./_lib/http.js";
import { hasRedisEnv } from "./_lib/redis.js";
import { allowRate } from "./_lib/rateLimit.js";
import { redactRoom } from "./_lib/redact.js";
import {
  isMutateError,
  kitFor,
  mutateRoom,
  applyPick,
  playerIndexOf,
  settleSubmissions,
  type MutateError,
  type Mutator,
} from "./_lib/roomStore.js";
import { finalizeVoting, votingShouldClose } from "./_lib/voting.js";

// POST /api/room-action — every in-room mutation, dispatched by `action`:
// join | ready | pick | submit | closeVoting | leave. All of them run under
// the room CAS, so turn races and double-submits resolve deterministically.

type ActionBody = {
  roomId?: unknown;
  token?: unknown;
  action?: unknown;
  name?: unknown;
  sound?: unknown;
  pattern?: unknown;
  bpm?: unknown;
};

/** Clamp a submitted tempo into the versus range; fall back to the room default. */
function clampBpm(raw: unknown, fallback: number): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(VERSUS_BPM_MAX, Math.max(VERSUS_BPM_MIN, n));
}

const err = (
  status: number,
  error: string,
  extra?: Record<string, unknown>
): MutateError => ({ status, error, extra });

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
  if (!(await allowRate("action", req, 60))) {
    fail(res, 429, "Too many actions, slow down");
    return;
  }

  // Vercel's req.body getter throws ApiError on invalid JSON — catch it or the
  // whole function worker dies (FUNCTION_INVOCATION_FAILED) mid-matchmaking.
  let body: ActionBody;
  try {
    body = (req.body ?? {}) as ActionBody;
  } catch {
    fail(res, 400, "Invalid JSON body");
    return;
  }
  const roomId = typeof body.roomId === "string" ? body.roomId : "";
  const action = typeof body.action === "string" ? body.action : "";
  if (!roomId || !isValidToken(body.token)) {
    fail(res, 400, "Missing room id or invalid token");
    return;
  }
  const token = body.token;

  const mutator = buildMutator(action, token, body);
  if (!mutator) {
    fail(res, 400, "Unknown action");
    return;
  }

  const outcome = await mutateRoom(roomId, mutator);
  if (isMutateError(outcome)) {
    fail(res, outcome.status, outcome.error, outcome.extra);
    return;
  }

  let room = outcome.room;
  // closeVoting's second half (needs tallies, so it can't run inside the CAS).
  if (votingShouldClose(room, Date.now())) {
    room = (await finalizeVoting(roomId)) ?? room;
  }
  ok(res, { room: redactRoom(room, token, Date.now()) });
}

function buildMutator(
  action: string,
  token: string,
  body: ActionBody
): Mutator | null {
  switch (action) {
    case "join":
      return (room, now) => {
        if (playerIndexOf(room, token) !== null) {
          touch(room, token, now); // idempotent rejoin after refresh
          return;
        }
        if (room.phase !== "lobby") {
          return err(409, "Match already started", { full: true });
        }
        if (room.players.length >= 2) {
          return err(409, "Room is full", { full: true });
        }
        room.players.push({
          token,
          name: sanitizeName(body.name, "Player 2"),
          ready: false,
          lastSeen: now,
        });
      };

    case "ready":
      return (room, now) => {
        const idx = requireSeat(room, token);
        if (typeof idx !== "number") return idx;
        if (room.phase !== "lobby") return "unchanged";
        if (room.players[idx].ready) return "unchanged";
        room.players[idx].ready = true;
        touch(room, token, now);
        if (room.players.length === 2 && room.players.every((p) => p.ready)) {
          if (room.matchMode === "draft") {
            room.phase = "draft";
            room.draft = {
              // Seeded DRAFT_POOL_SIZE slice of the catalog (not every voice),
              // so each match drafts from a fresh board. XOR keeps this stream
              // apart from the auto-pick tie-break stream (roomStore).
              picks: [[], []],
              pool: pickDraftPool(DRAFT_POOL_SIZE, (room.seed ^ 0x1b873593) >>> 0),
              pickIndex: 0,
              deadline: now + PICK_SECONDS * 1000,
            };
          } else {
            room.phase = "build";
            room.buildDeadline = now + room.buildSeconds * 1000;
          }
        }
      };

    case "pick":
      return (room, now) => {
        const idx = requireSeat(room, token);
        if (typeof idx !== "number") return idx;
        if (room.phase !== "draft" || !room.draft) {
          return err(409, "Not in the draft phase");
        }
        if (DRAFT_ORDER[room.draft.pickIndex] !== idx) {
          return err(409, "Not your pick");
        }
        const sound = body.sound as SoundId;
        if (!room.draft.pool.includes(sound)) {
          return err(409, "Sound is not available");
        }
        touch(room, token, now);
        applyPick(room, sound, now);
      };

    case "submit":
      return (room, now) => {
        const idx = requireSeat(room, token);
        if (typeof idx !== "number") return idx;
        const player = room.players[idx];
        const pattern = typeof body.pattern === "string" ? body.pattern : "";

        if (player.pattern) {
          // Idempotent: resubmitting the identical beat is a success no-op.
          if (player.pattern === pattern) return "unchanged";
          return err(409, "Already submitted");
        }
        if (room.phase !== "build") {
          return err(409, "Match is not accepting submissions");
        }
        if (
          room.buildDeadline !== undefined &&
          now > room.buildDeadline + BUILD_GRACE_MS
        ) {
          return err(409, "Build time expired");
        }
        if (!decodeVersusPattern(pattern, kitFor(room, idx), room.steps)) {
          return err(400, "Malformed pattern");
        }
        touch(room, token, now);
        player.pattern = pattern;
        player.bpm = clampBpm(body.bpm, room.bpm);
        player.submittedAt = now;
        if (room.players.every((p) => p.pattern)) {
          settleSubmissions(room, now);
        }
      };

    case "closeVoting":
      return (room, now) => {
        const idx = requireSeat(room, token);
        if (typeof idx !== "number") return idx;
        if (room.phase !== "voting") return "unchanged";
        if (room.players[idx].closedVoting) return "unchanged";
        touch(room, token, now);
        room.players[idx].closedVoting = true;
      };

    case "leave":
      return (room) => {
        const idx = requireSeat(room, token);
        if (typeof idx !== "number") return "unchanged";
        if (room.phase === "lobby") {
          room.players.splice(idx, 1);
          if (room.players.length === 0) room.phase = "abandoned";
          return;
        }
        if (room.phase === "draft" || room.phase === "build") {
          const other = (1 - idx) as 0 | 1;
          if (room.players[other]) {
            room.result = { winner: other, byForfeit: true };
            room.phase = "done";
          } else {
            room.phase = "abandoned";
          }
          return;
        }
        return "unchanged"; // voting/done/abandoned: nothing to concede
      };

    default:
      return null;
  }
}

/** The caller's seat index, or a 403 error object for non-members. */
function requireSeat(room: Room, token: string): 0 | 1 | MutateError {
  const idx = playerIndexOf(room, token);
  if (idx === null) return err(403, "You are not in this room");
  return idx;
}

function touch(room: Room, token: string, now: number): void {
  const idx = playerIndexOf(room, token);
  if (idx !== null) room.players[idx].lastSeen = now;
}
