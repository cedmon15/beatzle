import { test, expect, type Page } from "@playwright/test";

// Visual QA for Telephone, the Beat Party chain mode. The backend is mocked with
// page.route so these stay hermetic: fixtures walk every screen — setup, lobby,
// your turn (with decoys in the kit), the waiting-room free-play pad, the reveal
// walkthrough, and the finished chain. Screenshots land in e2e/screenshots/
// prefixed by project name (desktop / tablet / phone).

const shot = (name: string) =>
  `e2e/screenshots/${test.info().project.name}-telephone-${name}`;

// Canonical catalog order — lanes must be encoded in this order for the codec.
const CATALOG = [
  "bass", "snare", "hat", "clap", "tom", "openHat", "rim", "shaker",
  "crash", "pluck", "chord", "lead", "ride", "clave", "sub", "conga",
];

/** Telephone is one bar, not the tournament's two. */
const STEPS = 16;
const ROOM_ID = "TELE42";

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

/** What the beat really uses. */
const REAL_KIT = ["bass", "hat", "clap"];
/**
 * What the player is shown: the real lanes plus decoys picked to be easy to
 * mishear for them — tom (Thump) for bass (Boom), shaker (Shake) for hat
 * (Tick), rim (Knock) for clap. See src/game/confusable.ts.
 */
const SHOWN_KIT = ["bass", "hat", "clap", "tom", "rim", "shaker"];

const SOURCE = encodeBeat(SHOWN_KIT, STEPS, {
  bass: [0, 4, 8, 12],
  hat: [0, 2, 4, 6, 8, 10, 12, 14],
  clap: [4, 12],
});
const COPY_A = encodeBeat(SHOWN_KIT, STEPS, {
  bass: [0, 4, 8, 12],
  hat: [0, 2, 4, 6, 8, 10, 12],
  clap: [4, 12],
});
// Drifted: the kick has moved onto the Thump decoy and a hat has gone missing.
const COPY_B = encodeBeat(SHOWN_KIT, STEPS, {
  tom: [0, 4, 8],
  hat: [0, 2, 6, 8, 10, 14],
  clap: [4, 13],
});

interface TPlayer {
  name: string;
  you: boolean;
  isHost: boolean;
  connected: boolean;
  submitted: boolean;
  bpm: number;
}

const tplayer = (over: Partial<TPlayer> = {}): TPlayer => ({
  name: "Player",
  you: false,
  isHost: false,
  connected: true,
  submitted: false,
  bpm: 90,
  ...over,
});

const link = (over: Record<string, unknown> = {}) => ({
  seat: 0,
  kit: SHOWN_KIT,
  listens: 0,
  submitted: false,
  ...over,
});

function teleFix(over: Record<string, unknown> = {}) {
  return {
    id: ROOM_ID,
    v: 1,
    phase: "lobby",
    gameMode: "telephone",
    kitMode: "shared",
    kitSize: REAL_KIT.length,
    picksPerPlayer: REAL_KIT.length,
    bpm: 90,
    steps: STEPS,
    buildSeconds: 90,
    seed: 4242,
    players: [
      tplayer({ you: true, isHost: true, name: "You" }),
      tplayer({ name: "Bea" }),
      tplayer({ name: "Cy" }),
    ],
    you: 0,
    ...over,
  };
}

async function serveTelephone(
  page: Page,
  state: { getRoom?: () => Record<string, unknown>; onAction?: (a: string) => void }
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

test("telephone setup: game picker swaps the form", async ({ page }) => {
  await serveTelephone(page, {});
  await page.goto("/#/party");
  // Tournament is the default and keeps the kit controls.
  await expect(page.getByText(/everyone builds a beat at the same time/i)).toBeVisible();
  await expect(page.getByText(/^kit size$/i)).toBeVisible();

  await page.getByRole("button", { name: /^telephone$/i }).click();
  await expect(page.getByText(/one beat, passed down the line/i)).toBeVisible();
  // Telephone derives kits per turn, so those controls go away.
  await expect(page.getByText(/^kit size$/i)).toHaveCount(0);
  await expect(page.getByText(/^kits$/i)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^90s$/ })).toBeVisible();
  await page.screenshot({ path: shot("00-setup.png"), fullPage: true });
});

test("telephone lobby: chain summary", async ({ page }) => {
  await serveTelephone(page, { getRoom: () => teleFix() });
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.getByText(/telephone/i).first()).toBeVisible();
  await expect(page.getByText(/3 plays each/i)).toBeVisible();
  await expect(page.getByText(/only ever hear the person before you/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /start party/i })).toBeEnabled();
  await page.screenshot({ path: shot("01-lobby.png"), fullPage: true });
});

test("telephone turn: decoy kit, listen budget, add rows", async ({ page }) => {
  const actions: string[] = [];
  await serveTelephone(page, {
    onAction: (a) => actions.push(a),
    getRoom: () =>
      teleFix({
        phase: "build",
        buildDeadline: Date.now() + 80_000,
        telephone: {
          order: [0, 1, 2],
          turnIndex: 0,
          links: [link({ seat: 0 })],
          revealIndex: -1,
          hearing: { pattern: SOURCE, kit: SHOWN_KIT },
        },
      }),
  });
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.getByText(/your turn/i)).toBeVisible();
  await expect(page.getByText(/turn 1 of 3/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /play the beat \(3 left\)/i })).toBeVisible();
  // The grid opens empty — rows arrive only as the player commits to a sound.
  await expect(page.getByText(/tap a sound in the kit below/i)).toBeVisible();
  // Every decoy is offered alongside the real lanes.
  for (const id of SHOWN_KIT) {
    await expect(page.locator(`.palette [data-sound="${id}"]`)).toBeVisible();
  }

  await page.locator('.palette [data-sound="bass"]').click();
  await page.locator('.palette [data-sound="hat"]').click();
  await expect(page.locator('.grid button[data-sound="bass"]').first()).toBeVisible();
  // Only the two lanes the player committed to. Regression guard: the grid is
  // saved padded to the whole kit for the codec, and a re-init that restored
  // "lane present" rather than "lane has hits" put every decoy row back —
  // handing over the answer the player was busy narrowing down.
  await expect(page.locator(".grid .grid__row")).toHaveCount(2);
  await expect(page.getByText(/your version \(2\)/i)).toBeVisible();
  await page.locator('.grid button[data-sound="bass"][data-step="0"]').click();
  await page.locator('.grid button[data-sound="bass"][data-step="8"]').click();
  await expect(page.getByRole("button", { name: /lock it in/i })).toBeEnabled();

  await page.getByRole("button", { name: /play the beat/i }).click();
  await expect.poll(() => actions).toContain("listen");

  await page.mouse.move(5, 5);
  await page.screenshot({ path: shot("02-turn.png"), fullPage: true });
});

test("telephone turn: no plays left disables the button", async ({ page }) => {
  await serveTelephone(page, {
    getRoom: () =>
      teleFix({
        phase: "build",
        buildDeadline: Date.now() + 30_000,
        telephone: {
          order: [0, 1, 2],
          turnIndex: 0,
          links: [link({ seat: 0, listens: 3 })],
          revealIndex: -1,
          hearing: { pattern: SOURCE, kit: SHOWN_KIT },
        },
      }),
  });
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.getByRole("button", { name: /no plays left/i })).toBeDisabled();
});

test("telephone waiting: free-play pad while someone else builds", async ({ page }) => {
  await serveTelephone(page, {
    getRoom: () =>
      teleFix({
        phase: "build",
        buildDeadline: Date.now() + 60_000,
        telephone: {
          order: [1, 0, 2],
          turnIndex: 0,
          links: [link({ seat: 1 })],
          revealIndex: -1,
        },
      }),
  });
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.getByText(/waiting your turn/i)).toBeVisible();
  await expect(page.getByText(/bea is on turn 1 of 3/i)).toBeVisible();
  await expect(page.getByText(/free play/i)).toBeVisible();
  // The doodle pad offers the whole catalog, not the turn kit.
  await expect(page.locator('.palette [data-sound="gong"]')).toBeVisible();
  await page.locator('.palette [data-sound="bass"]').click();
  await expect(page.locator('.grid button[data-sound="bass"]').first()).toBeVisible();
  await page.mouse.move(5, 5);
  await page.screenshot({ path: shot("03-waiting.png"), fullPage: true });
});

test("telephone reveal: host walks the chain", async ({ page }) => {
  const actions: string[] = [];
  const revealed = (revealIndex: number) =>
    teleFix({
      phase: "reveal",
      telephone: {
        order: [0, 1, 2],
        turnIndex: 2,
        revealIndex,
        revealDeadline: Date.now() + 45_000,
        origin: { pattern: SOURCE, kit: SHOWN_KIT },
        links: [
          link({ seat: 0, submitted: true, pattern: COPY_A, accuracy: 88, listens: 3 }),
          link({ seat: 1, submitted: true, pattern: COPY_B, accuracy: 51, listens: 3 }),
          link({ seat: 2, submitted: true, pattern: COPY_B, accuracy: 74, listens: 3 }),
        ],
      },
    });

  let index = -1;
  await serveTelephone(page, {
    onAction: (a) => {
      actions.push(a);
      if (a === "revealNext") index += 1;
    },
    getRoom: () => revealed(index),
  });
  await page.goto(`/#/party?room=${ROOM_ID}`);

  await expect(page.getByText(/the original/i).first()).toBeVisible();
  await expect(page.getByText(/nobody after the first player ever heard it/i)).toBeVisible();
  await page.screenshot({ path: shot("04-reveal-origin.png"), fullPage: true });

  await page.getByRole("button", { name: /next/i }).click();
  await expect(page.getByText(/heard the original beat/i)).toBeVisible();
  await expect(page.getByText(/88% match/i)).toBeVisible();
  await page.screenshot({ path: shot("05-reveal-link.png"), fullPage: true });
});

test("telephone result: the whole chain, best ear", async ({ page }) => {
  await serveTelephone(page, {
    getRoom: () =>
      teleFix({
        phase: "done",
        telephone: {
          order: [0, 1, 2],
          turnIndex: 2,
          revealIndex: 2,
          origin: { pattern: SOURCE, kit: SHOWN_KIT },
          links: [
            link({ seat: 0, submitted: true, pattern: COPY_A, accuracy: 88, listens: 3 }),
            link({ seat: 1, submitted: true, pattern: COPY_B, accuracy: 51, listens: 3 }),
            link({ seat: 2, submitted: true, pattern: COPY_B, accuracy: 74, listens: 3 }),
          ],
        },
      }),
  });
  await page.goto(`/#/party?room=${ROOM_ID}`);
  await expect(page.getByText(/down the line/i)).toBeVisible();
  await expect(page.getByText(/kept it closest/i)).toBeVisible();
  await expect(page.getByText(/the original/i).first()).toBeVisible();
  await expect(page.getByText(/best ear/i)).toBeVisible();
  await expect(page.getByText(/4 beats/i)).toBeVisible();
  await page.screenshot({ path: shot("06-result.png"), fullPage: true });
});
