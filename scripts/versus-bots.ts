/**
 * 1v1 a bot in Beat Battle so you can play-test versus locally without a second
 * human (or second browser profile).
 *
 *   npm run dev                             # terminal 1 — Vite on :5173
 *   npm run dev:api                         # terminal 2 — api/ on :3000
 *   npm run versus:bots -- --create         # terminal 3 — bot hosts, you join
 *   npm run versus:bots -- ABC123           # you host, bot joins your room
 *
 * Ordinary API client against real /api/room — Redis, CAS, grader, draft
 * timeouts all live. Bot beats come from the game's generator + versusCodec.
 * Token is derived from the room id, so re-running re-takes the same seat.
 */
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Pattern, SoundId } from "../src/types.ts";
import {
  generatePattern,
  SOUND_DENSITY,
  SOUND_ROLE,
  spanOf,
} from "../src/game/generator.ts";
import { mulberry32 } from "../src/game/rng.ts";
import { encodeVersusPattern } from "../src/game/versusCodec.ts";
import {
  BUILD_SECONDS_OPTIONS,
  DRAFT_ORDER,
  VERSUS_BPM_MAX,
  VERSUS_BPM_MIN,
  VERSUS_MELODY_GENRE,
  type BuildSeconds,
  type JudgeMode,
  type MatchMode,
  type RedactedRoom,
} from "../src/game/versusTypes.ts";
import { VERSUS_KIT_MAX, VERSUS_KIT_MIN } from "../src/game/versusKit.ts";

const HELP = `
versus-bots — one bot rival for local Beat Battle playtesting

  npm run versus:bots -- --create [options]           bot creates, you join the link
  npm run versus:bots -- <roomId|joinUrl> [options]   you host, bot joins

Options
  --base URL          backend origin (default http://localhost:3000)
  --create            bot creates the room and prints the join link
  --mode M            standard | draft (default standard; create mode only)
  --judge J           algo | vote (default algo; create mode only)
  --kit-size N        ${VERSUS_KIT_MIN}-${VERSUS_KIT_MAX} sounds (default 5; standard create)
  --timer S           build seconds: ${BUILD_SECONDS_OPTIONS.join(" | ")} (default 180)
  --style S           solid | sparse | wall (default solid)
  --poll MS           poll interval (default 1500)
  --ready-delay MS    after lobby is full, wait before bot readies (default 1500)
  --pick-delay MS     draft thinking time (default 700)
  --submit-delay MS   submit within this long after build opens (default 12000)
  --close-delay MS    vote mode: close voting after this long (default 4000)
  --allow-remote      permit a non-localhost --base
  --salt S            bot-token salt (default: room id, or fixed string on --create)
  --help              this text
`;

// ---------- args ----------

type Style = "solid" | "sparse" | "wall";

interface Args {
  base: string;
  room: string | null;
  create: boolean;
  matchMode: MatchMode;
  judge: JudgeMode;
  kitSize: number;
  buildSeconds: BuildSeconds;
  style: Style;
  pollMs: number;
  readyMs: number;
  pickMs: number;
  submitMs: number;
  closeMs: number;
  salt: string | null;
  allowRemote: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = {
    base: "http://localhost:3000",
    room: null,
    create: false,
    matchMode: "standard",
    judge: "algo",
    kitSize: 5,
    buildSeconds: 180,
    style: "solid",
    pollMs: 1_500,
    readyMs: 1_500,
    pickMs: 700,
    submitMs: 12_000,
    closeMs: 4_000,
    salt: null,
    allowRemote: false,
  };
  const num = (raw: string | undefined, label: string): number => {
    const n = Number(raw);
    if (!Number.isFinite(n)) die(`--${label} needs a number`);
    return n;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const next = argv[i + 1];
    switch (arg) {
      case "--help":
      case "-h":
        console.log(HELP);
        process.exit(0);
        break;
      case "--create":
        a.create = true;
        break;
      case "--allow-remote":
        a.allowRemote = true;
        break;
      case "--base":
        a.base = String(next).replace(/\/+$/, "");
        i++;
        break;
      case "--mode":
        if (next !== "standard" && next !== "draft") {
          die("--mode must be standard or draft");
        }
        a.matchMode = next;
        i++;
        break;
      case "--judge":
        if (next !== "algo" && next !== "vote") {
          die("--judge must be algo or vote");
        }
        a.judge = next;
        i++;
        break;
      case "--kit-size":
        a.kitSize = Math.floor(num(next, "kit-size"));
        i++;
        break;
      case "--timer": {
        const s = Math.floor(num(next, "timer")) as BuildSeconds;
        if (!BUILD_SECONDS_OPTIONS.includes(s)) {
          die(`--timer must be one of ${BUILD_SECONDS_OPTIONS.join(", ")}`);
        }
        a.buildSeconds = s;
        i++;
        break;
      }
      case "--style":
        if (next !== "solid" && next !== "sparse" && next !== "wall") {
          die("--style must be solid, sparse, or wall");
        }
        a.style = next;
        i++;
        break;
      case "--poll":
        a.pollMs = num(next, "poll");
        i++;
        break;
      case "--ready-delay":
        a.readyMs = num(next, "ready-delay");
        i++;
        break;
      case "--pick-delay":
        a.pickMs = num(next, "pick-delay");
        i++;
        break;
      case "--submit-delay":
        a.submitMs = num(next, "submit-delay");
        i++;
        break;
      case "--close-delay":
        a.closeMs = num(next, "close-delay");
        i++;
        break;
      case "--salt":
        a.salt = String(next);
        i++;
        break;
      default: {
        if (arg.startsWith("-")) die(`Unknown option ${arg}\n${HELP}`);
        const url = arg.match(/^https?:\/\/[^#]*/i)?.[0];
        if (url) {
          if (!argv.includes("--base")) a.base = new URL(url).origin;
          a.room = arg.match(/room=([A-Za-z0-9]+)/)?.[1] ?? null;
          if (!a.room) die(`Could not find a room id in ${arg}`);
        } else {
          a.room = arg;
        }
      }
    }
  }

  const host = new URL(a.base).hostname;
  if (
    host !== "localhost" &&
    host !== "127.0.0.1" &&
    host !== "[::1]" &&
    !a.allowRemote
  ) {
    die(
      `Refusing to run bots against ${a.base} — that is not a local backend.\n` +
        `If you really mean it, add --allow-remote.`
    );
  }
  if (!a.create && !a.room) die(`Pass a room id, or --create.\n${HELP}`);
  a.kitSize = Math.min(VERSUS_KIT_MAX, Math.max(VERSUS_KIT_MIN, a.kitSize));
  return a;
}

function die(msg: string): never {
  console.error(msg);
  process.exit(1);
}

// ---------- api ----------

interface ApiRes {
  status: number;
  json: {
    ok?: boolean;
    error?: string;
    roomId?: string;
    room?: RedactedRoom;
    [k: string]: unknown;
  };
}

let base = "http://localhost:3000";
let backoffUntil = 0;

async function api(
  method: string,
  path: string,
  body?: unknown
): Promise<ApiRes> {
  const wait = backoffUntil - Date.now();
  if (wait > 0) await sleep(wait);
  try {
    const res = await fetch(`${base}/api/${path}`, {
      method,
      headers: {
        // Distinct from the browser so the shared IP rate limit doesn't starve you.
        "x-forwarded-for": "10.0.0.42",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    let json = {};
    try {
      json = await res.json();
    } catch {
      /* non-JSON */
    }
    if (res.status === 429) {
      backoffUntil = Date.now() + 8_000;
      log("!", "rate limited — pausing 8s");
    }
    return { status: res.status, json: json as ApiRes["json"] };
  } catch {
    return { status: 0, json: {} };
  }
}

const post = (path: string, body: unknown) => api("POST", path, body);
const get = (path: string) => api("GET", path);

function fatalFor(res: ApiRes): string | null {
  if (res.status === 0) {
    return `Cannot reach ${base}. Start the backend with:  npm run dev:api\n(plain \`npm run dev\` serves the app but none of the api/ functions.)`;
  }
  if (res.status === 404 && !res.json.error) {
    return `${base} answered 404 for /api/room — use the api origin (default :3000), not Vite (:5173).`;
  }
  if (res.status === 503) {
    return "Backend is up but has no Redis credentials (KV_REST_API_URL / KV_REST_API_TOKEN).\nSee the .env notes in CLAUDE.md.";
  }
  return null;
}

// ---------- bot ----------

interface Bot {
  token: string;
  name: string;
  style: Style;
  bpm: number;
  seat: number | null;
  ready: boolean;
  submitted: boolean;
  closedVoting: boolean;
  pickingIndex: number | null;
  pickAt: number;
  submitAt: number | null;
  closeAt: number | null;
  lobbyFullAt: number | null;
}

function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const tokenFor = (salt: string): string =>
  `bot-${createHash("sha1").update(`${salt}:versus-rival`).digest("hex").slice(0, 24)}`;

function makeBot(salt: string, style: Style): Bot {
  const rng = mulberry32(hash32(`${salt}:bpm`));
  return {
    token: tokenFor(salt),
    name: "Rival bot",
    style,
    bpm: Math.min(
      VERSUS_BPM_MAX,
      Math.max(VERSUS_BPM_MIN, 92 + Math.floor(rng() * 48))
    ),
    seat: null,
    ready: false,
    submitted: false,
    closedVoting: false,
    pickingIndex: null,
    pickAt: 0,
    submitAt: null,
    closeAt: null,
    lobbyFullAt: null,
  };
}

function kitForSeat(room: RedactedRoom, seat: number): SoundId[] {
  if (room.matchMode === "standard") return room.kit ?? [];
  return room.draft?.picks[seat as 0 | 1] ?? [];
}

/** Same heuristic the server uses for a timed-out draft pick. */
function draftPickSound(room: RedactedRoom): SoundId {
  const d = room.draft!;
  const picker = DRAFT_ORDER[d.pickIndex]!;
  const myRoles = new Set(d.picks[picker].map((id) => SOUND_ROLE[id]));
  const missingRole = d.pool.filter((id) => !myRoles.has(SOUND_ROLE[id]));
  const candidates = (missingRole.length > 0 ? missingRole : d.pool).slice();
  const rng = mulberry32((room.seed ^ (0x9e3779b9 + d.pickIndex)) >>> 0);
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j]!, candidates[i]!];
  }
  candidates.sort((a, b) => SOUND_DENSITY[b]! - SOUND_DENSITY[a]!);
  return candidates[0]!;
}

function buildBeat(
  kit: SoundId[],
  steps: number,
  seed: number,
  style: Style
): Pattern {
  if (style === "solid") {
    return generatePattern(seed, VERSUS_MELODY_GENRE, steps, kit);
  }
  const pattern: Pattern = {};
  for (const id of kit) pattern[id] = new Array(steps).fill(false);
  if (style === "sparse") {
    const lane = pattern[kit[0]!]!;
    for (let i = 0; i < steps; i += 8) lane[i] = true;
    return pattern;
  }
  for (const id of kit) {
    const lane = pattern[id]!;
    const span = spanOf(id);
    for (let i = 0; i < steps; i += span) lane[i] = true;
  }
  return pattern;
}

// ---------- logging ----------

const t0 = Date.now();
function stamp(): string {
  const s = Math.floor((Date.now() - t0) / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
function log(who: string, msg: string): void {
  console.log(`${stamp()}  ${who.padEnd(10)} ${msg}`);
}

// ---------- main ----------

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  base = args.base;

  let roomId = args.room;
  const salt = args.salt ?? (args.create ? "beatzle-versus-bots" : roomId!);
  const bot = makeBot(salt, args.style);

  if (args.create) {
    const res = await post("room", {
      token: bot.token,
      name: bot.name,
      matchMode: args.matchMode,
      judge: args.judge,
      buildSeconds: args.buildSeconds,
      kitSize: args.kitSize,
    });
    const fatal = fatalFor(res);
    if (fatal) die(fatal);
    if (res.status !== 200 || !res.json.roomId) {
      die(`Could not create the room: ${res.json.error ?? res.status}`);
    }
    roomId = res.json.roomId;
    bot.seat = 0;
    log(bot.name, `created ${args.matchMode}/${args.judge} room ${roomId}`);
  }

  const joinUrl = `${base}/#/versus?room=${roomId}`;
  const voteUrl = `${base}/#/vote?room=${roomId}`;
  const box = "─".repeat(joinUrl.length + 2);
  console.log(`\n┌${box}┐`);
  console.log(`│ ${joinUrl} │`);
  console.log(`└${box}┘`);
  if (args.create) {
    console.log("  ▲ JOIN link — open that to play (lobby → build)");
  } else {
    console.log("  ▲ bot will join your room");
  }
  if (args.judge === "vote") {
    console.log(
      "  ▲ VOTE link appears below once BOTH of you have submitted — not before\n"
    );
  } else {
    console.log("");
  }

  let misses = 0;
  let lastPhase = "";
  for (;;) {
    const poll = await get(`room?id=${roomId}&token=${encodeURIComponent(bot.token)}`);
    const fatal = fatalFor(poll);
    if (fatal) die(fatal);
    if (poll.status !== 200 || !poll.json.room) {
      misses++;
      if (misses > 60) die("Room vanished or backend went quiet — giving up.");
      await sleep(args.pollMs);
      continue;
    }
    misses = 0;
    let room = poll.json.room;

    if (bot.seat === null) {
      const byName = room.players.findIndex((p) => p.name === bot.name);
      if (byName >= 0) {
        bot.seat = byName;
      } else if (room.you === 0 || room.you === 1) {
        bot.seat = room.you;
      }
    }

    if (room.phase !== lastPhase) {
      log("phase", room.phase);
      lastPhase = room.phase;
      // Crowd-vote rooms: the public ballot only exists after both submits.
      if (room.phase === "voting" && args.judge === "vote") {
        const vbox = "─".repeat(voteUrl.length + 2);
        console.log(`\n┌${vbox}┐`);
        console.log(`│ ${voteUrl} │`);
        console.log(`└${vbox}┘`);
        console.log(
          "  ▲ VOTE link — open in another tab/incognito to cast a ballot\n"
        );
      }
    }

    room = await tick(room, bot, args, roomId!);

    if (room.phase === "done" || room.phase === "abandoned") {
      const r = room.result;
      if (r) {
        const label =
          r.winner === -1
            ? "DEAD HEAT"
            : r.winner === bot.seat
              ? `${bot.name} wins`
              : `${room.players[r.winner]?.name ?? "You"} wins`;
        if (r.breakdown) {
          log(
            "done",
            `${label}  (${r.breakdown[0]!.total} vs ${r.breakdown[1]!.total})`
          );
        } else if (r.votes) {
          log("done", `${label}  (votes ${r.votes.a}–${r.votes.b})`);
        } else {
          log("done", label + (r.byForfeit ? " (forfeit)" : ""));
        }
      } else {
        log("done", room.phase);
      }
      break;
    }

    await sleep(args.pollMs);
  }
}

async function tick(
  room: RedactedRoom,
  bot: Bot,
  args: Args,
  roomId: string
): Promise<RedactedRoom> {
  switch (room.phase) {
    case "lobby": {
      // Join if we're not seated yet (join-your-room mode).
      if (bot.seat === null && room.players.length < 2) {
        const res = await post("room-action", {
          roomId,
          token: bot.token,
          action: "join",
          name: bot.name,
        });
        if (res.status === 200 && res.json.room) {
          room = res.json.room;
          bot.seat = room.you;
          log(bot.name, `joined (seat ${bot.seat})`);
        } else if (res.status === 409) {
          log(bot.name, `could not join: ${res.json.error}`);
        }
        return room;
      }

      if (room.players.length < 2) {
        bot.lobbyFullAt = null;
        return room;
      }
      if (bot.lobbyFullAt === null) {
        bot.lobbyFullAt = Date.now();
        log("lobby", "full — bot will ready shortly");
      }
      if (bot.ready || room.players[bot.seat!]?.ready) {
        bot.ready = true;
        return room;
      }
      if (Date.now() - bot.lobbyFullAt < args.readyMs) return room;

      const res = await post("room-action", {
        roomId,
        token: bot.token,
        action: "ready",
      });
      if (res.status === 200 && res.json.room) {
        room = res.json.room;
        bot.ready = true;
        log(bot.name, "ready");
      }
      return room;
    }

    case "draft": {
      if (!room.draft || bot.seat === null) return room;
      // Advance through consecutive bot turns in one tick.
      for (let guard = 0; guard < 12 && room.phase === "draft" && room.draft; guard++) {
        const d = room.draft;
        const turn = DRAFT_ORDER[d.pickIndex];
        if (turn !== bot.seat) return room; // human on the clock
        if (bot.pickingIndex !== d.pickIndex) {
          bot.pickingIndex = d.pickIndex;
          bot.pickAt = Date.now() + args.pickMs * (0.5 + Math.random());
        }
        const waitFor = bot.pickAt - Date.now();
        if (waitFor > args.pollMs) return room;
        if (waitFor > 0) await sleep(waitFor);

        const sound = draftPickSound(room);
        const res = await post("room-action", {
          roomId,
          token: bot.token,
          action: "pick",
          sound,
        });
        if (res.status === 200 && res.json.room) {
          room = res.json.room;
          log(
            bot.name,
            `drafted ${sound}  (${d.pickIndex + 1}/${DRAFT_ORDER.length})`
          );
        } else {
          if (res.status !== 409) {
            log(bot.name, `pick failed: ${res.json.error ?? res.status}`);
          }
          return room;
        }
      }
      return room;
    }

    case "build": {
      if (bot.seat === null || bot.submitted) return room;
      if (room.players[bot.seat]?.submitted) {
        bot.submitted = true;
        return room;
      }
      const kit = kitForSeat(room, bot.seat);
      if (kit.length === 0) return room;
      if (bot.submitAt === null) {
        bot.submitAt =
          Date.now() + args.submitMs * (0.25 + 0.75 * Math.random());
        log(
          bot.name,
          `building a ${bot.style} beat — submits in ~${Math.round((bot.submitAt - Date.now()) / 1000)}s`
        );
        return room;
      }
      if (Date.now() < bot.submitAt) return room;

      const seed = (room.seed ^ hash32(`${bot.token}:beat`)) >>> 0;
      const beat = buildBeat(kit, room.steps, seed, bot.style);
      const res = await post("room-action", {
        roomId,
        token: bot.token,
        action: "submit",
        pattern: encodeVersusPattern(beat, kit, room.steps),
        bpm: bot.bpm,
      });
      if (res.status === 200 && res.json.room) {
        room = res.json.room;
        bot.submitted = true;
        log(bot.name, `submitted at ${bot.bpm} bpm`);
      } else if (res.status === 409) {
        bot.submitted = true;
      } else {
        log(bot.name, `submit failed: ${res.json.error ?? res.status}`);
      }
      return room;
    }

    case "voting": {
      // Feature: versus bot vote-close — bot closes its side so the human only
      // needs one click (or the 3-minute hard cap) to settle into the drumroll.
      if (bot.closedVoting || room.players[bot.seat!]?.closedVoting) {
        bot.closedVoting = true;
        return room;
      }
      if (bot.closeAt === null) {
        bot.closeAt = Date.now() + args.closeMs;
        return room;
      }
      if (Date.now() < bot.closeAt) return room;
      const res = await post("room-action", {
        roomId,
        token: bot.token,
        action: "closeVoting",
      });
      if (res.status === 200 && res.json.room) {
        room = res.json.room;
        bot.closedVoting = true;
        log(bot.name, "closed voting");
      } else if (res.status === 409) {
        bot.closedVoting = true;
      }
      return room;
    }

    default:
      return room;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
