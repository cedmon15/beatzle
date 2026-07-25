import { decodeVersusPattern } from "../../src/game/versusCodec.js";
import { hashString } from "../../src/game/rng.js";
import {
  decideCrowdVoteWinner,
  gradeVersusBeat,
} from "../../src/game/versusVote.js";
import type { Room } from "../../src/game/versusTypes.js";
import { redis } from "./redis.js";
import { isMutateError, kitFor, mutateRoom } from "./roomStore.js";

// Public-vote plumbing. Tallies live outside the room JSON (atomic INCRs
// don't need the CAS); the room only records the snapshot when voting closes.

const VOTE_TTL_S = 24 * 60 * 60;

export const votesKey = (roomId: string, side: "a" | "b"): string =>
  `vs:votes:${roomId}:${side}`;
export const votedKey = (roomId: string, voterToken: string): string =>
  `vs:voted:${roomId}:${voterToken}`;

/**
 * Which player index is shown as "Beat A" on the public page. Derived from the
 * room id so the assignment is stable and voters can't infer who made what.
 */
export function aSideIndex(roomId: string): 0 | 1 {
  return (hashString(`groovle-vote-${roomId}`) % 2) as 0 | 1;
}

export async function readTallies(
  roomId: string
): Promise<{ a: number; b: number }> {
  const [a, b] = await redis().mget<(number | null)[]>(
    votesKey(roomId, "a"),
    votesKey(roomId, "b")
  );
  return { a: Number(a ?? 0), b: Number(b ?? 0) };
}

export async function recordVote(
  roomId: string,
  voterToken: string,
  choice: "a" | "b"
): Promise<{ counted: boolean }> {
  const claimed = await redis().set(votedKey(roomId, voterToken), choice, {
    nx: true,
    ex: VOTE_TTL_S,
  });
  if (claimed !== "OK") return { counted: false };
  const key = votesKey(roomId, choice);
  await redis().incr(key);
  await redis().expire(key, VOTE_TTL_S);
  return { counted: true };
}

/**
 * Close the vote: snapshot tallies into the room and decide the winner.
 * Ties (including 0–0) go to the quality auto-judge — Feature: versus
 * crowd-vote tie-break. Idempotent — safe to call from the close-voting
 * action, the poll path (deadline expiry repair), and the vote page
 * simultaneously.
 */
export async function finalizeVoting(roomId: string): Promise<Room | null> {
  const tallies = await readTallies(roomId);
  const aIdx = aSideIndex(roomId);
  const outcome = await mutateRoom(roomId, (room) => {
    if (room.phase !== "voting") return "unchanged";
    const graded: [
      ReturnType<typeof gradeVersusBeat>,
      ReturnType<typeof gradeVersusBeat>,
    ] = [
      gradeVersusBeat(
        (room.players[0]?.pattern &&
          decodeVersusPattern(
            room.players[0].pattern,
            kitFor(room, 0),
            room.steps
          )) ||
          {},
        kitFor(room, 0),
        room.steps,
        room.players[0]?.bpm ?? room.bpm
      ),
      gradeVersusBeat(
        (room.players[1]?.pattern &&
          decodeVersusPattern(
            room.players[1].pattern,
            kitFor(room, 1),
            room.steps
          )) ||
          {},
        kitFor(room, 1),
        room.steps,
        room.players[1]?.bpm ?? room.bpm
      ),
    ];
    const { winner, resolvedBy } = decideCrowdVoteWinner(
      tallies,
      aIdx,
      graded,
      [room.players[0]?.submittedAt, room.players[1]?.submittedAt]
    );
    // Feature: versus crowd-vote tie-break UI — attach quality breakdowns so
    // the result can show /100 + bars instead of a misleading fat "0 votes".
    room.result = {
      winner,
      votes: tallies,
      resolvedBy,
      ...(resolvedBy === "robo" ? { breakdown: graded } : {}),
    };
    room.phase = "done";
  });
  return isMutateError(outcome) ? null : outcome.room;
}

/** True when the room should stop accepting votes and be finalized. */
export function votingShouldClose(room: Room, now: number): boolean {
  if (room.phase !== "voting") return false;
  const bothClosed =
    room.players.length === 2 && room.players.every((p) => p.closedVoting);
  const expired =
    room.votingDeadline !== undefined && now > room.votingDeadline;
  return bothClosed || expired;
}
