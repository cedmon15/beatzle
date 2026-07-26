import { test, expect, type Page } from "@playwright/test";

// Visual QA for Beat Party (3–9 player tournament mode). The backend is mocked
// with page.route so these stay hermetic: fixtures walk every screen state —
// home config, lobby roster, snake draft, build, waiting, group-stage voting,
// and the champion reveal. Screenshots land in e2e/screenshots/ prefixed by
// project name (desktop / tablet / phone).

const shot = (name: string) =>
  `e2e/screenshots/${test.info().project.name}-party-${name}`;

const CATALOG = [
  "bass", "snare", "hat", "clap", "tom", "openHat", "rim", "shaker",
  "crash", "pluck", "chord", "lead", "ride", "clave", "sub", "conga",
];

function encodeBeat(kit: string[], steps: number, hits: Record<string, number[]>): string {
  const ordered = CATALOG.filter((id) => kit.includes(id));
  const lanes = ordered.map((id) => {
    let bits = "";
    for (let i = 0; i < steps; i++) bits += hits[id]?.includes(i) ? "1" : "0";
    return `${id}:${bits}`;
  });
  return Buffer.from(`v1|${lanes.join(",")}`, "binary").toString("base64");
}

const KIT = ["bass", "hat", "clap", "openHat", "sub"];
const ROOM_ID = "PARTY7";
const STEPS = 32;

const BEAT_A = encodeBeat(KIT, STEPS, {
  bass: [0, 8, 16, 24],
  hat: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30],
  clap: [4, 12, 20, 28],
  openHat: [2, 6, 10, 14],
  sub: [0, 16],
});
const BEAT_B = encodeBeat(KIT, STEPS, {
  bass: [0, 4, 8, 12, 16, 20, 24, 28],
  hat: [0, 4, 8, 12, 16, 20, 24, 28],
  clap: [4, 12, 20, 28],
});

interface PPlayer {
  name: string;
  you: boolean;
  isHost: boolean;
  connected: boolean;
  submitted: boolean;
  bpm: number;
  kit?: string[];
  quality?: Record<string, unknown>;
}

const pplayer = (over: Partial<PPlayer> = {}): PPlayer => ({
  name: "Player",
  you: false,
  isHost: false,
  connected: true,
  submitted: false,
  bpm: 110,
  ...over,
});

const breakdown = (total: number): Record<string, unknown> => ({
  total,
  components: { foundation: 20, vibe: 12, timekeeping: 12, groove: 11, density: 11, coverage: 12 },
  max: { foundation: 25, vibe: 15, timekeeping: 15, groove: 15, density: 15, coverage: 15 },
});

function partyFix(over: Record<string, unknown> = {}) {
  return {
    id: ROOM_ID,
    v: 1,
    phase: "lobby",
    kitMode: "shared",
    kitSize: 5,
    picksPerPlayer: 5,
    bpm: 110,
    steps: STEPS,
    buildSeconds: 180,
    seed: 12345,
    kit: KIT,
    players: [
      pplayer({ you: true, isHost: true, name: "You" }),
      pplayer({ name: "Bea" }),
      pplayer({ name: "Cy" }),
      pplayer({ name: "Dot" }),
    ],
    you: 0,
    ...over,
  };
}

async function serveParty(
  page: Page,
  state: { getRoom?: () => Record<string, unknown>; onAction?: (action: string) => void }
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

    if (url.pathname.endsWith("/api/party") && method === "GET") {
      if (!state.getRoom) return reply({ ok: false, error: "no room" }, 404);
      return reply({ room: state.getRoom() });
    }
    if (url.pathname.endsWith("/api/party-action")) {
      const body = route.request().postDataJSON() as { action?: string };
      state.onAction?.(body.action ?? "");
      return reply({ room: state.getRoom?.() ?? {} });
    }
    return reply({});
  });
}

test("party home: kit-mode config", async ({ page }) => {
  await serveParty(page, {});
  await page.goto("/#/party");
  await expect(page.getByText(/beat party/i).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /create party/i })).toBeVisible();
  // Draft mode hides the kit-size slider.
  await page.getByRole("button", { name: /^draft$/i }).click();
  await expect(page.getByText(/snake-draft the sounds/i)).toBeVisible();
  await page.getByRole("button", { name: /same kit/i }).click();
  await page.screenshot({ path: shot("00-home.png"), fullPage: true });
});

test("party lobby: roster and host start", async ({ page }) => {
  await serveParty(page, { getRoom: () => partyFix() });
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.getByRole("button", { name: /copy invite link/i })).toBeVisible();
  await expect(page.getByText("Bea", { exact: true })).toBeVisible();
  await expect(page.getByText("Dot", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /start party/i })).toBeEnabled();
  await page.screenshot({ path: shot("01-lobby.png"), fullPage: true });
});

test("party draft: snake board, my pick", async ({ page }) => {
  await serveParty(page, {
    getRoom: () =>
      partyFix({
        phase: "draft",
        kitMode: "draft",
        kit: undefined,
        draft: {
          order: [0, 1, 2, 3, 3, 2, 1, 0],
          picks: [[], [], [], []],
          pool: CATALOG.slice(0, 12),
          board: CATALOG.slice(0, 12),
          copies: 1,
          pickIndex: 0,
          deadline: Date.now() + 18_000,
        },
      }),
  });
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.getByText(/draft your kit/i)).toBeVisible();
  await expect(page.getByText(/your pick!/i)).toBeVisible();
  await page.locator('.versus-draft-pool [data-sound="bass"]').click();
  await expect(page.getByRole("button", { name: /draft boom/i })).toBeEnabled();
  await page.screenshot({ path: shot("02-draft.png"), fullPage: true });
});

test("party build: grid + roster count", async ({ page }) => {
  await serveParty(page, {
    getRoom: () =>
      partyFix({
        phase: "build",
        buildDeadline: Date.now() + 95_000,
        players: [
          pplayer({ you: true, isHost: true, name: "You", kit: KIT }),
          pplayer({ name: "Bea", submitted: true, kit: KIT }),
          pplayer({ name: "Cy", kit: KIT }),
          pplayer({ name: "Dot", submitted: true, kit: KIT }),
        ],
      }),
  });
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.getByText(/build your beat/i)).toBeVisible();
  await expect(page.getByText(/2 \/ 4 beats locked in/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /skip to voting/i })).toBeVisible();
  const cells = page.getByRole("button", { name: /step/i });
  await cells.nth(0).click();
  await cells.nth(8).click();
  await page.screenshot({ path: shot("03-build.png"), fullPage: true });
});

test("party voting: one heat of four beats", async ({ page }) => {
  await serveParty(page, {
    getRoom: () =>
      partyFix({
        phase: "voting",
        players: [
          pplayer({ you: true, isHost: true, name: "You", kit: KIT }),
          pplayer({ name: "Bea", kit: KIT }),
          pplayer({ name: "Cy", kit: KIT }),
          pplayer({ name: "Dot", kit: KIT }),
        ],
        patterns: [BEAT_A, BEAT_B, BEAT_A, BEAT_B],
        tournament: {
          heats: [
            {
              seats: [2, 0, 3, 1],
              stage: "group",
              tallies: [0, 0, 0, 0],
            },
          ],
          heatIndex: 0,
          deadline: Date.now() + 40_000,
        },
      }),
  });
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.getByText(/the crowd decides/i)).toBeVisible();
  await expect(page.getByText(/heat 1 of 1/i)).toBeVisible();
  // Four anonymous beats, each a full-width row carrying a real build grid.
  await expect(page.locator(".party-heat__beat")).toHaveCount(4);
  await expect(page.getByText("Beat A", { exact: true })).toBeVisible();
  await expect(page.locator(".party-heat .grid-wrap")).toHaveCount(4);
  // Real build grid, not the compact review card: it has per-lane row labels.
  await expect(page.locator(".party-heat .grid__label").first()).toBeVisible();
  // You are seat 0 = the second column, which is locked out; the first isn't.
  const mine = page.locator(".party-heat__beat").nth(1);
  await expect(mine.getByText(/yours/i)).toBeVisible();
  await expect(mine.getByRole("button", { name: /your beat/i })).toBeDisabled();
  const other = page.locator(".party-heat__beat").first();
  await expect(other.getByRole("button", { name: /^vote/i })).toBeEnabled();
  // Tallies stay hidden until you commit.
  await expect(page.locator(".party-heat__tally")).toHaveCount(0);
  await page.screenshot({ path: shot("04-voting.png"), fullPage: true });
});

test("party result: champion crowned", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await serveParty(page, {
    getRoom: () =>
      partyFix({
        phase: "done",
        players: [
          pplayer({ you: true, isHost: true, name: "You", kit: KIT, quality: breakdown(84) }),
          pplayer({ name: "Bea", kit: KIT, quality: breakdown(71) }),
          pplayer({ name: "Cy", kit: KIT, quality: breakdown(66) }),
          pplayer({ name: "Dot", kit: KIT, quality: breakdown(59) }),
        ],
        patterns: [BEAT_A, BEAT_B, BEAT_A, BEAT_B],
        tournament: {
          heats: [
            { seats: [0, 1], stage: "group", tallies: [2, 1], winner: 0, resolvedBy: "vote" },
            { seats: [2, 3], stage: "group", tallies: [2, 1], winner: 2, resolvedBy: "vote" },
            { seats: [0, 2], stage: "final", tallies: [3, 1], winner: 0, resolvedBy: "vote" },
          ],
          heatIndex: 2,
          standings: [0, 2, 1, 3],
          championSeat: 0,
        },
      }),
  });
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.locator(".party-result")).toHaveAttribute("data-reveal", "crowned");
  await expect(page.getByText(/you win/i)).toBeVisible();
  // Champion rides the shared result panel: score hero, grid, breakdown bars.
  const champ = page.locator(".party-champion");
  await expect(champ.locator(".versus-result__score")).toBeVisible();
  await expect(champ.locator(".versus-result__grid")).toBeVisible();
  await expect(champ.locator(".versus-breakdown__row").first()).toBeVisible();
  await expect(page.getByText(/final standings/i)).toBeVisible();
  // A standings row expands its beat in place.
  const row = page.locator(".party-standings__row").nth(1);
  await row.getByRole("button", { name: /play/i }).click();
  await expect(row.locator(".party-standings__beat .versus-result__grid")).toBeVisible();
  await expect(page.getByRole("button", { name: /new party/i })).toBeVisible();
  await page.screenshot({ path: shot("05-result.png"), fullPage: true });
});

/** Desktop-only mid-reveal frames for the drumroll → grade → crown climax. */
test("party result: climax frames", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop-only climax QA");

  await serveParty(page, {
    getRoom: () =>
      partyFix({
        phase: "done",
        players: [
          pplayer({ you: true, isHost: true, name: "You", kit: KIT, quality: breakdown(84) }),
          pplayer({ name: "Bea", kit: KIT, quality: breakdown(71) }),
          pplayer({ name: "Cy", kit: KIT, quality: breakdown(66) }),
          pplayer({ name: "Dot", kit: KIT, quality: breakdown(59) }),
        ],
        patterns: [BEAT_A, BEAT_B, BEAT_A, BEAT_B],
        tournament: {
          heats: [
            { seats: [0, 1], stage: "group", tallies: [2, 1], winner: 0, resolvedBy: "vote" },
            { seats: [2, 3], stage: "group", tallies: [2, 1], winner: 2, resolvedBy: "vote" },
            { seats: [0, 2], stage: "final", tallies: [3, 1], winner: 0, resolvedBy: "vote" },
          ],
          heatIndex: 2,
          standings: [0, 2, 1, 3],
          championSeat: 0,
        },
      }),
  });
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.locator(".party-result")).toBeVisible();
  await page.mouse.move(5, 5);

  const root = page.locator(".party-result");
  await expect(root).toHaveAttribute("data-reveal", "drumroll");
  // Sample the churn. PartyResult passes ScoreDrumroll an `onLock` but no
  // `onContinue`, so there is no Next CTA — the drumroll hands off to the score
  // reveal on its own at the lock (DRUMROLL_MS - LOCK_MS ≈ 9.1s in).
  for (let i = 0; i < 10; i++) {
    await page.screenshot({
      path: shot(`result-climax-${String(i).padStart(2, "0")}.png`),
      fullPage: true,
    });
    if (i < 9) await page.waitForTimeout(500);
  }
  await expect(root).not.toHaveAttribute("data-reveal", "drumroll", {
    timeout: 15_000,
  });
  await page.screenshot({ path: shot("result-climax-locked.png"), fullPage: true });
  // Grade climax after the hand-off.
  for (let i = 0; i < 6; i++) {
    await page.screenshot({
      path: shot(`result-climax-grade-${String(i).padStart(2, "0")}.png`),
      fullPage: true,
    });
    if (i < 5) await page.waitForTimeout(320);
  }
  await expect(root).toHaveAttribute("data-reveal", "crowned", {
    timeout: 12_000,
  });
  await expect(page.getByText(/you win/i)).toBeVisible();
  await page.screenshot({ path: shot("result-climax-final.png"), fullPage: true });
});

test("party unreachable banner", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.getByText(/reconnecting to the party server/i)).toBeVisible({
    timeout: 15_000,
  });
  await page.screenshot({ path: shot("06-unreachable.png"), fullPage: true });
});
