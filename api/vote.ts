import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { Room, VoteInfo } from "../src/game/versusTypes.js";
import { fail, isValidToken, ok } from "./_lib/http.js";
import { hasRedisEnv, redis } from "./_lib/redis.js";
import { allowRate } from "./_lib/rateLimit.js";
import { isMutateError, kitFor, mutateRoom } from "./_lib/roomStore.js";
import {
  aSideIndex,
  finalizeVoting,
  readTallies,
  recordVote,
  votedKey,
  votingShouldClose,
} from "./_lib/voting.js";

// GET  /api/vote?id=&voterToken= — the public listen-and-vote payload.
// POST /api/vote { roomId, voterToken, choice } — cast a vote.
// Beats are anonymized A/B; names appear only after voting closes.

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
): Promise<void> {
  if (!hasRedisEnv()) {
    fail(res, 503, "Multiplayer backend is not configured");
    return;
  }
  if (req.method === "GET") return info(req, res);
  if (req.method === "POST") return cast(req, res);
  fail(res, 405, "Method not allowed");
}

async function loadVotableRoom(
  roomId: string
): Promise<Room | { status: number; error: string }> {
  const outcome = await mutateRoom(roomId);
  if (isMutateError(outcome)) {
    return { status: outcome.status, error: outcome.error };
  }
  let room = outcome.room;
  if (room.judge !== "vote") {
    return { status: 404, error: "No public vote for this room" };
  }
  // Build/lobby/draft: room exists but the ballot isn't open yet — tell the
  // voter to wait instead of a vague "expired" 404.
  if (room.phase !== "voting" && room.phase !== "done") {
    return {
      status: 409,
      error:
        "Voting hasn't opened yet — both players still need to submit their beats.",
    };
  }
  if (votingShouldClose(room, Date.now())) {
    room = (await finalizeVoting(roomId)) ?? room;
  }
  return room;
}

async function info(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!(await allowRate("voteinfo", req, 60))) {
    fail(res, 429, "Too many requests");
    return;
  }
  const id = typeof req.query.id === "string" ? req.query.id : "";
  if (!id) {
    fail(res, 400, "Missing room id");
    return;
  }
  const voterToken =
    typeof req.query.voterToken === "string" ? req.query.voterToken : "";

  const room = await loadVotableRoom(id);
  if (!("id" in room)) {
    fail(res, room.status, room.error);
    return;
  }

  const aIdx = aSideIndex(room.id);
  const bIdx = (1 - aIdx) as 0 | 1;
  const tallies =
    room.phase === "done" && room.result?.votes
      ? room.result.votes
      : await readTallies(room.id);
  const youVoted = isValidToken(voterToken)
    ? Boolean(await redis().exists(votedKey(room.id, voterToken)))
    : false;
  const open = room.phase === "voting";

  const vote: VoteInfo = {
    bpms: {
      a: room.players[aIdx]?.bpm ?? room.bpm,
      b: room.players[bIdx]?.bpm ?? room.bpm,
    },
    steps: room.steps,
    seed: room.seed,
    beats: {
      a: room.players[aIdx]?.pattern ?? "",
      b: room.players[bIdx]?.pattern ?? "",
    },
    kits: { a: kitFor(room, aIdx), b: kitFor(room, bIdx) },
    tallies,
    open,
    youVoted,
    names: open
      ? undefined
      : {
          a: room.players[aIdx]?.name ?? "Player",
          b: room.players[bIdx]?.name ?? "Player",
        },
    outcome:
      room.phase === "done" && room.result
        ? room.result.winner === -1
          ? "tie"
          : room.result.winner === aIdx
            ? "a"
            : "b"
        : undefined,
    // Feature: versus crowd-vote tie-break — surface auto-judge on the public page.
    resolvedBy:
      room.phase === "done" && room.result?.resolvedBy
        ? room.result.resolvedBy
        : undefined,
  };
  ok(res, { vote });
}

async function cast(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (!(await allowRate("vote", req, 15))) {
    fail(res, 429, "Too many votes from this connection");
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const roomId = typeof body.roomId === "string" ? body.roomId : "";
  const choice = body.choice;
  if (!roomId || !isValidToken(body.voterToken)) {
    fail(res, 400, "Missing room id or invalid voter token");
    return;
  }
  if (choice !== "a" && choice !== "b") {
    fail(res, 400, "Vote must be for beat A or B");
    return;
  }
  // Casual per-room IP cap: a household can cast a few votes, not stuff the box.
  if (!(await allowRate(`voteroom:${roomId}`, req, 3, 24 * 60 * 60))) {
    fail(res, 429, "This connection has already voted on this match");
    return;
  }

  const room = await loadVotableRoom(roomId);
  if (!("id" in room)) {
    fail(res, room.status, room.error);
    return;
  }
  if (room.phase !== "voting") {
    fail(res, 409, "Voting has closed");
    return;
  }
  if (room.players.some((p) => p.token === body.voterToken)) {
    fail(res, 403, "Players can't vote on their own match");
    return;
  }

  const { counted } = await recordVote(roomId, body.voterToken, choice);
  const tallies = await readTallies(roomId);
  ok(res, { counted, tallies });
}
