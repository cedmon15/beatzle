import type { Pattern } from "../types";
import { generatePattern } from "../game/generator";
import { qualityScore } from "../game/quality";
import { hashString } from "../game/rng";
import { encodeVersusPattern } from "../game/versusCodec";
import { pickVersusKit } from "../game/versusKit";
import {
  VERSUS_DEFAULT_BPM,
  VERSUS_MELODY_GENRE,
  VERSUS_STEPS,
} from "../game/versusTypes";
import type { RedactedPartyRoom } from "../game/partyTypes";
import { isLocalRoomId } from "./versusLocalMock";

// Dev-only: `#/party?room=local-result` (any `local-*` id) fabricates a finished
// party tournament so you can eyeball the champion climax without running a
// lobby. Same `local-` prefix as versusLocalMock; never hit in production.

export { isLocalRoomId as isLocalPartyRoomId };

const NAMES = ["You", "Bea", "Cy", "Dot"] as const;
const SCORES = [84, 71, 66, 59] as const;

/**
 * Feature: party result preview — a done-phase RedactedPartyRoom with a settled
 * final heat + standings, so PartyResult mounts straight into the drumroll.
 */
export function makeLocalPartyResult(roomId: string): RedactedPartyRoom {
  const seed = hashString(`groovle-party-preview-${roomId}`) >>> 0;
  const kit = pickVersusKit(5, seed);
  const steps = VERSUS_STEPS;
  const bpm = VERSUS_DEFAULT_BPM;

  const patterns: Pattern[] = NAMES.map((_, i) =>
    generatePattern((seed ^ ((i + 1) * 0x9e3779b9)) >>> 0, VERSUS_MELODY_GENRE, steps, kit),
  );
  const codes = patterns.map((p) => encodeVersusPattern(p, kit, steps));
  const qualities = patterns.map((p, i) =>
    // Bias totals toward SCORES so the champion panel reads like a real finish.
    tweakTotal(qualityScore(p, kit, steps, bpm + (i % 3) * 4), SCORES[i]!),
  );

  return {
    id: roomId,
    v: 1,
    phase: "done",
    kitMode: "shared",
    kitSize: kit.length,
    picksPerPlayer: kit.length,
    bpm,
    steps,
    buildSeconds: 180,
    seed,
    kit,
    players: NAMES.map((name, i) => ({
      name,
      you: i === 0,
      isHost: i === 0,
      connected: true,
      submitted: true,
      bpm: bpm + (i % 3) * 4,
      kit,
      quality: qualities[i],
    })),
    you: 0,
    myPattern: codes[0],
    patterns: codes,
    tournament: {
      heats: [
        {
          seats: [0, 1],
          stage: "group",
          tallies: [2, 1],
          winner: 0,
          resolvedBy: "vote",
        },
        {
          seats: [2, 3],
          stage: "group",
          tallies: [2, 1],
          winner: 2,
          resolvedBy: "vote",
        },
        {
          seats: [0, 2],
          stage: "final",
          tallies: [3, 1],
          winner: 0,
          resolvedBy: "vote",
        },
      ],
      heatIndex: 2,
      deadline: 0,
      standings: [0, 2, 1, 3],
      championSeat: 0,
    },
  };
}

/** Nudge a real breakdown's total toward a target without inventing fake bars. */
function tweakTotal(
  q: ReturnType<typeof qualityScore>,
  target: number,
): ReturnType<typeof qualityScore> {
  if (q.total === target) return q;
  // Scale foundation (largest band) so the hero number matches the preview fixture.
  const delta = target - q.total;
  const next = Math.max(
    0,
    Math.min(q.max.foundation, q.components.foundation + delta),
  );
  const components = { ...q.components, foundation: next };
  const total = Math.round(
    Object.values(components).reduce((a, b) => a + b, 0),
  );
  return { ...q, components, total };
}
