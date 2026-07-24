import type { Pattern, SoundId } from "../types";
import { generatePattern } from "../game/generator";
import { qualityScore } from "../game/quality";
import { hashString } from "../game/rng";
import { encodeVersusPattern } from "../game/versusCodec";
import { pickVersusKit } from "../game/versusKit";
import {
  VERSUS_DEFAULT_BPM,
  VERSUS_MELODY_GENRE,
  VERSUS_STEPS,
  type BuildSeconds,
  type JudgeMode,
  type MatchMode,
  type RedactedRoom,
} from "../game/versusTypes";

// Local-dev-only mock backend for the versus mode. When the app is served by
// plain `npm run dev` (Vite, no api/ functions) the real /api/* calls 404, so
// there is no way to actually get into a match. To keep the build screen easy to
// iterate on, a create/quick-match in DEV falls back to a "local-" room id that
// this module fabricates entirely on the client: it drops straight into a build
// against a bot, and resolving a submit grades both beats with the real
// qualityScore so the full build → result flow is exercised. This code path is
// never reachable in production (the fallback is gated on import.meta.env.DEV and
// only fires when the backend is genuinely missing).

const LOCAL_ROOM_PREFIX = "local-";
const CONFIG_KEY = (roomId: string) => `groovle-local-room-${roomId}`;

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
}

const DEFAULT_CONFIG: LocalMatchConfig = {
  name: "You",
  matchMode: "standard",
  judge: "algo",
  buildSeconds: 120,
};

/** Mint a fresh local room id and stash the requested match config for it. */
export function newLocalRoom(config: Partial<LocalMatchConfig>): string {
  const roomId = `${LOCAL_ROOM_PREFIX}${Math.random().toString(36).slice(2, 8)}`;
  const merged: LocalMatchConfig = { ...DEFAULT_CONFIG, ...config };
  try {
    sessionStorage.setItem(CONFIG_KEY(roomId), JSON.stringify(merged));
  } catch {
    /* private mode: makeLocalRoom falls back to defaults */
  }
  return roomId;
}

function readConfig(roomId: string): LocalMatchConfig {
  try {
    const raw = sessionStorage.getItem(CONFIG_KEY(roomId));
    if (raw) return { ...DEFAULT_CONFIG, ...(JSON.parse(raw) as LocalMatchConfig) };
  } catch {
    /* fall through to defaults */
  }
  return DEFAULT_CONFIG;
}

const BOT_NAME = "Practice Bot";

/**
 * Build the synthetic room the local flow drops into: a standard-mode build
 * (the mock skips lobby/draft — the point is to reach the grid) already holding
 * two "connected" players, with a genre-free kit derived from the room seed.
 */
export function makeLocalRoom(roomId: string): RedactedRoom {
  const config = readConfig(roomId);
  const seed = hashString(roomId) >>> 0;
  const kitSize = config.kitSize ?? 4 + (seed % 5); // 4..8
  const kit = pickVersusKit(kitSize, seed);
  const now = Date.now();
  return {
    id: roomId,
    phase: "build",
    matchMode: "standard",
    judge: config.judge,
    bpm: VERSUS_DEFAULT_BPM,
    steps: VERSUS_STEPS,
    buildSeconds: config.buildSeconds,
    seed,
    kit,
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
    isQueueMatch: true,
    you: 0,
  };
}

/** A seeded tempo for the bot so its beat is judged at a plausible pace. */
function botBpm(seed: number): number {
  return 96 + (seed % 40); // 96..135
}

/**
 * Resolve a local submit: generate the bot's beat, grade both with the real
 * qualityScore, and return the finished room (phase "done") the result screen
 * reads — both patterns revealed, both breakdowns present, winner decided.
 */
export function resolveLocalMatch(
  room: RedactedRoom,
  myCode: string,
  myBpm: number,
  myPattern: Pattern
): RedactedRoom {
  const kit: SoundId[] = room.kit ?? [];
  const botTempo = botBpm(room.seed);
  const botPattern = generatePattern(
    (room.seed ^ 0x9e3779b9) >>> 0,
    VERSUS_MELODY_GENRE,
    room.steps,
    kit
  );
  const botCode = encodeVersusPattern(botPattern, kit, room.steps);

  const mine = qualityScore(myPattern, kit, room.steps, myBpm);
  const theirs = qualityScore(botPattern, kit, room.steps, botTempo);
  const winner: 0 | 1 | -1 =
    mine.total === theirs.total ? -1 : mine.total > theirs.total ? 0 : 1;

  return {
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
}
