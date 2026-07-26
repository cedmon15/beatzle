import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { SoundId } from "../src/types.js";
import { decodeVersusPattern } from "../src/game/versusCodec.js";
import {
  BUILD_GRACE_MS,
  VERSUS_BPM_MAX,
  VERSUS_BPM_MIN,
} from "../src/game/versusTypes.js";
import {
  PARTY_MAX_PLAYERS,
  PARTY_MIN_PLAYERS,
  TELEPHONE_MAX_LISTENS,
  type PartyRoom,
} from "../src/game/partyTypes.js";
import { advancePartyTournament } from "../src/game/partyTournament.js";
import { fail, isValidToken, ok, sanitizeName } from "./_lib/http.js";
import { hasRedisEnv } from "./_lib/redis.js";
import { allowRate } from "./_lib/rateLimit.js";
import {
  applyPartyPick,
  isPartyError,
  isTelephone,
  mutatePartyRoom,
  partyKitForSeat,
  partySeatOf,
  redactPartyRoom,
  settleTelephoneTurn,
  settleToVoting,
  startParty,
  stepTelephoneReveal,
  telephoneActiveSeat,
  type MutateError,
  type PartyMutator,
} from "./_lib/partyStore.js";

// POST /api/party-action — every in-room mutation for Beat Party, dispatched by
// `action`: join | start | pick | submit | vote | unvote | forceVote | leave.
// All run under the room CAS, so join races, draft turns, double submits, and
// concurrent votes across up to nine players resolve deterministically.

type ActionBody = {
  roomId?: unknown;
  token?: unknown;
  action?: unknown;
  name?: unknown;
  sound?: unknown;
  pattern?: unknown;
  bpm?: unknown;
  heat?: unknown;
  seat?: unknown;
};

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
  if (!(await allowRate("party-action", req, 120))) {
    fail(res, 429, "Too many actions, slow down");
    return;
  }

  const body = (req.body ?? {}) as ActionBody;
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

  const outcome = await mutatePartyRoom(roomId, mutator);
  if (isPartyError(outcome)) {
    fail(res, outcome.status, outcome.error, outcome.extra);
    return;
  }
  ok(res, { room: redactPartyRoom(outcome.room, token, Date.now()) });
}

function buildMutator(
  action: string,
  token: string,
  body: ActionBody
): PartyMutator | null {
  switch (action) {
    case "join":
      return (room, now) => {
        if (partySeatOf(room, token) !== null) {
          touch(room, token, now); // idempotent rejoin after refresh
          return;
        }
        if (room.phase !== "lobby") {
          return err(409, "Party already started", { full: true });
        }
        if (room.players.length >= PARTY_MAX_PLAYERS) {
          return err(409, "Party is full", { full: true });
        }
        room.players.push({
          token,
          name: sanitizeName(body.name, `Player ${room.players.length + 1}`),
          lastSeen: now,
        });
      };

    case "start":
      return (room, now) => {
        const seat = requireSeat(room, token);
        if (typeof seat !== "number") return seat;
        if (seat !== 0) return err(403, "Only the host can start");
        if (room.phase !== "lobby") return "unchanged";
        if (room.players.length < PARTY_MIN_PLAYERS) {
          return err(409, `Need at least ${PARTY_MIN_PLAYERS} players`);
        }
        touch(room, token, now);
        startParty(room, now);
      };

    case "pick":
      return (room, now) => {
        const seat = requireSeat(room, token);
        if (typeof seat !== "number") return seat;
        if (room.phase !== "draft" || !room.draft) {
          return err(409, "Not in the draft phase");
        }
        if (room.draft.order[room.draft.pickIndex] !== seat) {
          return err(409, "Not your pick");
        }
        const sound = body.sound as SoundId;
        if (!room.draft.pool.includes(sound)) {
          return err(409, "Sound is not available");
        }
        if (room.draft.picks[seat].includes(sound)) {
          return err(409, "You already drafted that sound");
        }
        touch(room, token, now);
        applyPartyPick(room, sound, now);
      };

    case "submit":
      return (room, now) => {
        const seat = requireSeat(room, token);
        if (typeof seat !== "number") return seat;
        const player = room.players[seat];
        const pattern = typeof body.pattern === "string" ? body.pattern : "";

        // Telephone submits go to the caller's link, not their player record,
        // and only the seat whose turn is live may submit at all.
        if (isTelephone(room)) {
          const t = room.telephone;
          if (!t || room.phase !== "build") {
            return err(409, "Not accepting submissions");
          }
          if (telephoneActiveSeat(room) !== seat) return err(409, "Not your turn");
          const link = t.links[t.turnIndex];
          if (!link) return err(409, "Not your turn");
          if (link.pattern) {
            return link.pattern === pattern ? "unchanged" : err(409, "Already submitted");
          }
          if (
            room.buildDeadline !== undefined &&
            now > room.buildDeadline + BUILD_GRACE_MS
          ) {
            return err(409, "Turn expired");
          }
          if (!decodeVersusPattern(pattern, link.kit, room.steps)) {
            return err(400, "Malformed pattern");
          }
          touch(room, token, now);
          link.pattern = pattern;
          link.submittedAt = now;
          // Locking in early ends the turn immediately — the next player is not
          // made to wait out a clock nobody is using.
          settleTelephoneTurn(room, now);
          return;
        }

        if (player.pattern) {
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
        if (!decodeVersusPattern(pattern, partyKitForSeat(room, seat), room.steps)) {
          return err(400, "Malformed pattern");
        }
        touch(room, token, now);
        player.pattern = pattern;
        player.bpm = clampBpm(body.bpm, room.bpm);
        player.submittedAt = now;
        if (room.players.every((p) => p.pattern)) settleToVoting(room, now);
      };

    // Telephone: spend one of the caller's three plays. Server-owned so a
    // refresh can't hand out a fourth listen.
    case "listen":
      return (room, now) => {
        const seat = requireSeat(room, token);
        if (typeof seat !== "number") return seat;
        const t = room.telephone;
        if (!isTelephone(room) || !t || room.phase !== "build") {
          return err(409, "Nothing to listen to");
        }
        if (telephoneActiveSeat(room) !== seat) return err(409, "Not your turn");
        const link = t.links[t.turnIndex];
        if (!link) return err(409, "Not your turn");
        if (link.listens >= TELEPHONE_MAX_LISTENS) {
          return err(409, "No listens left");
        }
        touch(room, token, now);
        link.listens += 1;
      };

    // Telephone: host walks the group through the chain one beat at a time.
    case "revealNext":
      return (room, now) => {
        const seat = requireSeat(room, token);
        if (typeof seat !== "number") return seat;
        if (seat !== 0) return err(403, "Only the host can advance the reveal");
        if (!isTelephone(room) || room.phase !== "reveal") return "unchanged";
        touch(room, token, now);
        stepTelephoneReveal(room, now);
      };

    case "vote":
      return (room, now) => {
        const seat = requireSeat(room, token);
        if (typeof seat !== "number") return seat;
        const t = room.tournament;
        if (isTelephone(room)) return err(409, "Telephone has no voting");
        if (room.phase !== "voting" || !t) return err(409, "Voting is not open");
        const heatIndex = Number(body.heat);
        const forSeat = Number(body.seat);
        if (heatIndex !== t.heatIndex) return err(409, "That heat is not open");
        const heat = t.heats[heatIndex];
        if (!heat || heat.winner !== undefined) return err(409, "Heat already decided");
        if (!heat.seats.includes(forSeat)) {
          return err(400, "That beat is not in this heat");
        }
        if (forSeat === seat) return err(403, "You can't vote for your own beat");
        if (heat.votes[seat] !== undefined) {
          return heat.votes[seat] === forSeat ? "unchanged" : err(409, "Already voted");
        }
        touch(room, token, now);
        heat.votes[seat] = forSeat;
        // Settle the heat immediately if everyone eligible has now voted.
        advancePartyTournament(room, now);
      };

    // Pull a cast while the heat is still open — lets a player change their mind
    // before the last vote / deadline settles the heat.
    case "unvote":
      return (room, now) => {
        const seat = requireSeat(room, token);
        if (typeof seat !== "number") return seat;
        const t = room.tournament;
        if (isTelephone(room)) return err(409, "Telephone has no voting");
        if (room.phase !== "voting" || !t) return err(409, "Voting is not open");
        const heatIndex = Number(body.heat);
        if (heatIndex !== t.heatIndex) return err(409, "That heat is not open");
        const heat = t.heats[heatIndex];
        if (!heat || heat.winner !== undefined) return err(409, "Heat already decided");
        if (heat.votes[seat] === undefined) return "unchanged";
        touch(room, token, now);
        delete heat.votes[seat];
      };

    case "forceVote":
      return (room, now) => {
        const seat = requireSeat(room, token);
        if (typeof seat !== "number") return seat;
        if (seat !== 0) return err(403, "Only the host can skip to voting");
        if (room.phase !== "build") return "unchanged";
        touch(room, token, now);
        // Telephone: end the turn that's dragging rather than the whole build.
        if (isTelephone(room)) {
          settleTelephoneTurn(room, now);
          return;
        }
        settleToVoting(room, now);
      };

    case "leave":
      return (room, now) => {
        const seat = requireSeat(room, token);
        if (typeof seat !== "number") return "unchanged";
        // Only safe in the lobby — after start, seats are referenced by the
        // draft order and tournament heats, so a leaver just goes disconnected
        // (their beat still competes; the vote deadlines cover their silence).
        if (room.phase !== "lobby") {
          touch(room, token, now);
          return;
        }
        room.players.splice(seat, 1);
        if (room.players.length === 0) room.phase = "abandoned";
      };

    default:
      return null;
  }
}

/** The caller's seat index, or a 403 error object for non-members. */
function requireSeat(room: PartyRoom, token: string): number | MutateError {
  const idx = partySeatOf(room, token);
  if (idx === null) return err(403, "You are not in this party");
  return idx;
}

function touch(room: PartyRoom, token: string, now: number): void {
  const idx = partySeatOf(room, token);
  if (idx !== null) room.players[idx].lastSeen = now;
}
