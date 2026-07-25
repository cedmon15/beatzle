import { test, expect, type Page } from "@playwright/test";

// Visual QA for the versus (Beat Battle) mode. The backend is mocked with
// page.route so these stay hermetic like the rest of the suite: fixtures walk
// every screen state — home config, queue, lobby, draft, build, waiting,
// result (algo + votes + forfeit), player-side voting, the public vote page,
// spectator view, and the backend-unreachable banner. Screenshots land in
// e2e/screenshots/ prefixed by project name (desktop / tablet / phone).

const shot = (name: string) =>
  `e2e/screenshots/${test.info().project.name}-versus-${name}`;

// ---------- fixture builders ----------

const CATALOG = [
  "bass", "snare", "hat", "clap", "tom", "openHat", "rim", "shaker",
  "crash", "pluck", "chord", "lead", "ride", "clave", "sub", "conga",
];

/** Encode a beat exactly like versusCodec (v1, all kit lanes, catalog order). */
function encodeBeat(
  kit: string[],
  steps: number,
  hits: Record<string, number[]>
): string {
  const ordered = CATALOG.filter((id) => kit.includes(id));
  const lanes = ordered.map((id) => {
    let bits = "";
    for (let i = 0; i < steps; i++) bits += hits[id]?.includes(i) ? "1" : "0";
    return `${id}:${bits}`;
  });
  return Buffer.from(`v1|${lanes.join(",")}`, "binary").toString("base64");
}

const KIT = ["bass", "hat", "clap", "openHat", "sub"];
const ROOM_ID = "BATTLE";
const STEPS = 32; // versus is a two-bar, 32-step grid

// Two-bar beats (bar 2 left sparse — hits fit within one bar of the fixture).
const BEAT_A = encodeBeat(KIT, STEPS, {
  bass: [0, 4, 8, 12, 16, 20, 24, 28],
  hat: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30],
  clap: [4, 12, 20, 28],
  openHat: [2, 6, 10, 14],
  sub: [0, 8, 16, 24],
});
const BEAT_B = encodeBeat(KIT, STEPS, {
  bass: [0, 8, 16, 24],
  hat: [0, 4, 8, 12, 16, 20, 24, 28],
  clap: [4, 12, 20, 28],
  sub: [0, 16],
});

interface PlayerFix {
  name: string;
  ready: boolean;
  you: boolean;
  submitted: boolean;
  closedVoting: boolean;
  connected: boolean;
  bpm: number;
}

const player = (over: Partial<PlayerFix> = {}): PlayerFix => ({
  name: "Ada",
  ready: false,
  you: false,
  submitted: false,
  closedVoting: false,
  connected: true,
  bpm: 110,
  ...over,
});

function roomFix(over: Record<string, unknown> = {}) {
  return {
    id: ROOM_ID,
    phase: "lobby",
    matchMode: "standard",
    judge: "algo",
    bpm: 110,
    steps: STEPS,
    buildSeconds: 180,
    seed: 12345,
    kit: KIT,
    players: [player({ you: true, name: "You" })],
    isQueueMatch: false,
    you: 0,
    ...over,
  };
}

const breakdown = (
  total: number,
  scale = 1
): Record<string, unknown> => ({
  total,
  components: {
    foundation: 22 * scale,
    vibe: 13 * scale,
    timekeeping: 13 * scale,
    groove: 12 * scale,
    density: 12 * scale,
    coverage: 13 * scale,
  },
  max: {
    foundation: 25,
    vibe: 15,
    timekeeping: 15,
    groove: 15,
    density: 15,
    coverage: 15,
  },
});

/**
 * Intercept /api/* with swappable state. `getRoom` is re-read per request, so
 * tests can advance the match mid-flight; room-action POSTs reply with the
 * current (possibly swapped) state too.
 */
async function serveVersus(
  page: Page,
  state: {
    getRoom?: () => Record<string, unknown>;
    getVote?: () => Record<string, unknown>;
    onAction?: (action: string) => void;
    queueMatched?: () => boolean;
  }
) {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const reply = (body: Record<string, unknown>, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, serverNow: Date.now(), ...body }),
      });

    if (url.pathname.endsWith("/api/room") && method === "GET") {
      if (!state.getRoom) return reply({ ok: false, error: "no room" }, 404);
      return reply({ room: state.getRoom() });
    }
    if (url.pathname.endsWith("/api/room-action")) {
      const body = route.request().postDataJSON() as { action?: string };
      state.onAction?.(body.action ?? "");
      return reply({ room: state.getRoom?.() ?? {} });
    }
    if (url.pathname.endsWith("/api/queue")) {
      const body = route.request().postDataJSON() as { action?: string };
      const matched = state.queueMatched?.() ?? false;
      if (body.action === "cancel") return reply({});
      return reply(matched ? { matched: true, roomId: ROOM_ID } : { matched: false });
    }
    if (url.pathname.endsWith("/api/vote") && method === "GET") {
      if (!state.getVote) return reply({ ok: false, error: "no vote" }, 404);
      return reply({ vote: state.getVote() });
    }
    if (url.pathname.endsWith("/api/vote") && method === "POST") {
      return reply({ counted: true, tallies: { a: 5, b: 9 } });
    }
    return reply({});
  });
}

// ---------- screens ----------

test("versus home: config form and quick match", async ({ page }) => {
  await serveVersus(page, {});
  await page.goto("/#/versus");
  await expect(page.getByText(/beat battle/i).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /create challenge/i })).toBeVisible();
  await expect(page.getByRole("button", { name: /find a rival/i })).toBeVisible();
  // Draft mode swaps the kit-size row for a draft blurb (first Mode segment is
  // the friend-challenge form; Quick match has its own Mode toggle too).
  await page.getByRole("button", { name: /^draft$/i }).first().click();
  await expect(page.getByText(/take turns drafting/i)).toBeVisible();
  await page.getByRole("button", { name: /^standard$/i }).first().click();
  await page.screenshot({ path: shot("00-home.png"), fullPage: true });
});

test("queue: waiting for a rival", async ({ page }) => {
  await serveVersus(page, { queueMatched: () => false });
  await page.goto("/#/versus");
  await page.getByRole("button", { name: /find a rival/i }).click();
  await expect(page.getByText(/finding a rival/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /cancel/i })).toBeVisible();
  await page.screenshot({ path: shot("01-queue.png"), fullPage: true });
});

test("lobby: waiting for challenger, then both seated", async ({ page }) => {
  let guests = false;
  await serveVersus(page, {
    getRoom: () =>
      roomFix(
        guests
          ? {
              players: [
                player({ you: true, name: "You", ready: true }),
                player({ name: "Rival" }),
              ],
            }
          : {}
      ),
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.getByText(/waiting for a challenger/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /copy invite link/i })).toBeVisible();
  await page.screenshot({ path: shot("02-lobby-waiting.png"), fullPage: true });

  guests = true;
  await expect(page.getByText("Rival")).toBeVisible({ timeout: 5_000 });
  await expect(page.getByText(/not ready/i)).toBeVisible();
  await page.screenshot({ path: shot("03-lobby-full.png"), fullPage: true });
});

test("draft: my pick with countdown, then their pick", async ({ page }) => {
  let pickIndex = 0;
  const picks: [string[], string[]] = [[], []];
  const pool = () => CATALOG.filter((id) => !picks[0].includes(id) && !picks[1].includes(id));
  await serveVersus(page, {
    getRoom: () =>
      roomFix({
        phase: "draft",
        matchMode: "draft",
        kit: undefined,
        players: [player({ you: true, name: "You", ready: true }), player({ name: "Rival", ready: true })],
        draft: {
          picks,
          pool: pool(),
          pickIndex,
          deadline: Date.now() + 18_000,
        },
      }),
    onAction: (action) => {
      if (action === "pick") {
        picks[0].push("bass");
        pickIndex = 1;
      }
    },
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.getByText(/draft your kit/i)).toBeVisible();
  await expect(page.getByText(/your pick!/i)).toBeVisible();
  await expect(page.getByRole("timer")).toBeVisible();
  // Arm a chip -> confirm button names the sound.
  await page.locator('.versus-draft-pool [data-sound="bass"]').click();
  await expect(page.getByRole("button", { name: /draft boom/i })).toBeEnabled();
  await page.screenshot({ path: shot("04-draft-my-pick.png"), fullPage: true });

  await page.getByRole("button", { name: /draft boom/i }).click();
  await expect(page.getByText(/rival is picking/i)).toBeVisible({ timeout: 5_000 });
  await page.screenshot({ path: shot("05-draft-their-pick.png"), fullPage: true });
});

test("build: countdown, rival status, then waiting after submit", async ({ page }) => {
  let submitted = false;
  await serveVersus(page, {
    getRoom: () =>
      roomFix({
        phase: "build",
        buildDeadline: Date.now() + 95_000,
        players: [
          player({ you: true, name: "You", ready: true, submitted }),
          player({ name: "Rival", ready: true, submitted: true }),
        ],
      }),
    onAction: (action) => {
      if (action === "submit") submitted = true;
    },
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.getByText(/build your beat/i)).toBeVisible();
  await expect(page.getByRole("timer")).toBeVisible();
  await expect(page.getByText(/rival has submitted!/i)).toBeVisible();

  // Place a few hits so the screenshot shows a real grid.
  const cells = page.getByRole("button", { name: /step/i });
  await cells.nth(0).click();
  await cells.nth(4).click();
  await cells.nth(8).click();
  await page.screenshot({ path: shot("06-build.png"), fullPage: true });

  await page.getByRole("button", { name: /submit beat/i }).click();
  await expect(page.getByText(/beat locked in/i)).toBeVisible({ timeout: 5_000 });
  await page.screenshot({ path: shot("07-waiting.png"), fullPage: true });
});

test("result: auto-judge breakdown with winner", async ({ page }) => {
  // Reduced motion snaps the reveal to crowned so asserts see final copy/scores.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await serveVersus(page, {
    getRoom: () =>
      roomFix({
        phase: "done",
        players: [
          player({ you: true, name: "You", ready: true, submitted: true }),
          player({ name: "Rival", ready: true, submitted: true }),
        ],
        patterns: [BEAT_A, BEAT_B],
        result: { winner: 0, breakdown: [breakdown(87), breakdown(64, 0.72)] },
      }),
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.locator(".versus-result")).toHaveAttribute(
    "data-reveal",
    "crowned",
  );
  await expect(page.getByText(/you win/i)).toBeVisible();
  await expect(page.getByText("87")).toBeVisible();
  // Player-facing Identity label; wire key in mocks stays `foundation`.
  await expect(page.getByText(/identity/i).first()).toBeVisible();
  await expect(page.getByText(/^vibe$/i).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /new battle/i })).toBeVisible();
  await page.screenshot({ path: shot("08-result-algo.png"), fullPage: true });
});

test("result: forfeit walkover", async ({ page }) => {
  await serveVersus(page, {
    getRoom: () =>
      roomFix({
        phase: "done",
        players: [
          player({ you: true, name: "You", ready: true, submitted: true }),
          player({ name: "Rival", ready: true, connected: false }),
        ],
        patterns: [BEAT_A, null],
        result: { winner: 0, byForfeit: true },
      }),
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.getByText(/won by walkover/i)).toBeVisible();
  await expect(page.getByText(/no beat was submitted/i)).toBeVisible();
  await page.screenshot({ path: shot("09-result-forfeit.png"), fullPage: true });
});

/** Desktop-only mid-reveal frames for the drumroll → bars → crown climax. */
test("result: auto-judge grade climax frames", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only grade QA");

  await serveVersus(page, {
    getRoom: () =>
      roomFix({
        phase: "done",
        players: [
          player({ you: true, name: "You", ready: true, submitted: true }),
          player({ name: "Rival", ready: true, submitted: true }),
        ],
        patterns: [BEAT_A, BEAT_B],
        result: { winner: 0, breakdown: [breakdown(87), breakdown(64, 0.72)] },
      }),
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.locator(".versus-result")).toBeVisible();
  // Park the mouse so .cell:hover doesn't tint screenshots.
  await page.mouse.move(5, 5);

  const root = page.locator(".versus-result");
  // Drumroll churn (~9s) — sample frames. It never reveals the winner and
  // auto-advances (no Next button) through the score bars to the crown.
  for (let i = 0; i < 10; i++) {
    await page.screenshot({
      path: shot(`result-grade-${String(i).padStart(2, "0")}.png`),
      fullPage: true,
    });
    if (i < 9) await page.waitForTimeout(500);
  }
  await expect(root).toHaveAttribute("data-reveal", "drumroll");
  await expect(page.getByRole("button", { name: /^next/i })).toHaveCount(0);
  await expect(root).toHaveAttribute("data-reveal", "crowned", {
    timeout: 15_000,
  });
  await expect(page.getByText(/you win/i)).toBeVisible();
  await page.screenshot({ path: shot("result-grade-final.png"), fullPage: true });
});

/** Desktop-only: vote-judged result opens on drumroll tallies, then Next → crown. */
test("result: vote climax frames", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only climax QA");

  await serveVersus(page, {
    getRoom: () =>
      roomFix({
        phase: "done",
        judge: "vote",
        players: [
          player({ you: true, name: "You", ready: true, submitted: true }),
          player({ name: "Rival", ready: true, submitted: true }),
        ],
        patterns: [BEAT_A, BEAT_B],
        result: { winner: 1, votes: { a: 4, b: 9 } },
      }),
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.locator(".versus-result")).toBeVisible();
  await page.mouse.move(5, 5);

  const root = page.locator(".versus-result");
  await expect(root).toHaveAttribute("data-reveal", "drumroll");
  for (let i = 0; i < 8; i++) {
    await page.screenshot({
      path: shot(`result-vote-${String(i).padStart(2, "0")}.png`),
      fullPage: true,
    });
    if (i < 7) await page.waitForTimeout(500);
  }
  // No Next button — the churn auto-advances straight to the crown.
  await expect(page.getByRole("button", { name: /^next/i })).toHaveCount(0);
  await expect(root).toHaveAttribute("data-reveal", "crowned", {
    timeout: 15_000,
  });
  await expect(page.getByText(/rival wins|the crowd has spoken/i).first()).toBeVisible();
  await page.screenshot({ path: shot("result-vote-final.png"), fullPage: true });
});

/**
 * Friend-draft mounts the same VersusResult climax as standard — only
 * matchMode / draft.picks differ on the wire. Reduced motion snaps to crowned.
 */
test("result: draft friend shares VersusResult climax", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });

  const draftPicks: [string[], string[]] = [
    ["bass", "hat", "clap", "openHat", "sub", "tom"],
    ["bass", "snare", "hat", "rim", "clave", "conga"],
  ];
  const draftBeatA = encodeBeat(draftPicks[0], STEPS, {
    bass: [0, 8, 16, 24],
    hat: [0, 4, 8, 12, 16, 20, 24, 28],
    clap: [4, 12, 20, 28],
    openHat: [2, 6, 10, 14],
    sub: [0, 16],
    tom: [12, 28],
  });
  const draftBeatB = encodeBeat(draftPicks[1], STEPS, {
    bass: [0, 8, 16, 24],
    snare: [4, 12, 20, 28],
    hat: [0, 2, 4, 6, 8, 10, 12, 14],
    rim: [6, 14, 22, 30],
    clave: [0, 6, 12, 18],
    conga: [4, 20],
  });

  await serveVersus(page, {
    getRoom: () =>
      roomFix({
        phase: "done",
        matchMode: "draft",
        kit: undefined,
        draft: {
          picks: draftPicks,
          pool: [],
          pickIndex: 12,
          deadline: 0,
        },
        players: [
          player({ you: true, name: "You", ready: true, submitted: true }),
          player({ name: "Rival", ready: true, submitted: true }),
        ],
        patterns: [draftBeatA, draftBeatB],
        result: { winner: 0, breakdown: [breakdown(91), breakdown(70, 0.78)] },
        isQueueMatch: false,
      }),
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.locator(".versus-result")).toHaveAttribute(
    "data-reveal",
    "crowned",
  );
  await expect(page.getByText(/you win/i)).toBeVisible();
  await expect(page.getByText("91")).toBeVisible();
  await expect(page.getByRole("button", { name: /new battle/i })).toBeVisible();
  await page.screenshot({ path: shot("10-result-draft.png"), fullPage: true });
});

/** Random-queue done rooms use the same VersusResult climax chrome. */
test("result: queue match shares VersusResult climax", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await serveVersus(page, {
    getRoom: () =>
      roomFix({
        phase: "done",
        matchMode: "standard",
        isQueueMatch: true,
        players: [
          player({ you: true, name: "You", ready: true, submitted: true }),
          player({ name: "Rival", ready: true, submitted: true }),
        ],
        patterns: [BEAT_A, BEAT_B],
        result: { winner: 1, breakdown: [breakdown(62, 0.7), breakdown(88)] },
      }),
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.locator(".versus-result")).toHaveAttribute(
    "data-reveal",
    "crowned",
  );
  await expect(page.getByText(/rival wins/i)).toBeVisible();
  await expect(page.getByText("88")).toBeVisible();
  await page.screenshot({ path: shot("11-result-queue.png"), fullPage: true });
});

test("voting: player-side share, tallies and close button", async ({ page }) => {
  await serveVersus(page, {
    getRoom: () =>
      roomFix({
        phase: "voting",
        judge: "vote",
        votingDeadline: Date.now() + 3_600_000,
        players: [
          player({ you: true, name: "You", ready: true, submitted: true }),
          player({ name: "Rival", ready: true, submitted: true, closedVoting: true }),
        ],
        patterns: [BEAT_A, BEAT_B],
      }),
    getVote: () => ({
      bpms: { a: 124, b: 110 },
      steps: STEPS,
      seed: 12345,
      beats: { a: BEAT_A, b: BEAT_B },
      kits: { a: KIT, b: KIT },
      tallies: { a: 4, b: 9 },
      open: true,
      youVoted: false,
    }),
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.getByText(/the crowd decides/i)).toBeVisible();
  await expect(page.getByText(/13/)).toBeVisible(); // 4 + 9 tallies
  await expect(page.getByText(/rival has already closed/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /close voting/i })).toBeEnabled();
  await page.screenshot({ path: shot("10-voting-player.png"), fullPage: true });
});

test("vote page: open ballot, cast vote, closed with winner", async ({ page }) => {
  let voted = false;
  let closed = false;
  await serveVersus(page, {
    getVote: () => ({
      bpms: { a: 124, b: 110 },
      steps: STEPS,
      seed: 12345,
      beats: { a: BEAT_A, b: BEAT_B },
      kits: { a: KIT, b: KIT },
      tallies: closed ? { a: 5, b: 9 } : voted ? { a: 5, b: 8 } : { a: 4, b: 8 },
      open: !closed,
      youVoted: voted,
      names: closed ? { a: "You", b: "Rival" } : undefined,
      outcome: closed ? "b" : undefined,
    }),
  });
  await page.goto(`/#/vote?room=${ROOM_ID}`);
  await expect(page.getByText(/which beat is better/i)).toBeVisible();
  await expect(page.getByText(/beat a/i).first()).toBeVisible();
  await expect(page.getByText(/beat b/i).first()).toBeVisible();
  await page.screenshot({ path: shot("11-vote-open.png"), fullPage: true });

  voted = true;
  await page.getByRole("button", { name: /vote b/i }).click();
  await expect(page.getByText(/vote cast/i).first()).toBeVisible({ timeout: 5_000 });
  await expect(page.getByText(/thanks for voting/i)).toBeVisible();
  await page.screenshot({ path: shot("12-vote-cast.png"), fullPage: true });

  closed = true;
  await expect(page.getByText(/voting closed/i)).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText("Rival 🏆")).toBeVisible();
  await page.screenshot({ path: shot("13-vote-closed.png"), fullPage: true });
});

test("spectator: full room shows watch state", async ({ page }) => {
  await serveVersus(page, {
    getRoom: () =>
      roomFix({
        phase: "build",
        buildDeadline: Date.now() + 60_000,
        you: null,
        players: [
          player({ name: "Ada", ready: true }),
          player({ name: "Linus", ready: true }),
        ],
      }),
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.getByText(/match in progress/i)).toBeVisible();
  await page.screenshot({ path: shot("14-spectator.png"), fullPage: true });
});

test("abandoned room state", async ({ page }) => {
  await serveVersus(page, {
    getRoom: () => roomFix({ phase: "abandoned", players: [] }),
  });
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.getByText(/battle abandoned/i)).toBeVisible();
  await page.screenshot({ path: shot("15-abandoned.png"), fullPage: true });
});

test("backend unreachable shows the reconnect banner", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto(`/#/versus?room=${ROOM_ID}`);
  await expect(page.getByText(/reconnecting to the battle server/i)).toBeVisible({
    timeout: 15_000,
  });
  await page.screenshot({ path: shot("16-unreachable.png"), fullPage: true });
});
