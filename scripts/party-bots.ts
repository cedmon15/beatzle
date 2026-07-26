/**
 * Fill a Beat Party lobby with bots so one person can play-test the 3–9 player
 * modes end to end — both Tournament and Telephone.
 *
 *   npm run dev:full                          # app + api/ on http://localhost:3000
 *   npx tsx scripts/party-bots.ts ABC123      # you host, 8 bots join your room
 *   npx tsx scripts/party-bots.ts --create    # bots host, you join the printed link
 *   npx tsx scripts/party-bots.ts --create --bots 8 --start-at 8   # bots only, no human
 *   npx tsx scripts/party-bots.ts --create --game telephone        # copy-the-beat chain
 *
 * Nothing is stubbed: the bots are ordinary API clients hitting the real
 * /api/party endpoints, so this exercises the live Redis room, the CAS races,
 * the lazy deadline timers, the real quality grader and the real tournament.
 * Bot beats come from the game's own generator, encoded with versusCodec.
 *
 * One shared poll loop drives every bot, rotating which bot's token it polls
 * with. Two reasons: the per-IP rate limit (api/_lib/rateLimit.ts allows 200
 * party polls a minute for the whole machine, and your browser is spending 40
 * of them), and the rotation doubles as each bot's heartbeat so nobody drifts
 * past CONNECTED_WINDOW_MS and gets skipped by the vote-round settler.
 *
 * Bot tokens are derived (sha1) from the room id, so re-running the script
 * against the same room re-attaches to the same seats instead of filling the
 * lobby with duplicates — join is idempotent server-side.
 */
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Pattern, SoundId } from "../src/types.ts";
import { generatePattern, spanOf } from "../src/game/generator.ts";
import { mulberry32 } from "../src/game/rng.ts";
import {
  decodeVersusPattern,
  encodeVersusPattern,
} from "../src/game/versusCodec.ts";
import { partyAutoPickSound } from "../src/game/partyKit.ts";
import {
  COMPONENT_LABELS,
  type QualityBreakdown,
  type QualityComponentKey,
} from "../src/game/quality.ts";
import {
  BUILD_SECONDS_OPTIONS,
  VERSUS_BPM_MAX,
  VERSUS_BPM_MIN,
  VERSUS_MELODY_GENRE,
  type BuildSeconds,
} from "../src/game/versusTypes.ts";
import { VERSUS_KIT_MAX, VERSUS_KIT_MIN } from "../src/game/versusKit.ts";
import {
  PARTY_MAX_PLAYERS,
  PARTY_MIN_PLAYERS,
  TELEPHONE_MAX_LISTENS,
  TELEPHONE_TURN_SECONDS_OPTIONS,
  type PartyGameMode,
  type PartyKitMode,
  type PartySeconds,
  type RedactedPartyRoom,
  type TelephoneTurnSeconds,
} from "../src/game/partyTypes.ts";

const HELP = `
party-bots — fill a Beat Party lobby with bot players

  npx tsx scripts/party-bots.ts <roomId|joinUrl> [options]   join an existing party
  npx tsx scripts/party-bots.ts --create [options]           bots create the party

Options
  --bots N            how many bots (default 8; room caps at ${PARTY_MAX_PLAYERS} players)
  --base URL          backend origin (default http://localhost:3000)
  --create            bots create the room and print the join link
  --start-at N        create mode: bot host starts once N players are in
                      (default bots+1, i.e. it waits for you; pass --start-at <bots>
                      to run a bots-only party with no human at all)
  --game G            create mode: tournament | telephone (default tournament)
  --kit-mode M        create mode: shared | randomEach | draft (default shared;
                      ignored by telephone, which derives a kit per turn)
  --kit-size N        create mode: ${VERSUS_KIT_MIN}-${VERSUS_KIT_MAX} sounds (default 6, also = draft picks each)
  --timer S           create mode: seconds on the clock. Tournament takes one of
                      ${BUILD_SECONDS_OPTIONS.join(" | ")} (default 180); telephone is per TURN and
                      takes one of ${TELEPHONE_TURN_SECONDS_OPTIONS.join(" | ")} (default 90)
  --start-after MS    create mode: grace after the lobby fills before the bot host
                      starts, so you get a look at the roster (default 6000)
  --poll MS           shared poll interval (default 1500)
  --pick-delay MS     bot thinking time per draft pick (default 700)
  --submit-delay MS   bots submit within this long after build opens (default 12000)
  --vote-delay MS     bots vote within this long after a heat opens (default 6000).
                      With a human in the lobby, one bot holds until near the
                      deadline so Cancel stays usable after you vote.
  --allow-remote      permit a non-localhost --base (writes real rooms — be sure)
  --salt S            bot-token salt — tokens are sha1(salt:index), so the same salt
                      re-takes the same seats (default: the room id when joining,
                      a fixed string when creating)
  --help              this text

Notes
  * Voting runs one heat of 3-4 beats at a time and everyone votes in every heat
    (just never for their own beat), so the bots can never rush the tournament
    past you — a heat only settles once your ballot is in, or the timer expires.
  * When a human seat is present, one bot delays its ballot until near the heat
    deadline; otherwise your vote is usually the last one and Cancel never sticks
    (the heat settles the instant everyone connected has voted).
  * Bots build a mix of beats (most solid, one sparse, one wall-of-sound) so the
    grader and the standings have something to separate.
`;

// ---------- args ----------

interface Args {
  base: string;
  room: string | null;
  create: boolean;
  bots: number;
  startAt: number | null;
  game: PartyGameMode;
  kitMode: PartyKitMode;
  kitSize: number;
  buildSeconds: PartySeconds;
  pollMs: number;
  pickMs: number;
  submitMs: number;
  voteMs: number;
  startAfterMs: number;
  salt: string | null;
  allowRemote: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = {
    base: "http://localhost:3000",
    room: null,
    create: false,
    bots: 8,
    startAt: null,
    game: "tournament",
    kitMode: "shared",
    kitSize: 6,
    buildSeconds: 180,
    pollMs: 1_500,
    pickMs: 700,
    submitMs: 12_000,
    voteMs: 6_000,
    startAfterMs: 6_000,
    salt: null,
    allowRemote: false,
  };
  const num = (raw: string | undefined, label: string): number => {
    const n = Number(raw);
    if (!Number.isFinite(n)) die(`--${label} needs a number`);
    return n;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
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
      case "--bots":
        a.bots = Math.floor(num(next, "bots"));
        i++;
        break;
      case "--start-at":
        a.startAt = Math.floor(num(next, "start-at"));
        i++;
        break;
      case "--game":
        if (next !== "tournament" && next !== "telephone") {
          die("--game must be tournament or telephone");
        }
        a.game = next;
        // Telephone runs a much shorter ladder (its clock is per turn, and a
        // full lobby multiplies it by nine). Move off the tournament default
        // unless the caller pinned a timer explicitly.
        if (!argv.includes("--timer")) a.buildSeconds = 90;
        i++;
        break;
      case "--kit-mode":
        if (next !== "shared" && next !== "randomEach" && next !== "draft") {
          die("--kit-mode must be shared, randomEach or draft");
        }
        a.kitMode = next;
        i++;
        break;
      case "--kit-size":
        a.kitSize = Math.floor(num(next, "kit-size"));
        i++;
        break;
      case "--timer": {
        const s = Math.floor(num(next, "timer")) as PartySeconds;
        // Which ladder is legal depends on the game; --game may appear after
        // --timer on the command line, so validate against whichever contains it.
        const ok =
          BUILD_SECONDS_OPTIONS.includes(s as BuildSeconds) ||
          TELEPHONE_TURN_SECONDS_OPTIONS.includes(s as TelephoneTurnSeconds);
        if (!ok) {
          die(
            `--timer must be one of ${BUILD_SECONDS_OPTIONS.join(", ")} (tournament) ` +
              `or ${TELEPHONE_TURN_SECONDS_OPTIONS.join(", ")} (telephone)`
          );
        }
        a.buildSeconds = s;
        i++;
        break;
      }
      case "--poll":
        a.pollMs = num(next, "poll");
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
      case "--vote-delay":
        a.voteMs = num(next, "vote-delay");
        i++;
        break;
      case "--start-after":
        a.startAfterMs = num(next, "start-after");
        i++;
        break;
      case "--salt":
        a.salt = String(next);
        i++;
        break;
      default: {
        if (arg.startsWith("-")) die(`Unknown option ${arg}\n${HELP}`);
        // Positional: a room id, or a full join link to lift the id (and origin) out of.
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

  // These bots are a plain API client — pointed at a deployed origin they would
  // create real rooms in the real Redis. Local by default, remote only on purpose.
  const host = new URL(a.base).hostname;
  if (host !== "localhost" && host !== "127.0.0.1" && host !== "[::1]" && !a.allowRemote) {
    die(
      `Refusing to run bots against ${a.base} — that is not a local backend.\n` +
        `These bots write real rooms to whatever Redis that origin uses.\n` +
        `If you really mean it (a preview deploy, say), add --allow-remote.`
    );
  }
  if (!a.create && !a.room) die(`Pass a room id, or --create.\n${HELP}`);
  if (a.bots < 1) die("--bots must be at least 1");
  if (a.bots > PARTY_MAX_PLAYERS) die(`--bots caps at ${PARTY_MAX_PLAYERS}`);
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
    room?: RedactedPartyRoom;
    [k: string]: unknown;
  };
}

let base = "http://localhost:3000";
/** Set on a 429 so every bot backs off together until the IP bucket refills. */
let backoffUntil = 0;

async function api(
  method: string,
  path: string,
  body?: unknown,
  /** Bot index — becomes an x-forwarded-for so the per-IP rate limiter treats
   * each bot as its own client, the way nine real phones would be. */
  who = 0
): Promise<ApiRes> {
  const wait = backoffUntil - Date.now();
  if (wait > 0) await sleep(wait);
  try {
    const res = await fetch(`${base}/api/${path}`, {
      method,
      headers: {
        "x-forwarded-for": `10.0.0.${(who % 250) + 2}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    let json = {};
    try {
      json = await res.json();
    } catch {
      /* non-JSON error body (a proxy 502, say) */
    }
    if (res.status === 429) {
      backoffUntil = Date.now() + 8_000;
      log("!", "rate limited by the dev backend — pausing the bots for 8s");
    }
    return { status: res.status, json: json as ApiRes["json"] };
  } catch {
    return { status: 0, json: {} };
  }
}

const post = (path: string, body: unknown, who = 0) => api("POST", path, body, who);
const get = (path: string, who = 0) => api("GET", path, undefined, who);

/** Explain the failures that mean "your backend isn't the one I need". */
function fatalFor(res: ApiRes): string | null {
  if (res.status === 0) {
    return `Cannot reach ${base}. Start the backend with:  npm run dev:full\n(plain \`npm run dev\` serves the app but none of the api/ functions.)`;
  }
  if (res.status === 404 && !res.json.error) {
    return `${base} answered 404 for /api/party — that origin has no serverless functions.\nUse the vercel dev origin (default http://localhost:3000), not the Vite one (5173).`;
  }
  if (res.status === 503) {
    return "Backend is up but has no Redis credentials (KV_REST_API_URL / KV_REST_API_TOKEN).\nSee the .env notes in CLAUDE.md.";
  }
  return null;
}

// ---------- bots ----------

type Style = "solid" | "sparse" | "wall";

interface Bot {
  index: number;
  token: string;
  name: string;
  style: Style;
  seat: number | null;
  bpm: number;
  submitted: boolean;
  /** Telephone host: when to press Next on the reveal walkthrough. */
  revealAt: number | null;
  /** Draft pick this bot is currently mulling, and when it will commit. */
  pickingIndex: number | null;
  pickAt: number;
  submitAt: number | null;
  /** heat index → when this bot will cast its ballot. */
  voteAt: Map<number, number>;
  voted: Set<number>;
  /** True once we know it can never take a seat (party started without it). */
  benched: boolean;
}

const BOT_NAMES = [
  "Ada", "Kai", "Nova", "Rhys", "Juno", "Milo", "Sage", "Wren", "Zeke",
];

/** When the lobby first reached the start threshold (drives the start grace). */
let lobbyReadyAt: number | null = null;

/** Consecutive dead polls tolerated (×2s) before the fleet gives up. */
const MAX_MISSES = 60;

const tokenFor = (salt: string, i: number): string =>
  `bot-${createHash("sha1").update(`${salt}:${i}`).digest("hex").slice(0, 24)}`;

function makeBots(count: number, salt: string): Bot[] {
  return Array.from({ length: count }, (_, i) => {
    const rng = mulberry32(hash32(`${salt}:${i}:bpm`));
    return {
      index: i,
      token: tokenFor(salt, i),
      name: `${BOT_NAMES[i % BOT_NAMES.length]} bot`,
      // Mostly competent players, plus one lazy and one masher so the grader
      // and the standings have a real spread to sort.
      style: i % 5 === 3 ? "sparse" : i % 5 === 4 ? "wall" : "solid",
      seat: null,
      bpm: Math.min(
        VERSUS_BPM_MAX,
        Math.max(VERSUS_BPM_MIN, 92 + Math.floor(rng() * 48))
      ),
      submitted: false,
      revealAt: null,
      pickingIndex: null,
      pickAt: 0,
      submitAt: null,
      voteAt: new Map(),
      voted: new Set(),
      benched: false,
    };
  });
}

function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** The kit this seat builds with — shared mode keeps it on the room. */
function kitForSeat(room: RedactedPartyRoom, seat: number): SoundId[] {
  return room.players[seat]?.kit ?? room.kit ?? [];
}

/**
 * A bot's telephone turn: copy what it heard, badly. Drops the odd hit, nudges
 * one off by a step, and now and then attributes a whole lane to a decoy that
 * sounds like it — which is what makes the chain drift instead of just decaying.
 * Seeded, so a given bot on a given turn always mishears the same way.
 */
function misheard(
  heard: Pattern,
  presented: SoundId[],
  steps: number,
  seed: number
): Pattern {
  const rng = mulberry32(seed);
  const out: Pattern = {};
  for (const id of presented) out[id] = new Array(steps).fill(false);
  const realLanes = presented.filter((id) => heard[id]?.some(Boolean));
  const decoys = presented.filter((id) => !realLanes.includes(id));

  for (const id of realLanes) {
    const row = heard[id]!;
    const target =
      decoys.length > 0 && rng() < 0.2
        ? decoys[Math.floor(rng() * decoys.length)]
        : id;
    const lane = out[target]!;
    // A span-N voice only sits on multiples of N; snap so the copy stays legal.
    const span = spanOf(target);
    row.forEach((on, i) => {
      if (!on) {
        if (rng() < 0.04) lane[Math.floor(i / span) * span] = true;
        return;
      }
      if (rng() < 0.18) return;
      const slip = rng() < 0.12 ? (rng() < 0.5 ? -1 : 1) : 0;
      const at = Math.min(steps - 1, Math.max(0, i + slip));
      lane[Math.floor(at / span) * span] = true;
    });
  }
  return out;
}

/**
 * A bot's beat. "solid" runs the real procedural generator (so it grades like a
 * decent human attempt), the other two styles are deliberate outliers that
 * probe the ends of the grader's range.
 */
function buildBeat(kit: SoundId[], steps: number, seed: number, style: Style): Pattern {
  if (style === "solid") return generatePattern(seed, VERSUS_MELODY_GENRE, steps, kit);

  const pattern: Pattern = {};
  for (const id of kit) pattern[id] = new Array(steps).fill(false);

  if (style === "sparse") {
    // Four lonely hits on one lane — near the floor of the grader.
    const lane = pattern[kit[0]]!;
    for (let i = 0; i < steps; i += 8) lane[i] = true;
    return pattern;
  }
  // Wall of sound: every legal slot on every lane (span sounds only start a
  // note on multiples of their span, same rule the grid enforces).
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

const seatName = (room: RedactedPartyRoom, seat: number): string =>
  room.players[seat]?.name ?? `seat ${seat}`;

// ---------- main ----------

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  base = args.base;

  let roomId = args.room;
  // Create mode can't key the tokens off a room id that doesn't exist yet, so it
  // uses a fixed salt; join mode keys off the room so a restart re-takes its seats.
  const salt = args.salt ?? (args.create ? "beatzle-party-bots" : roomId!);
  const bots = makeBots(args.bots, salt);

  if (args.create) {
    const host = bots[0];
    const res = await post(
      "party",
      {
        token: host.token,
        name: host.name,
        gameMode: args.game,
        kitMode: args.kitMode,
        buildSeconds: args.buildSeconds,
        kitSize: args.kitSize,
        picksPerPlayer: args.kitSize,
      },
      host.index
    );
    const fatal = fatalFor(res);
    if (fatal) die(fatal);
    if (res.status !== 200 || !res.json.roomId) {
      die(`Could not create the party: ${res.json.error ?? res.status}`);
    }
    roomId = res.json.roomId;
    host.seat = 0;
    log(
      host.name,
      args.game === "telephone"
        ? `created telephone chain ${roomId} (${args.buildSeconds}s per turn)`
        : `created party ${roomId} (${args.kitMode}, ${args.buildSeconds}s build)`
    );
  }

  const startAt = Math.max(
    PARTY_MIN_PLAYERS,
    Math.min(PARTY_MAX_PLAYERS, args.startAt ?? args.bots + 1)
  );

  const joinUrl = `${base}/#/party?room=${roomId}`;
  const needsHuman = !args.create || startAt > args.bots;

  console.log("");
  console.log(`  Party room : ${roomId}`);
  console.log(`  Bots       : ${bots.map((b) => b.name).join(", ")}`);
  console.log("");
  // The link is the one thing you have to act on, so give it its own boxed
  // block — the bot chatter below scrolls it away within seconds otherwise.
  const box = "─".repeat(joinUrl.length + 2);
  console.log(`  ┌${box}┐`);
  console.log(`  │ ${joinUrl} │`);
  console.log(`  └${box}┘`);
  console.log(
    needsHuman
      ? "  ▲ open that in your browser — the party is waiting for you"
      : "  ▲ bots-only run; open that to watch along"
  );
  console.log("");
  if (args.create) {
    console.log(
      startAt > args.bots
        ? `  Bot host starts the party once ${startAt} players are in (waiting for you).`
        : `  Bot host starts the party at ${startAt} players — no human needed.`
    );
  } else {
    console.log("  You are the host: press Start in the browser once the bots are in.");
  }
  console.log("");

  let lastPhase: RedactedPartyRoom["phase"] | null = null;
  let lastRoster = 0;
  let lastRound = -1;
  let lastSubmits = -1;
  let misses = 0;

  for (let tick = 0; ; tick++) {
    const beacon = bots[tick % bots.length];
    const polled = await get(`party?id=${roomId}&token=${beacon.token}`, beacon.index);

    // Ride out a backend blip — restarting the dev server mid-match shouldn't
    // cost you the bots. Only give up after a couple of minutes of silence.
    if (polled.status === 0) {
      if (++misses > MAX_MISSES) die(fatalFor(polled) ?? "Backend stopped responding.");
      if (misses === 1 || misses % 10 === 0) {
        log("!", `no answer from ${base}, retrying (${misses}/${MAX_MISSES})`);
      }
      await sleep(2_000);
      continue;
    }
    const fatal = fatalFor(polled);
    if (fatal) die(fatal);
    if (polled.status === 404) die(`Party ${roomId} is gone (expired, or never existed).`);
    if (polled.status !== 200 || !polled.json.room) {
      if (++misses > 5) die(`Backend keeps failing: ${polled.json.error ?? polled.status}`);
      await sleep(2_000);
      continue;
    }
    misses = 0;

    let room = polled.json.room;
    // The poll is redacted for the beacon's token, so `you` is its own seat.
    if (room.you !== null) beacon.seat = room.you;

    // --- narrate state changes so the terminal mirrors the browser ---
    if (room.phase !== lastPhase) {
      log(
        "party",
        room.phase === "build"
          ? `phase → build (${room.buildSeconds}s, ${room.steps} steps, ${room.players.length} players)`
          : `phase → ${room.phase}`
      );
      lastPhase = room.phase;
      lastRound = -1;
      lastSubmits = -1;
    }
    if (room.phase === "lobby" && room.players.length !== lastRoster) {
      lastRoster = room.players.length;
      log(
        "lobby",
        `${room.players.length}/${startAt}: ${room.players.map((p) => p.name).join(", ")}`
      );
    }
    // Re-surface the link while the lobby still needs you — the roster and
    // retry chatter push the opening banner off screen fast.
    if (room.phase === "lobby" && room.players.length < startAt) {
      const everyNTicks = Math.max(1, Math.round(20_000 / args.pollMs));
      if (tick > 0 && tick % everyNTicks === 0) {
        log("waiting", `for you → ${joinUrl}`);
      }
    }
    if (room.phase === "build") {
      const n = room.players.filter((p) => p.submitted).length;
      if (n !== lastSubmits) {
        lastSubmits = n;
        log("build", `${n}/${room.players.length} submitted`);
      }
    }
    if (room.phase === "voting" && room.tournament?.heats) {
      const t = room.tournament;
      if (t.heatIndex !== lastRound) {
        lastRound = t.heatIndex;
        const heat = t.heats[t.heatIndex];
        const groups = t.heats.filter((h) => h.stage === "group").length;
        const which =
          heat?.stage === "final" ? "final" : `heat ${t.heatIndex + 1}/${groups}`;
        const field = (heat?.seats ?? []).map((s) => seatName(room, s)).join("  |  ");
        log("voting", `${which}: ${field}`);
      }
    }

    room = await runBots(room, bots, args, startAt);

    if (room.phase === "done") {
      report(room);
      return;
    }
    if (room.phase === "abandoned") {
      log("party", "room abandoned — everyone left.");
      return;
    }
    await sleep(args.pollMs);
  }
}

/**
 * Everything the fleet owes the current snapshot. Actions return a fresh room,
 * which is threaded forward so a draft can run several picks in one tick (the
 * pick that hands the turn to the next bot is visible immediately).
 */
async function runBots(
  room: RedactedPartyRoom,
  bots: Bot[],
  args: Args,
  startAt: number
): Promise<RedactedPartyRoom> {
  const roomId = room.id;

  // Adopt seats we don't know yet. This is what lets the fleet be restarted in
  // the middle of a match (same salt ⇒ same tokens ⇒ same seats) and carry on
  // voting: the rotating beacon poll would eventually tell each bot its own
  // seat, but matching on name snaps the whole fleet back on the first tick.
  for (const bot of bots) {
    if (bot.seat !== null) continue;
    const seat = room.players.findIndex((p) => p.name === bot.name);
    if (seat >= 0) {
      bot.seat = seat;
      if (room.phase !== "lobby") log(bot.name, `rejoined at seat ${seat}`);
    }
  }

  switch (room.phase) {
    case "lobby": {
      for (const bot of bots) {
        if (bot.seat !== null || bot.benched) continue;
        if (room.players.length >= PARTY_MAX_PLAYERS) break;
        const res = await post(
          "party-action",
          { roomId, token: bot.token, action: "join", name: bot.name },
          bot.index
        );
        if (res.status === 200 && res.json.room) {
          room = res.json.room;
          bot.seat = room.you;
          log(bot.name, `joined (seat ${bot.seat})`);
        } else if (res.status === 409) {
          bot.benched = true;
          log(bot.name, `could not join: ${res.json.error}`);
        }
      }
      // Bot host kicks things off once the lobby is as full as we asked for —
      // after a short beat, so a human who just joined gets to see the roster
      // instead of being yanked straight onto the build grid.
      const host = bots.find((b) => b.seat === 0);
      if (host && room.players.length >= startAt) {
        if (lobbyReadyAt === null) {
          lobbyReadyAt = Date.now();
          log("lobby", `full — starting in ${Math.round(args.startAfterMs / 1000)}s`);
        }
        if (Date.now() - lobbyReadyAt < args.startAfterMs) return room;
        const res = await post(
          "party-action",
          { roomId, token: host.token, action: "start" },
          host.index
        );
        if (res.status === 200 && res.json.room) {
          room = res.json.room;
          log(host.name, "started the party");
        }
      } else {
        lobbyReadyAt = null; // somebody left before the countdown finished
      }
      return room;
    }

    case "draft": {
      // Run the pick clock forward while consecutive turns belong to bots.
      for (let guard = 0; guard < 16 && room.phase === "draft" && room.draft; guard++) {
        const draft = room.draft;
        const turn = draft.order[draft.pickIndex];
        const bot = bots.find((b) => b.seat === turn);
        if (!bot) return room; // a human is on the clock
        if (bot.pickingIndex !== draft.pickIndex) {
          bot.pickingIndex = draft.pickIndex;
          bot.pickAt = Date.now() + args.pickMs * (0.5 + Math.random());
        }
        const waitFor = bot.pickAt - Date.now();
        if (waitFor > args.pollMs) return room; // come back on a later tick
        if (waitFor > 0) await sleep(waitFor);

        // Same deterministic heuristic the server uses for a timed-out pick
        // (busiest sound in a role this kit is missing), nudged off the room
        // seed so the bots don't all draft in lockstep.
        const sound = partyAutoPickSound(draft, (room.seed ^ (turn * 0x9e37)) >>> 0);
        const res = await post(
          "party-action",
          { roomId, token: bot.token, action: "pick", sound },
          bot.index
        );
        if (res.status === 200 && res.json.room) {
          room = res.json.room;
          log(bot.name, `drafted ${sound}  (${draft.pickIndex + 1}/${draft.order.length})`);
        } else {
          // 409s here are normal: a deadline auto-pick beat us to the turn.
          if (res.status !== 409) log(bot.name, `pick failed: ${res.json.error ?? res.status}`);
          return room;
        }
      }
      return room;
    }

    case "build": {
      // Telephone builds one seat at a time — only the bot on the clock acts,
      // and it copies what the server let it hear rather than generating fresh.
      if (room.gameMode === "telephone") {
        const t = room.telephone;
        if (!t) return room;
        const activeSeat = t.order[t.turnIndex];
        const bot = bots.find((b) => b.seat === activeSeat);
        const link = t.links[t.turnIndex];
        if (!bot || !link || link.submitted) return room;

        if (bot.submitAt === null) {
          bot.submitAt = Date.now() + args.submitMs * (0.25 + 0.75 * Math.random());
          return room;
        }
        if (Date.now() < bot.submitAt) return room;

        // `hearing` is redacted to the seat on the clock only, and the shared
        // poll loop rotates whose token it uses — so this snapshot almost never
        // carries it. Re-poll as the active bot to get the beat to copy.
        const mine = await get(`party?id=${roomId}&token=${bot.token}`, bot.index);
        if (mine.status !== 200 || !mine.json.room) return room;
        room = mine.json.room;
        const t2 = room.telephone;
        const link2 = t2?.links[t2.turnIndex];
        if (!t2 || !link2 || link2.submitted) return room;
        const kit = link2.kit ?? [];
        if (kit.length === 0) return room;
        // Spend the listens the way a player would, so the budget is exercised.
        while ((link2.listens ?? 0) < TELEPHONE_MAX_LISTENS) {
          const res = await post(
            "party-action",
            { roomId, token: bot.token, action: "listen" },
            bot.index
          );
          if (res.status !== 200 || !res.json.room) break;
          room = res.json.room;
          const fresh = room.telephone?.links[room.telephone.turnIndex];
          if (!fresh || fresh.listens <= (link2.listens ?? 0)) break;
          link2.listens = fresh.listens;
        }

        const heard = t2.hearing
          ? (decodeVersusPattern(t2.hearing.pattern, t2.hearing.kit, room.steps) ?? {})
          : {};
        const seed = (room.seed ^ hash32(`${bot.token}:tele${t2.turnIndex}`)) >>> 0;
        const beat = misheard(heard, kit, room.steps, seed);
        const res = await post(
          "party-action",
          {
            roomId,
            token: bot.token,
            action: "submit",
            pattern: encodeVersusPattern(beat, kit, room.steps),
            bpm: room.bpm,
          },
          bot.index
        );
        if (res.status === 200 && res.json.room) {
          room = res.json.room;
          bot.submitAt = null;
          log(bot.name, `passed on turn ${t2.turnIndex + 1}`);
        } else if (res.status !== 409) {
          log(bot.name, `turn submit failed: ${res.json.error ?? res.status}`);
        }
        return room;
      }

      for (const bot of bots) {
        if (bot.seat === null || bot.submitted) continue;
        if (room.players[bot.seat]?.submitted) {
          bot.submitted = true;
          continue;
        }
        const kit = kitForSeat(room, bot.seat);
        if (kit.length === 0) continue; // kit not published yet
        if (bot.submitAt === null) {
          bot.submitAt = Date.now() + args.submitMs * (0.25 + 0.75 * Math.random());
          continue;
        }
        if (Date.now() < bot.submitAt) continue;

        const seed = (room.seed ^ hash32(`${bot.token}:beat`)) >>> 0;
        const beat = buildBeat(kit, room.steps, seed, bot.style);
        const res = await post(
          "party-action",
          {
            roomId,
            token: bot.token,
            action: "submit",
            pattern: encodeVersusPattern(beat, kit, room.steps),
            bpm: bot.bpm,
          },
          bot.index
        );
        if (res.status === 200 && res.json.room) {
          room = res.json.room;
          bot.submitted = true;
          log(bot.name, `submitted a ${bot.style} beat at ${bot.bpm} bpm`);
        } else if (res.status === 409) {
          bot.submitted = true; // already in, or the build window closed
        } else {
          log(bot.name, `submit failed: ${res.json.error ?? res.status}`);
        }
      }
      return room;
    }

    case "voting": {
      const t = room.tournament;
      if (!t?.heats) return room;
      const hi = t.heatIndex;
      const heat = t.heats[hi];
      if (!heat || heat.winner !== undefined) return room;

      // Feature: party vote-cancel — seats not in our bot fleet are humans.
      // Hold one bot's ballot until near the deadline so the human can Cancel
      // after voting (heat settles the moment every connected player has voted).
      const botSeats = new Set(
        bots.map((b) => b.seat).filter((s): s is number => s !== null)
      );
      const hasHuman = room.players.some((_, i) => !botSeats.has(i));
      const unvotedBots = bots.filter(
        (b) => b.seat !== null && !b.voted.has(hi)
      );
      // Highest-index unvoted bot is the anchor; stable across ticks.
      const anchorId =
        hasHuman && unvotedBots.length > 0
          ? Math.max(...unvotedBots.map((b) => b.index))
          : -1;

      for (const bot of bots) {
        if (bot.seat === null) continue;
        if (bot.voted.has(hi)) continue;
        // Everyone votes in every heat — you just can't back your own beat.
        const options = heat.seats.filter((s) => s !== bot.seat);
        if (options.length === 0) continue;
        if (!bot.voteAt.has(hi)) {
          const quick =
            Date.now() + args.voteMs * (0.15 + 0.85 * Math.random());
          if (bot.index === anchorId && typeof t.deadline === "number") {
            // ~20s before the cap, but never sooner than the quick window.
            const holdUntil = Math.max(quick, t.deadline - 20_000);
            bot.voteAt.set(hi, holdUntil);
            log(
              bot.name,
              `holding ballot in heat ${hi + 1} until human can Cancel`
            );
          } else {
            bot.voteAt.set(hi, quick);
          }
          continue;
        }
        if (Date.now() < bot.voteAt.get(hi)!) continue;

        const seat = pickBest(room, options);
        const res = await post(
          "party-action",
          { roomId, token: bot.token, action: "vote", heat: hi, seat },
          bot.index
        );
        if (res.status !== 0) bot.voted.add(hi);
        if (res.status === 200 && res.json.room) {
          room = res.json.room;
          log(bot.name, `voted ${seatName(room, seat)} in heat ${hi + 1}`);
          const fresh = room.tournament;
          if (!fresh || fresh.heatIndex !== hi || room.phase !== "voting") {
            return room; // heat settled under us — re-read on the next tick
          }
        } else if (res.status !== 409 && res.status !== 403) {
          log(bot.name, `vote failed: ${res.json.error ?? res.status}`);
        }
      }
      return room;
    }

    // Telephone: the host drives the walkthrough. If a human is hosting we stay
    // out of it; if a bot has seat 0 it advances on a timer so a bots-only run
    // still reaches `done`.
    case "reveal": {
      const host = bots.find((b) => b.seat === 0);
      if (!host) return room;
      if (host.revealAt === null) {
        host.revealAt = Date.now() + args.voteMs;
        return room;
      }
      if (Date.now() < host.revealAt) return room;
      const res = await post(
        "party-action",
        { roomId, token: host.token, action: "revealNext" },
        host.index
      );
      if (res.status === 200 && res.json.room) {
        room = res.json.room;
        host.revealAt = null;
      } else if (res.status !== 409) {
        log(host.name, `revealNext failed: ${res.json.error ?? res.status}`);
      }
      return room;
    }

    default:
      return room;
  }
}

/**
 * How a bot judges a heat: mostly it backs the best-graded beat on offer (the
 * server publishes every quality score once voting opens), with enough noise
 * that tallies aren't a foregone conclusion and ties still reach the auto-judge.
 */
function pickBest(room: RedactedPartyRoom, seats: number[]): number {
  const ranked = [...seats].sort(
    (x, y) =>
      (room.players[y]?.quality?.total ?? 0) - (room.players[x]?.quality?.total ?? 0)
  );
  if (Math.random() < 0.25 && ranked.length > 1) {
    // Back a random also-ran a quarter of the time.
    return ranked[1 + Math.floor(Math.random() * (ranked.length - 1))];
  }
  return ranked[0];
}

// ---------- final report ----------

function report(room: RedactedPartyRoom): void {
  if (room.gameMode === "telephone") return reportTelephone(room);
  const t = room.tournament;
  console.log("");
  if (t?.championSeat !== undefined) {
    console.log(`  🏆 Champion: ${seatName(room, t.championSeat)}`);
  }
  if (t?.standings) {
    console.log("");
    console.log("  Final standings");
    t.standings.forEach((seat, i) => {
      const q = room.players[seat]?.quality;
      console.log(
        `   ${String(i + 1).padStart(2)}. ${seatName(room, seat).padEnd(12)} ` +
          `grade ${q ? String(Math.round(q.total)).padStart(3) : "  ?"}` +
          `   ${q ? bands(q) : ""}`
      );
    });
  }
  if (t?.heats.length) {
    console.log("");
    console.log("  Heats");
    t.heats.forEach((h, i) => {
      const win = h.winner !== undefined ? seatName(room, h.winner) : "unresolved";
      const field = h.seats
        .map((s, j) => `${seatName(room, s)} ${h.tallies[j]}`)
        .join("  ");
      console.log(
        `   ${String(i + 1).padStart(2)} ${h.stage.padEnd(5)} ` +
          `${field.padEnd(48)} → ${win} (${h.resolvedBy ?? "—"})`
      );
    });
  }
  console.log("");
  console.log(`  Replay it in the browser: ${base}/#/party?room=${room.id}`);
  console.log("");
}

/** The chain, in play order, with how faithful each link was to what it heard. */
function reportTelephone(room: RedactedPartyRoom): void {
  const t = room.telephone;
  console.log("");
  console.log("  Down the line");
  console.log(`   00. ${"(the original)".padEnd(14)}   —`);
  (t?.links ?? []).forEach((link, i) => {
    const kit = (link.kit ?? []).join(" ");
    console.log(
      `   ${String(i + 1).padStart(2)}. ${seatName(room, link.seat).padEnd(14)} ` +
        `${link.accuracy !== undefined ? String(link.accuracy).padStart(3) + "%" : "   —"}` +
        `   ${kit}`
    );
  });
  const scored = (t?.links ?? []).filter((l) => l.accuracy !== undefined);
  if (scored.length) {
    const best = scored.reduce((a, b) => ((b.accuracy ?? 0) > (a.accuracy ?? 0) ? b : a));
    console.log("");
    console.log(`  👂 Best ear: ${seatName(room, best.seat)} (${best.accuracy}%)`);
  }
  console.log("");
  console.log(`  Replay it in the browser: ${base}/#/party?room=${room.id}`);
  console.log("");
}

/** Per-component percentages, so a bad grade says *why* it was bad. */
function bands(q: QualityBreakdown): string {
  return (Object.keys(COMPONENT_LABELS) as QualityComponentKey[])
    .map((k) => {
      const pct = q.max[k] > 0 ? Math.round((100 * q.components[k]) / q.max[k]) : 0;
      return `${COMPONENT_LABELS[k]} ${pct}%`;
    })
    .join("  ");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
