import type { Pattern, SoundId } from "../types";
import { generatePattern } from "../game/generator";
import { qualityScore } from "../game/quality";
import { hashString, mulberry32 } from "../game/rng";
import { encodeVersusPattern } from "../game/versusCodec";
import { pickVersusKit } from "../game/versusKit";
import {
  VERSUS_DEFAULT_BPM,
  VERSUS_MELODY_GENRE,
  VERSUS_STEPS,
} from "../game/versusTypes";
import {
  TELEPHONE_MAX_LISTENS,
  TELEPHONE_STEPS,
  TELEPHONE_REVEAL_ORIGIN,
  type RedactedPartyRoom,
  type RedactedTelephoneLink,
} from "../game/partyTypes";
import {
  buildTelephoneSource,
  scoreLink,
  telephoneTurnKit,
  usedLanes,
} from "../game/telephone";
import { isLocalRoomId } from "./versusLocalMock";

// Dev-only: any `local-*` room id fabricates a finished party so a climax can be
// eyeballed without running a lobby. Same `local-` prefix as versusLocalMock;
// never hit in production.
//
//   #/party?room=local-result           → tournament champion reveal
//   #/party?room=local-telephone        → telephone chain result
//   #/party?room=local-telephone-reveal → telephone walkthrough, at the original

export { isLocalRoomId as isLocalPartyRoomId };

/** Which fixture a `local-*` id asks for. */
export function makeLocalPartyRoom(roomId: string): RedactedPartyRoom {
  return roomId.includes("telephone")
    ? makeLocalTelephoneRoom(roomId)
    : makeLocalPartyResult(roomId);
}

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
    gameMode: "tournament",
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

const TELE_NAMES = ["You", "Bea", "Cy", "Dot", "Eze"] as const;

/**
 * Mishear a beat the way a real player does: drop a few hits, nudge one off the
 * grid, and occasionally move a lane onto a decoy that sounds like it. Enough
 * drift per link that the reveal has something to show.
 */
function degrade(
  heard: Pattern,
  heardKit: SoundId[],
  presented: SoundId[],
  rng: () => number
): Pattern {
  const out: Pattern = {};
  for (const id of presented) out[id] = new Array(TELEPHONE_STEPS).fill(false);
  // Decoys this player might mistake a real lane for.
  const decoys = presented.filter((id) => !heardKit.includes(id));
  for (const id of heardKit) {
    const row = heard[id];
    if (!row) continue;
    // Sometimes the whole lane gets attributed to the wrong sound.
    const target =
      decoys.length > 0 && rng() < 0.22
        ? decoys[Math.floor(rng() * decoys.length)]
        : id;
    const lane = out[target] ?? new Array(TELEPHONE_STEPS).fill(false);
    row.forEach((on, i) => {
      if (!on) {
        if (rng() < 0.04) lane[i] = true; // heard something that wasn't there
        return;
      }
      if (rng() < 0.18) return; // missed it
      const slip = rng() < 0.12 ? (rng() < 0.5 ? -1 : 1) : 0;
      const at = Math.min(TELEPHONE_STEPS - 1, Math.max(0, i + slip));
      lane[at] = true;
    });
    out[target] = lane;
  }
  return out;
}

/**
 * Feature: telephone preview — a finished (or mid-reveal) chain, built by
 * running the real source generator and then misheard link by link, so the
 * grids and scores on screen are the shape the server would really produce.
 */
export function makeLocalTelephoneRoom(roomId: string): RedactedPartyRoom {
  const seed = hashString(`groovle-telephone-preview-${roomId}`) >>> 0;
  const source = buildTelephoneSource(seed);
  const steps = TELEPHONE_STEPS;
  const rng = mulberry32(seed ^ 0x5eed);

  const links: RedactedTelephoneLink[] = [];
  let heard: Pattern = source.pattern;
  let heardKit: SoundId[] = source.kit;

  TELE_NAMES.forEach((_, i) => {
    const presented = telephoneTurnKit(heardKit, source.genre, seed, i);
    const played = degrade(heard, heardKit, presented, rng);
    links.push({
      seat: i,
      kit: presented,
      listens: TELEPHONE_MAX_LISTENS,
      submitted: true,
      pattern: encodeVersusPattern(played, presented, steps),
      accuracy: scoreLink(heard, played, heardKit, presented, steps),
    });
    const lanes = usedLanes(played, presented);
    if (lanes.length > 0) {
      heard = played;
      heardKit = lanes;
    }
  });

  const walkthrough = roomId.includes("reveal");

  return {
    id: roomId,
    v: 1,
    phase: walkthrough ? "reveal" : "done",
    gameMode: "telephone",
    kitMode: "shared",
    kitSize: source.kit.length,
    picksPerPlayer: source.kit.length,
    bpm: source.bpm,
    steps,
    buildSeconds: 90,
    seed,
    players: TELE_NAMES.map((name, i) => ({
      name,
      you: i === 0,
      isHost: i === 0,
      connected: true,
      submitted: true,
      bpm: source.bpm,
    })),
    you: 0,
    telephone: {
      order: TELE_NAMES.map((_, i) => i),
      turnIndex: TELE_NAMES.length - 1,
      links,
      revealIndex: walkthrough ? TELEPHONE_REVEAL_ORIGIN : links.length - 1,
      revealDeadline: walkthrough ? Date.now() + 60_000 : undefined,
      origin: {
        pattern: encodeVersusPattern(source.pattern, source.kit, steps),
        kit: source.kit,
      },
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
