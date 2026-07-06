// End-to-end smoke test for the versus API. Requires a running backend with
// Upstash credentials (npm run dev:full, or a deployed preview):
//
//   node scripts/versus-smoke.mjs [baseUrl]
//
// Walks: create -> join -> ready x2 -> submit x2 -> algo result;
// draft turn order + wrong-turn rejection; double-submit conflict;
// queue join from two tokens; vote flow basics (open info + player-vote block).

const BASE = process.argv[2] ?? "http://localhost:3000";

const HOST = "smoke-host-" + Math.random().toString(36).slice(2, 10);
const GUEST = "smoke-guest-" + Math.random().toString(36).slice(2, 10);

let failures = 0;

function assert(cond, label) {
  if (cond) {
    console.log(`  ok  ${label}`);
  } else {
    failures++;
    console.error(`FAIL  ${label}`);
  }
}

async function api(method, path, body) {
  const res = await fetch(`${BASE}/api/${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* non-JSON error body */
  }
  return { status: res.status, json };
}

const post = (path, body) => api("POST", path, body);
const get = (path) => api("GET", path);

// Build an encoded pattern the same way versusCodec does (kit lanes in the
// canonical catalog order, one bitstring per lane).
const CATALOG = [
  "bass", "snare", "hat", "clap", "tom", "openHat", "rim", "shaker",
  "crash", "pluck", "chord", "lead", "ride", "clave", "sub", "conga",
];
function encodePattern(kit, steps, hitSteps) {
  const ordered = CATALOG.filter((id) => kit.includes(id));
  const lanes = ordered.map((id) => {
    let bits = "";
    for (let i = 0; i < steps; i++) bits += hitSteps[id]?.includes(i) ? "1" : "0";
    return `${id}:${bits}`;
  });
  return Buffer.from(`v1|${lanes.join(",")}`, "binary").toString("base64");
}

async function standardAlgoFlow() {
  console.log("\n== standard 1v1, algo judged ==");
  const create = await post("room", {
    token: HOST, name: "Hosty", matchMode: "standard", judge: "algo",
    genre: "house", buildSeconds: 60, kitSize: 5,
  });
  assert(create.status === 200 && create.json?.ok, "room created");
  const roomId = create.json.roomId;
  const kit = create.json.room.kit;
  assert(Array.isArray(kit) && kit.length === 5, "room has a 5-sound kit");

  const join = await post("room-action", { roomId, token: GUEST, action: "join", name: "Guesty" });
  assert(join.status === 200 && join.json.room.players.length === 2, "guest joined");

  const third = await post("room-action", { roomId, token: "smoke-third-000", action: "join", name: "Nope" });
  assert(third.status === 409 && third.json.full === true, "third joiner rejected with full flag");

  await post("room-action", { roomId, token: HOST, action: "ready" });
  const r2 = await post("room-action", { roomId, token: GUEST, action: "ready" });
  assert(r2.json.room.phase === "build", "both ready -> build phase");
  assert(typeof r2.json.room.buildDeadline === "number", "build deadline set");

  const goodBeat = encodePattern(kit, 16, {
    bass: [0, 4, 8, 12], clap: [4, 12], openHat: [2, 6, 10, 14],
  });
  const dullBeat = encodePattern(kit, 16, { bass: [0] });

  const bad = await post("room-action", { roomId, token: HOST, action: "submit", pattern: "garbage!!" });
  assert(bad.status === 400, "malformed pattern rejected");

  const s1 = await post("room-action", { roomId, token: HOST, action: "submit", pattern: goodBeat });
  assert(s1.status === 200 && s1.json.room.players.find((p) => p.you).submitted, "host submitted");

  const again = await post("room-action", { roomId, token: HOST, action: "submit", pattern: dullBeat });
  assert(again.status === 409, "different re-submit rejected");
  const idem = await post("room-action", { roomId, token: HOST, action: "submit", pattern: goodBeat });
  assert(idem.status === 200, "identical re-submit is idempotent");

  const s2 = await post("room-action", { roomId, token: GUEST, action: "submit", pattern: dullBeat });
  assert(s2.json.room.phase === "done", "both submitted -> done");
  assert(s2.json.room.result?.winner === 0, "stronger beat (host) wins");
  assert(Array.isArray(s2.json.room.result?.breakdown), "breakdowns present");
  assert(Array.isArray(s2.json.room.patterns), "patterns revealed after done");

  const spectate = await get(`room?id=${roomId}`);
  assert(spectate.json.room.you === null, "spectator poll has you=null");
}

async function draftFlow() {
  console.log("\n== draft mode turn order ==");
  const create = await post("room", {
    token: HOST, name: "Hosty", matchMode: "draft", judge: "algo",
    genre: "trap", buildSeconds: 60,
  });
  const roomId = create.json.roomId;
  await post("room-action", { roomId, token: GUEST, action: "join", name: "Guesty" });
  await post("room-action", { roomId, token: HOST, action: "ready" });
  const rdy = await post("room-action", { roomId, token: GUEST, action: "ready" });
  assert(rdy.json.room.phase === "draft", "both ready -> draft phase");
  assert(rdy.json.room.draft.pool.length === 16, "full 16-sound pool");

  const wrongTurn = await post("room-action", { roomId, token: GUEST, action: "pick", sound: "bass" });
  assert(wrongTurn.status === 409, "guest can't take host's first pick");

  // Order: A B B A B A B A B A B A
  const order = [HOST, GUEST, GUEST, HOST, GUEST, HOST, GUEST, HOST, GUEST, HOST, GUEST, HOST];
  let state = null;
  for (let i = 0; i < order.length; i++) {
    const poolPoll = await get(`room?id=${roomId}&token=${order[i]}`);
    const pool = poolPoll.json.room.draft.pool;
    state = await post("room-action", { roomId, token: order[i], action: "pick", sound: pool[0] });
    if (state.status !== 200) break;
  }
  assert(state?.json?.room.phase === "build", "12 picks -> build phase");
  assert(
    state.json.room.draft.picks[0].length === 6 && state.json.room.draft.picks[1].length === 6,
    "6 picks each"
  );

  const taken = await post("room-action", { roomId, token: HOST, action: "pick", sound: "bass" });
  assert(taken.status === 409, "picking after draft ends rejected");
}

async function queueFlow() {
  console.log("\n== random queue ==");
  const qa = "smoke-qa-" + Math.random().toString(36).slice(2, 10);
  const qb = "smoke-qb-" + Math.random().toString(36).slice(2, 10);
  const j1 = await post("queue", { action: "join", token: qa, name: "QueueA" });
  assert(j1.json.matched === false, "first joiner waits");
  const j2 = await post("queue", { action: "join", token: qb, name: "QueueB" });
  assert(j2.json.matched === true && j2.json.roomId, "second joiner matches");
  const p1 = await post("queue", { action: "poll", token: qa });
  assert(p1.json.matched === true && p1.json.roomId === j2.json.roomId, "first joiner learns room via poll");
  const room = await get(`room?id=${j2.json.roomId}&token=${qa}`);
  assert(room.json.room.isQueueMatch === true && room.json.room.judge === "algo", "queue room is algo-judged");
  await post("queue", { action: "cancel", token: qa });
  await post("queue", { action: "cancel", token: qb });
}

async function voteFlow() {
  console.log("\n== vote-judged room ==");
  const create = await post("room", {
    token: HOST, name: "Hosty", matchMode: "standard", judge: "vote",
    genre: "disco", buildSeconds: 60, kitSize: 4,
  });
  const roomId = create.json.roomId;
  const kit = create.json.room.kit;
  await post("room-action", { roomId, token: GUEST, action: "join", name: "Guesty" });
  await post("room-action", { roomId, token: HOST, action: "ready" });
  await post("room-action", { roomId, token: GUEST, action: "ready" });
  const beat = encodePattern(kit, 16, { bass: [0, 4, 8, 12] });
  await post("room-action", { roomId, token: HOST, action: "submit", pattern: beat });
  const s2 = await post("room-action", { roomId, token: GUEST, action: "submit", pattern: beat });
  assert(s2.json.room.phase === "voting", "both submitted -> voting phase");

  const infoRes = await get(`vote?id=${roomId}&voterToken=smoke-voter-0001`);
  assert(infoRes.json.vote?.open === true, "vote info is open");
  assert(infoRes.json.vote.beats.a && infoRes.json.vote.beats.b, "both beats present");
  assert(infoRes.json.vote.names === undefined, "names hidden while open");

  const selfVote = await post("vote", { roomId, voterToken: HOST, choice: "a" });
  assert(selfVote.status === 403, "players can't vote on their own match");

  const v1 = await post("vote", { roomId, voterToken: "smoke-voter-0001", choice: "a" });
  assert(v1.json.counted === true, "stranger vote counted");
  const v2 = await post("vote", { roomId, voterToken: "smoke-voter-0001", choice: "b" });
  assert(v2.json.counted === false, "duplicate voter not double-counted");

  await post("room-action", { roomId, token: HOST, action: "closeVoting" });
  const close2 = await post("room-action", { roomId, token: GUEST, action: "closeVoting" });
  assert(close2.json.room.phase === "done", "both closed -> done");
  assert(close2.json.room.result?.votes, "vote tallies snapshotted");

  const after = await get(`vote?id=${roomId}`);
  assert(after.json.vote.open === false && after.json.vote.names, "closed vote reveals names");
}

console.log(`versus smoke vs ${BASE}`);
try {
  await standardAlgoFlow();
  await draftFlow();
  await queueFlow();
  await voteFlow();
} catch (err) {
  failures++;
  console.error("FAIL  unhandled error:", err);
}
console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
