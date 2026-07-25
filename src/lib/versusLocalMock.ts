import type { Pattern, SoundId } from "../types";
import { generatePattern } from "../game/generator";
import { qualityScore } from "../game/quality";
import { hashString } from "../game/rng";
import { decodeVersusPattern, encodeVersusPattern } from "../game/versusCodec";
import { DRAFT_POOL_SIZE, pickDraftPool, pickVersusKit } from "../game/versusKit";
import {
  decideCrowdVoteWinner,
  gradeVersusBeat,
} from "../game/versusVote";
import {
  DRAFT_KIT_SIZE,
  DRAFT_ORDER,
  VERSUS_DEFAULT_BPM,
  VERSUS_MELODY_GENRE,
  VERSUS_STEPS,
  VOTING_WINDOW_MS,
  type BuildSeconds,
  type DraftState,
  type JudgeMode,
  type MatchMode,
  type RedactedRoom,
  type VoteInfo,
} from "../game/versusTypes";

// Local-dev-only mock backend for the versus mode. When the app is served by
// plain `npm run dev` (Vite, no api/ functions) the real /api/* calls 404, so
// there is no way to actually get into a match. To keep the build screen easy to
// iterate on, a create/quick-match in DEV falls back to a "local-" room id that
// this module fabricates entirely on the client. Algo rooms grade on submit;
// vote rooms enter the public-vote phase so the crowd-link UI is testable without
// Redis. Never reachable in production.

const LOCAL_ROOM_PREFIX = "local-";
const CONFIG_KEY = (roomId: string) => `groovle-local-room-${roomId}`;
const STATE_KEY = (roomId: string) => `groovle-local-state-${roomId}`;
const TALLY_KEY = (roomId: string) => `groovle-local-tallies-${roomId}`;
const VOTED_KEY = (roomId: string, token: string) =>
  `groovle-local-voted-${roomId}-${token}`;

export function isLocalRoomId(id: string | undefined): id is string {
  return !!id && id.startsWith(LOCAL_ROOM_PREFIX);
}

/** Whether a failed create/queue means "no backend here" (vs. a real error). */
export function isBackendMissing(status: number): boolean {
  // 0 = fetch threw (no server), 404 = route absent (plain Vite), 503 = Redis
  // env not configured. Any of these in DEV means "spin up a local mock instead".
  return status === 0 || status === 404 || status === 503;
}

export interface LocalMatchConfig {
  name: string;
  matchMode: MatchMode;
  judge: JudgeMode;
  buildSeconds: BuildSeconds;
  kitSize?: number;
  /** True for Find-a-rival; friend challenges leave this false. */
  isQueueMatch?: boolean;
}

const DEFAULT_CONFIG: LocalMatchConfig = {
  name: "You",
  matchMode: "standard",
  judge: "algo",
  buildSeconds: 120,
  isQueueMatch: false,
};

/** Kit a seat builds / is graded with — shared kit or that seat's draft picks. */
function kitForSeat(room: RedactedRoom, seat: 0 | 1): SoundId[] {
  if (room.matchMode === "draft") return room.draft?.picks[seat] ?? [];
  return room.kit ?? [];
}

/**
 * Feature: local draft mock — skip the pick UI but still mint finished draft
 * picks so build + VersusResult decode/grade the same way as a real draft room.
 */
function fabricateFinishedDraft(seed: number): DraftState {
  const pool = pickDraftPool(DRAFT_POOL_SIZE, (seed ^ 0x1b873593) >>> 0);
  const picks: [SoundId[], SoundId[]] = [[], []];
  const remaining = [...pool];
  for (let i = 0; i < DRAFT_ORDER.length; i++) {
    const seat = DRAFT_ORDER[i]!;
    const sound = remaining.shift();
    if (!sound) break;
    picks[seat].push(sound);
  }
  // Defensive: a short pool shouldn't leave either seat under DRAFT_KIT_SIZE.
  while (picks[0].length < DRAFT_KIT_SIZE && remaining.length) {
    picks[0].push(remaining.shift()!);
  }
  while (picks[1].length < DRAFT_KIT_SIZE && remaining.length) {
    picks[1].push(remaining.shift()!);
  }
  return {
    picks,
    pool: remaining,
    pickIndex: DRAFT_ORDER.length,
    deadline: 0,
  };
}

/** Mint a fresh local room id and stash the requested match config for it. */
export function newLocalRoom(config: Partial<LocalMatchConfig>): string {
  const roomId = `${LOCAL_ROOM_PREFIX}${Math.random().toString(36).slice(2, 8)}`;
  const merged: LocalMatchConfig = { ...DEFAULT_CONFIG, ...config };
  try {
    // localStorage so a second tab can open the vote link (sessionStorage
    // wouldn't see the room state across tabs in some browsers).
    localStorage.setItem(CONFIG_KEY(roomId), JSON.stringify(merged));
  } catch {
    /* private mode: makeLocalRoom falls back to defaults */
  }
  return roomId;
}

function readConfig(roomId: string): LocalMatchConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY(roomId));
    if (raw) return { ...DEFAULT_CONFIG, ...(JSON.parse(raw) as LocalMatchConfig) };
  } catch {
    /* fall through to defaults */
  }
  return DEFAULT_CONFIG;
}

function saveState(room: RedactedRoom): void {
  try {
    localStorage.setItem(STATE_KEY(room.id), JSON.stringify(room));
  } catch {
    /* private mode */
  }
}

function loadState(roomId: string): RedactedRoom | null {
  try {
    const raw = localStorage.getItem(STATE_KEY(roomId));
    if (raw) return JSON.parse(raw) as RedactedRoom;
  } catch {
    /* fall through */
  }
  return null;
}

function readTallies(roomId: string): { a: number; b: number } {
  try {
    const raw = localStorage.getItem(TALLY_KEY(roomId));
    if (raw) return JSON.parse(raw) as { a: number; b: number };
  } catch {
    /* fall through */
  }
  return { a: 0, b: 0 };
}

function writeTallies(roomId: string, tallies: { a: number; b: number }): void {
  try {
    localStorage.setItem(TALLY_KEY(roomId), JSON.stringify(tallies));
  } catch {
    /* private mode */
  }
}

/** Same anonymization as api/_lib/voting — Beat A side from room id. */
function aSideIndex(roomId: string): 0 | 1 {
  return (hashString(`groovle-vote-${roomId}`) % 2) as 0 | 1;
}

const BOT_NAME = "Practice Bot";

/**
 * Build the synthetic room the local flow drops into: already in build with two
 * "connected" players (lobby/draft UI skipped). Friend + queue + draft/standard
 * all still settle into the shared VersusResult climax — draft gets finished
 * picks so seat kits decode on the result screen.
 */
export function makeLocalRoom(roomId: string): RedactedRoom {
  const cached = loadState(roomId);
  if (cached) return cached;

  const config = readConfig(roomId);
  const seed = hashString(roomId) >>> 0;
  const matchMode = config.matchMode;
  const draft =
    matchMode === "draft" ? fabricateFinishedDraft(seed) : undefined;
  const kitSize = config.kitSize ?? 4 + (seed % 5); // 4..8
  // Standard only: shared kit. Draft kits live on draft.picks.
  const kit = matchMode === "standard" ? pickVersusKit(kitSize, seed) : undefined;
  const now = Date.now();
  const room: RedactedRoom = {
    id: roomId,
    phase: "build",
    matchMode,
    judge: config.judge,
    bpm: VERSUS_DEFAULT_BPM,
    steps: VERSUS_STEPS,
    buildSeconds: config.buildSeconds,
    seed,
    kit,
    draft,
    buildDeadline: now + config.buildSeconds * 1000,
    players: [
      {
        name: config.name || "You",
        ready: true,
        you: true,
        submitted: false,
        closedVoting: false,
        connected: true,
        bpm: VERSUS_DEFAULT_BPM,
      },
      {
        name: BOT_NAME,
        ready: true,
        you: false,
        submitted: false,
        closedVoting: false,
        connected: true,
        bpm: VERSUS_DEFAULT_BPM,
      },
    ],
    isQueueMatch: !!config.isQueueMatch,
    you: 0,
  };
  saveState(room);
  return room;
}

/** A seeded tempo for the bot so its beat is judged at a plausible pace. */
function botBpm(seed: number): number {
  return 96 + (seed % 40); // 96..135
}

function buildBotBeat(room: RedactedRoom): {
  botTempo: number;
  botPattern: Pattern;
  botCode: string;
  kit: SoundId[];
} {
  // Feature: local draft — bot builds with its own draft picks, not a shared kit.
  const kit = kitForSeat(room, 1);
  const botTempo = botBpm(room.seed);
  const botPattern = generatePattern(
    (room.seed ^ 0x9e3779b9) >>> 0,
    VERSUS_MELODY_GENRE,
    room.steps,
    kit
  );
  const botCode = encodeVersusPattern(botPattern, kit, room.steps);
  return { botTempo, botPattern, botCode, kit };
}

/**
 * Resolve a local submit. Algo rooms jump to "done" with qualityScore; vote
 * rooms enter "voting" so the share-link + VotePage flow is exercisable on
 * plain Vite (tallies live in sessionStorage).
 */
export function resolveLocalMatch(
  room: RedactedRoom,
  myCode: string,
  myBpm: number,
  myPattern: Pattern
): RedactedRoom {
  const myKit = kitForSeat(room, 0);
  const { botTempo, botPattern, botCode, kit: botKit } = buildBotBeat(room);

  if (room.judge === "vote") {
    writeTallies(room.id, { a: 0, b: 0 });
    const next: RedactedRoom = {
      ...room,
      phase: "voting",
      buildDeadline: undefined,
      votingDeadline: Date.now() + VOTING_WINDOW_MS,
      players: [
        { ...room.players[0], submitted: true, bpm: myBpm },
        { ...room.players[1], submitted: true, bpm: botTempo },
      ],
      myPattern: myCode,
      patterns: [myCode, botCode],
    };
    saveState(next);
    return next;
  }

  const mine = qualityScore(myPattern, myKit, room.steps, myBpm);
  const theirs = qualityScore(botPattern, botKit, room.steps, botTempo);
  const winner: 0 | 1 | -1 =
    mine.total === theirs.total ? -1 : mine.total > theirs.total ? 0 : 1;

  const next: RedactedRoom = {
    ...room,
    phase: "done",
    buildDeadline: undefined,
    players: [
      { ...room.players[0], submitted: true, bpm: myBpm },
      { ...room.players[1], submitted: true, bpm: botTempo },
    ],
    myPattern: myCode,
    patterns: [myCode, botCode],
    result: { winner, breakdown: [mine, theirs] },
  };
  saveState(next);
  return next;
}

/**
 * If the 3-minute voting cap has elapsed, finalize the local mock room.
 * Mirrors api `votingShouldClose` + `finalizeVoting` for plain Vite.
 */
function advanceLocalVoting(room: RedactedRoom): RedactedRoom {
  if (room.phase !== "voting") return room;
  const deadline = room.votingDeadline;
  if (deadline === undefined || Date.now() <= deadline) return room;
  return closeLocalVoting(room);
}

/** Public vote payload for a local- mock room (VotePage / VersusVoting polls). */
export function getLocalVoteInfo(
  roomId: string,
  voterToken: string
): VoteInfo {
  let room = loadState(roomId);
  if (!room || room.judge !== "vote" || !room.patterns) {
    throw new Error("No public vote for this room");
  }
  const patterns = room.patterns;
  // Feature: 3-minute crowd-vote cap — expire on vote-page polls too.
  room = advanceLocalVoting(room);
  const aIdx = aSideIndex(roomId);
  const bIdx = (1 - aIdx) as 0 | 1;
  const tallies =
    room.phase === "done" && room.result?.votes
      ? room.result.votes
      : readTallies(roomId);
  let youVoted = false;
  try {
    youVoted = Boolean(localStorage.getItem(VOTED_KEY(roomId, voterToken)));
  } catch {
    /* private mode */
  }
  const open = room.phase === "voting";
  return {
    bpms: {
      a: room.players[aIdx]?.bpm ?? room.bpm,
      b: room.players[bIdx]?.bpm ?? room.bpm,
    },
    steps: room.steps,
    seed: room.seed,
    beats: {
      a: patterns[aIdx] ?? "",
      b: patterns[bIdx] ?? "",
    },
    // Feature: local draft vote page — each anonymized side gets that seat's kit.
    kits: { a: kitForSeat(room, aIdx), b: kitForSeat(room, bIdx) },
    tallies,
    open,
    youVoted,
    names: open
      ? undefined
      : {
          a: room.players[aIdx]?.name ?? "Player",
          b: room.players[bIdx]?.name ?? "Player",
        },
    outcome: open
      ? undefined
      : room.result?.winner === -1
        ? "tie"
        : room.result?.winner === aIdx
          ? "a"
          : room.result?.winner === bIdx
            ? "b"
            : tallies.a > tallies.b
              ? "a"
              : tallies.b > tallies.a
                ? "b"
                : "tie",
    resolvedBy: open ? undefined : room.result?.resolvedBy,
  };
}

/** Cast one ballot for a local- mock room. */
export function castLocalVote(
  roomId: string,
  voterToken: string,
  choice: "a" | "b"
): { counted: boolean; tallies: { a: number; b: number } } {
  const room = loadState(roomId);
  if (!room || room.phase !== "voting") {
    return { counted: false, tallies: readTallies(roomId) };
  }
  try {
    if (localStorage.getItem(VOTED_KEY(roomId, voterToken))) {
      return { counted: false, tallies: readTallies(roomId) };
    }
    localStorage.setItem(VOTED_KEY(roomId, voterToken), choice);
  } catch {
    /* private mode — still count in-memory for this tab */
  }
  const tallies = readTallies(roomId);
  tallies[choice] += 1;
  writeTallies(roomId, tallies);
  return { counted: true, tallies };
}

/**
 * Human closes voting in a local mock — also closes the bot's side and
 * finalizes so a solo tester can finish the crowd-vote flow alone.
 * Feature: versus crowd-vote tie-break — same auto-judge as the real API.
 */
export function closeLocalVoting(room: RedactedRoom): RedactedRoom {
  if (room.phase !== "voting") return room;
  const tallies = readTallies(room.id);
  const aIdx = aSideIndex(room.id);
  const kit0 = kitForSeat(room, 0);
  const kit1 = kitForSeat(room, 1);
  const graded: [
    ReturnType<typeof gradeVersusBeat>,
    ReturnType<typeof gradeVersusBeat>,
  ] = [
    gradeVersusBeat(
      (room.patterns?.[0] &&
        decodeVersusPattern(room.patterns[0], kit0, room.steps)) ||
        {},
      kit0,
      room.steps,
      room.players[0]?.bpm ?? room.bpm
    ),
    gradeVersusBeat(
      (room.patterns?.[1] &&
        decodeVersusPattern(room.patterns[1], kit1, room.steps)) ||
        {},
      kit1,
      room.steps,
      room.players[1]?.bpm ?? room.bpm
    ),
  ];
  // Local mock has no submittedAt on the wire — quality alone breaks ties.
  const { winner, resolvedBy } = decideCrowdVoteWinner(tallies, aIdx, graded, [
    undefined,
    undefined,
  ]);
  const next: RedactedRoom = {
    ...room,
    phase: "done",
    votingDeadline: undefined,
    players: room.players.map((p) => ({
      ...p,
      closedVoting: true,
    })) as RedactedRoom["players"],
    // Feature: versus crowd-vote tie-break UI — same breakdown attach as the API.
    result: {
      winner,
      votes: tallies,
      resolvedBy,
      ...(resolvedBy === "robo" ? { breakdown: graded } : {}),
    },
  };
  saveState(next);
  return next;
}
