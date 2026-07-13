import {
  CONNECTED_WINDOW_MS,
  type RedactedPlayer,
  type RedactedRoom,
  type Room,
} from "../../src/game/versusTypes.js";
import { playerIndexOf } from "./roomStore.js";

// Trust boundary: strip device tokens and hide the opponent's pattern until
// the match is decided (or being voted on). Spectators get the same shape
// with you = null and no myPattern.

const PATTERNS_VISIBLE: ReadonlyArray<Room["phase"]> = ["voting", "done"];

export function redactRoom(
  room: Room,
  token: string | null,
  now: number
): RedactedRoom {
  const you = token ? playerIndexOf(room, token) : null;
  const showPatterns = PATTERNS_VISIBLE.includes(room.phase);

  const players: RedactedPlayer[] = room.players.map((p, i) => ({
    name: p.name,
    ready: p.ready,
    you: you === i,
    submitted: Boolean(p.pattern),
    closedVoting: Boolean(p.closedVoting),
    connected: now - p.lastSeen < CONNECTED_WINDOW_MS,
    bpm: p.bpm ?? room.bpm,
  }));

  return {
    id: room.id,
    phase: room.phase,
    matchMode: room.matchMode,
    judge: room.judge,
    bpm: room.bpm,
    steps: room.steps,
    buildSeconds: room.buildSeconds,
    seed: room.seed,
    kit: room.kit,
    draft: room.draft,
    buildDeadline: room.buildDeadline,
    votingDeadline: room.votingDeadline,
    players,
    isQueueMatch: room.isQueueMatch,
    you,
    myPattern: you !== null ? room.players[you]?.pattern : undefined,
    patterns: showPatterns
      ? [room.players[0]?.pattern ?? null, room.players[1]?.pattern ?? null]
      : undefined,
    result: room.result,
  };
}
