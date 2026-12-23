import type { Knex } from "knex";
import type { Locator, WebSocketRoute } from "@playwright/test";
import { COMPUTER, SIZES, amazingDevice, standing } from "./amazing";
import { expectAxeContrast } from "./axe";
import { answered, connectTestDb, directChat, expect, HOME, homeApi, homeWithBen, openShell, seedChat, shell, test, type Browser, type Page } from "./harness";

// A chat's computer switched on and off, walked in a real browser (plan item 24; items 11 to 14 and 25), on the Test
// Preview's stand-in computers.
// - Amazing!: Mercbot's monitor beside him in his own chat is the computer's switch. Off, it says "Off" and its peek
//   offers Turn on; turned on, the little screen shows the start's step; on, the live picture; Make big grows that same
//   picture onto the stage (the same connection: no second screen ticket, no second socket, the same drawing element),
//   whose Make small puts it back; Turn off turns it off, said with Turn on to undo it, and it stays off.
// - A bot's den shows its desk computer the same way: Turn on, the picture, Make big, Make small.
// - Classic: the chat's Computer tab says Off, Starting… (with its step) or On, with Turn on and Turn off; its live view
//   shows the same picture, with Make small and Turn off.
// - The plan's four sizes, the keyboard alone, reduced motion (the start's dot still), and axe in light and dark.
//
// What the stand-in computers can't do is the test's: they start at once (standInDesktops.js), so a start is held at its
// third step as another server would hold it (its rows and their notice, as computer-start.spec.ts holds one) while the
// person's Turn on goes to the server, then finished and the computer woken; and they have no screen, so the page's
// screen socket (/api/computer-vnc, after the real ticket) is answered by a VNC server of the test's own in the page's
// network (fakeScreen: the RFB 3.8 handshake and one frame of a plain colour), which the page's real noVNC draws.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/computer-power.spec.ts

test.use({ apiGuard: true });

/** The picture the test's VNC server draws: orange, whole. */
const ORANGE = [255, 122, 0] as const;
const SCREEN = { width: 160, height: 100 };
/** How long a peek shown lets the next tap on its thing act at once (tappables.js PEEK_RECENT_MS), and a moment more. */
const PEEK_FORGOTTEN_MS = 11_000;

/** The screen sockets the page opened and closed, and the screen tickets it asked for, by chat. */
type Screens = { opened: string[]; closed: string[]; tickets: string[] };

/**
 * A VNC server for the page's screen socket, in the page's network (page.routeWebSocket): RFB 3.8, no security, a
 * SCREEN-sized desktop, and one whole frame of ORANGE in the pixel format the client asks for, for each full update it
 * asks for. Notes the socket opened and closed, by its ticket.
 */
function fakeScreen(ws: WebSocketRoute, screens: Screens) {
  const ticket = new URL(ws.url()).searchParams.get("ticket") || "";
  screens.opened.push(ticket);
  ws.onClose(() => { screens.closed.push(ticket); });
  let step: "version" | "security" | "init" | "talk" = "version";
  let held = Buffer.alloc(0);
  let format = { bytes: 4, bigEndian: false, red: 16, green: 8, blue: 0 };
  const serverInit = () => {
    const init = Buffer.alloc(24 + 3);
    init.writeUInt16BE(SCREEN.width, 0);
    init.writeUInt16BE(SCREEN.height, 2);
    // 32 bits a pixel, depth 24, little-endian, true colour, 255 a channel, red at 16, green at 8, blue at 0.
    Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0]).copy(init, 4);
    init.writeUInt32BE(3, 20);
    init.write("e2e", 24);
    return init;
  };
  const frame = () => {
    const head = Buffer.alloc(16);
    head.writeUInt16BE(1, 2);
    head.writeUInt16BE(SCREEN.width, 8);
    head.writeUInt16BE(SCREEN.height, 10);
    const pixels = Buffer.alloc(SCREEN.width * SCREEN.height * format.bytes);
    const value = ((ORANGE[0] << format.red) | (ORANGE[1] << format.green) | (ORANGE[2] << format.blue)) >>> 0;
    for (let at = 0; at < SCREEN.width * SCREEN.height; at += 1) {
      if (format.bigEndian) pixels.writeUInt32BE(value, at * 4);
      else pixels.writeUInt32LE(value, at * 4);
    }
    ws.send(Buffer.concat([head, pixels]));
  };
  // The length of the client message at the head of `held`, or 0 until it's all there.
  const messageLength = () => {
    const type = held[0];
    const fixed: Record<number, number> = { 0: 20, 3: 10, 4: 8, 5: 6 };
    if (fixed[type]) return held.length >= fixed[type] ? fixed[type] : 0;
    if (type === 2) return held.length >= 4 && held.length >= 4 + 4 * held.readUInt16BE(2) ? 4 + 4 * held.readUInt16BE(2) : 0;
    if (type === 6) return held.length >= 8 && held.length >= 8 + held.readUInt32BE(4) ? 8 + held.readUInt32BE(4) : 0;
    return held.length;
  };
  ws.onMessage((message) => {
    held = Buffer.concat([held, typeof message === "string" ? Buffer.from(message, "latin1") : message]);
    for (;;) {
      if (step === "version") {
        if (held.length < 12) return;
        held = held.subarray(12);
        step = "security";
        ws.send(Buffer.from([1, 1]));
      } else if (step === "security") {
        if (held.length < 1) return;
        held = held.subarray(1);
        step = "init";
        ws.send(Buffer.from([0, 0, 0, 0]));
      } else if (step === "init") {
        if (held.length < 1) return;
        held = held.subarray(1);
        step = "talk";
        ws.send(serverInit());
      } else {
        if (held.length < 1) return;
        const length = messageLength();
        if (!length) return;
        const message = held.subarray(0, length);
        held = held.subarray(length);
        if (message[0] === 0) format = { bytes: message[4] / 8, bigEndian: message[6] === 1, red: message[14], green: message[15], blue: message[16] };
        if (message[0] === 3 && message[1] === 0) frame();
      }
    }
  });
  ws.send(Buffer.from("RFB 003.008\n"));
}

/** Answers the page's screen sockets with fakeScreen, and notes them and the screen tickets it asks for. */
async function watchScreens(page: Page) {
  const screens: Screens = { opened: [], closed: [], tickets: [] };
  await page.routeWebSocket(/\/api\/computer-vnc(\?|$)/u, (ws) => fakeScreen(ws, screens));
  page.on("request", (request) => {
    const ticket = /\/chats\/(\d+)\/computer\/ticket$/u.exec(new URL(request.url()).pathname);
    if (request.method() === "POST" && ticket) screens.tickets.push(ticket[1]);
  });
  return screens;
}

/** Whether the live picture in `scope` is drawn: its canvas shows the test's orange at its middle. */
const drawn = (scope: Locator) => scope.locator(".mb-shared-screen canvas").evaluate((canvas: HTMLCanvasElement) => {
  const context = canvas.getContext("2d");
  if (!context || !canvas.width) return "no picture";
  const [r, g, b] = context.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data;
  return Math.abs(r - 255) < 12 && Math.abs(g - 122) < 12 && b < 12 ? "orange" : `rgb(${r}, ${g}, ${b})`;
}).catch(() => "no picture");

/** What a notice of the computer's server tells the page: its rows changed (notices.js). */
const told = (knex: Knex, chatId: string) => knex.raw("select pg_notify('mercbot_notices', ?)", [JSON.stringify({ topic: "computer", key: chatId, event: {} })]);

/**
 * The person's next Turn on of chat `chatId`'s computer held at its third step, as the server holding a start shows it:
 * as the request goes, the computer is waking on the live server with a start under way at "desktop" (so the stand-in
 * refuses a second start, as a real one does), told; the server then answers it. `finish()` ends that start and wakes
 * the computer for real (the stand-in's start, at once).
 */
async function holdNextTurnOn(page: Page, knex: Knex, chatId: string) {
  const { workspace_id: homeId } = await knex("conversations").where({ id: chatId }).first("workspace_id");
  // This worker's own server, the one the page talks to (its port): the database copy may name other workers' too.
  const port = new URL(page.url()).port;
  const { id: serverId } = (await knex.raw("select id from mercbot_servers where seen_at > now() - interval '45 seconds' order by (url like ? or id like ?) desc, seen_at desc limit 1", [`%:${port}`, `%:${port}`])).rows[0];
  let startId = "";
  const path = new RegExp(`/chats/${chatId}/computer/wake$`, "u");
  await page.route(path, async (route) => {
    // A screen's own wake ({ auto: true }) goes on as it is: only the person's Turn on is held.
    if (route.request().postDataJSON()?.auto === true || startId) return route.fallback();
    await knex("chat_computers").insert({ conversation_id: chatId, workspace_id: homeId, server_id: serverId, state: "waking", error: "" })
      .onConflict("conversation_id").merge({ server_id: serverId, state: "waking", error: "" });
    const [{ id }] = await knex("computer_starts").insert({
      conversation_id: chatId, workspace_id: homeId, server_id: serverId, cold: false, phase: "desktop",
      phases: JSON.stringify([{ phase: "waking", ms: 0 }, { phase: "sandbox", ms: 2000 }, { phase: "desktop", ms: 5000 }]),
      started_at: new Date(Date.now() - 6000).toISOString()
    }).returning("id");
    startId = String(id);
    await told(knex, chatId);
    await route.fallback();
  });
  return {
    async finish() {
      await page.unroute(path);
      await knex("computer_starts").where({ id: startId }).update({ ended_at: knex.raw("now()"), outcome: "started", duration_ms: 6000 });
      await (await homeApi(page, await homePathOf(knex, chatId))).post(`/chats/${chatId}/computer/wake`);
    }
  };
}

const homePathOf = async (knex: Knex, chatId: string) =>
  `/w/${(await knex("conversations").join("workspaces", "workspaces.id", "conversations.workspace_id").where("conversations.id", chatId).first("workspaces.slug")).slug}`;

/** The drawn computer's tappable (tappables.js "screen"), its peek, and the small screen on its glass. */
const computerThing = (page: Page) => page.locator("header.mb-amazing").getByRole("button", { name: "Computer: watch it work, or take over", exact: true });
const peek = (page: Page) => page.getByRole("dialog", { name: "Computer", exact: true });
const slotOf = (page: Page, chatId: string) => page.locator(`header.mb-amazing .mb-screen-slot[data-chat="${chatId}"]`);
/** The stage with the computer on it, and the live view in it. */
const stage = (page: Page) => page.getByRole("region", { name: "The computer", exact: true });
const liveView = (page: Page) => page.getByRole("dialog", { name: "This chat's computer" });

/** The computer's peek, from a tap on it, its next tap a peek again (the page's clock past PEEK_RECENT_MS). */
async function peekAt(page: Page) {
  await page.clock.fastForward(PEEK_FORGOTTEN_MS);
  await computerThing(page).click();
  await expect(peek(page)).toBeVisible();
  return peek(page);
}

/** A page in amazing mode on its own clock, past its first visits. */
async function amazingPage(browser: Browser, options: Parameters<Browser["newContext"]>[0] = {}) {
  const context = await browser.newContext({ viewport: COMPUTER, ...options });
  await amazingDevice(context);
  const page = await context.newPage();
  await page.clock.install();
  return { page, context };
}

type Shared = { knex: Knex; home: Awaited<ReturnType<typeof homeWithBen>>; own: string; den: string };
let shared: Shared;

test.beforeAll(async ({ browser }) => {
  const knex = connectTestDb();
  const page = await browser.newPage();
  const home = await homeWithBen(page, knex, { people: 0, bots: 1 });
  const mainBot = String((await knex("bots").where({ workspace_id: home.homeId, is_main: true }).first("id")).id);
  const own = String((await directChat(page, mainBot, home.path)).id);
  const den = String((await directChat(page, home.chef, home.path)).id);
  await page.close();
  shared = { knex, home, own, den };
});

test.afterAll(async () => {
  if (!shared) return;
  await shared.home.remove();
  await shared.knex.destroy();
});

/**
 * Chat `chatId`'s computer off and quiet, as a computer nobody has turned on: turned off as a person turns it off (the
 * stand-in computer, which keeps its state in its server's memory, goes to sleep), then its rows gone; and the chat read,
 * so an earlier test's news in it never calls from the top of another chat, over its monitor.
 */
async function quiet(page: Page, chatId: string) {
  await (await homeApi(page, shared.home.path)).post(`/chats/${chatId}/computer/sleep`);
  await shared.knex("computer_starts").where({ conversation_id: chatId }).del();
  await shared.knex("chat_computers").where({ conversation_id: chatId }).del();
  await shared.knex("chat_people").where({ conversation_id: chatId }).update({ unread: false, mentioned_at: null });
}

test.describe("Amazing!", () => {
  test.beforeEach(async ({ page }) => {
    await quiet(page, shared.own);
    await quiet(page, shared.den);
  });

  test("Mercbot's monitor: Off, Turn on, its start's step, the live picture, Make big on the same connection, Make small, Turn off", async ({ browser }) => {
    const { page, context } = await amazingPage(browser);
    try {
      const screens = await watchScreens(page);
      const { own, knex, home } = shared;
      await page.goto(`${home.path}?chat=${own}`);
      await expect(shell.composer(page)).toHaveAccessibleName("Message Mercbot");
      const slot = slotOf(page, own);
      // Off: the word on its dark glass, and its peek's one action, Turn on.
      await expect(slot).toHaveAttribute("data-screen", "dark");
      await expect(slot).toHaveText("Off");
      let shown = await peekAt(page);
      await expect(shown.getByText("It's off. Turn it on to use it.", { exact: true })).toBeVisible();
      await expect(shown.getByRole("button")).toHaveText(["Turn on"]);

      // Turn on: the little screen shows the start's step while it starts.
      const held = await holdNextTurnOn(page, knex, own);
      const woken = answered(page, "POST", `/api${home.path}/chats/${own}/computer/wake`);
      await shown.getByRole("button", { name: "Turn on", exact: true }).click();
      expect((await woken).ok()).toBe(true);
      await expect(slot).toHaveAttribute("data-screen", "starting");
      await expect(slot.getByRole("status")).toHaveText(/^Starting the desktop…\s*Step 3 of 4$/u);
      shown = await peekAt(page);
      await expect(shown.getByText("It's starting.", { exact: true })).toBeVisible();
      await expect(shown.getByRole("button")).toHaveText(["Make big", "Turn off"]);
      await page.keyboard.press("Escape");
      await expect(peek(page)).toHaveCount(0);

      // On: the live picture, one ticket and one socket.
      await held.finish();
      await expect(slot).toHaveAttribute("data-screen", "live");
      await expect.poll(() => drawn(slot), { message: "the little screen's picture" }).toBe("orange");
      expect([screens.tickets, screens.opened.length, screens.closed]).toEqual([[own], 1, []]);
      await slot.locator(".mb-shared-screen").evaluate((element: HTMLElement) => { element.dataset.e2e = "the one picture"; });
      shown = await peekAt(page);
      await expect(shown.getByText("Watch it work, or take over.", { exact: true })).toBeVisible();
      await expect(shown.getByRole("button")).toHaveText(["Make big", "Turn off", "Take over"]);

      // Make big: the same picture on the stage, the same element moved there, no ticket and no socket more.
      await shown.getByRole("button", { name: "Make big", exact: true }).click();
      await expect(stage(page)).toBeVisible();
      await expect(slot).toHaveAttribute("data-screen", "big");
      await expect(slot.locator(".mb-screen-slot__note")).toHaveText("On the big screen");
      const big = liveView(page);
      await expect(big.locator(".mb-shared-screen")).toHaveAttribute("data-e2e", "the one picture");
      await expect.poll(() => drawn(big), { message: "the big view's picture" }).toBe("orange");
      expect([screens.tickets, screens.opened.length, screens.closed], "the same connection").toEqual([[own], 1, []]);

      // Make small: back in the little screen, still the same connection.
      await big.getByRole("button", { name: "Make small", exact: true }).click();
      await expect(stage(page)).toBeHidden();
      await expect(slot).toHaveAttribute("data-screen", "live");
      await expect(slot.locator(".mb-shared-screen")).toHaveAttribute("data-e2e", "the one picture");
      await expect.poll(() => drawn(slot)).toBe("orange");
      expect([screens.tickets, screens.opened.length, screens.closed], "still the same connection").toEqual([[own], 1, []]);

      // Turn off: off at once, said with Turn on to undo it; its socket closes, and nothing wakes it again.
      shown = await peekAt(page);
      const slept = answered(page, "POST", `/api${home.path}/chats/${own}/computer/sleep`);
      await shown.getByRole("button", { name: "Turn off", exact: true }).click();
      expect((await slept).ok()).toBe(true);
      await expect(page.getByText("Turned the computer off.", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Turn on", exact: true })).toBeVisible();
      await expect(slot).toHaveAttribute("data-screen", "dark");
      await expect(slot).toHaveText("Off");
      await expect.poll(() => screens.closed.length, { message: "its socket closed" }).toBe(1);
      const row = await knex("chat_computers").where({ conversation_id: own }).first("state", "off_by");
      expect([row.state, String(row.off_by)]).toEqual(["asleep", home.owner]);
      await page.reload();
      await expect(slot).toHaveAttribute("data-screen", "dark");
      expect((await knex("chat_computers").where({ conversation_id: own }).first("state")).state, "nothing woke it").toBe("asleep");
    } finally {
      await context.close();
    }
  });

  test("a bot's den: its desk computer beside the bot, Turn on, the live picture, Make big and Make small", async ({ browser }) => {
    const { page, context } = await amazingPage(browser);
    try {
      const screens = await watchScreens(page);
      const { den, home } = shared;
      await page.goto(`${home.path}?chat=${den}`);
      await expect(shell.composer(page)).toHaveAccessibleName("Message Chef");
      const slot = slotOf(page, den);
      await expect(slot).toHaveAttribute("data-screen", "dark");
      const shown = await peekAt(page);
      await shown.getByRole("button", { name: "Turn on", exact: true }).click();
      await expect(slot).toHaveAttribute("data-screen", "live");
      await expect.poll(() => drawn(slot)).toBe("orange");
      await (await peekAt(page)).getByRole("button", { name: "Make big", exact: true }).click();
      await expect(stage(page)).toBeVisible();
      await expect.poll(() => drawn(liveView(page))).toBe("orange");
      await liveView(page).getByRole("button", { name: "Make small", exact: true }).click();
      await expect(stage(page)).toBeHidden();
      await expect(slot).toHaveAttribute("data-screen", "live");
      expect([screens.tickets, screens.opened.length, screens.closed], "one connection throughout").toEqual([[den], 1, []]);
    } finally {
      await context.close();
    }
  });

  test("from the keyboard alone: Tab to the monitor, Enter peeks, Turn on, Make big, Escape puts it away", async ({ browser }) => {
    const { page, context } = await amazingPage(browser);
    try {
      await watchScreens(page);
      const { own, home } = shared;
      await page.goto(`${home.path}?chat=${own}`);
      await expect(shell.composer(page)).toHaveAccessibleName("Message Mercbot");
      const thing = computerThing(page);
      for (let presses = 0; presses < 40 && !(await thing.evaluate((button) => button === document.activeElement)); presses += 1) await page.keyboard.press("Tab");
      await expect(thing, "the monitor reached by Tab").toBeFocused();
      await page.keyboard.press("Enter");
      await expect(peek(page)).toBeVisible();
      await expect(peek(page).getByRole("button", { name: "Turn on", exact: true })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(slotOf(page, own)).toHaveAttribute("data-screen", "live");
      await page.clock.fastForward(PEEK_FORGOTTEN_MS);
      await thing.focus();
      await page.keyboard.press("Enter");
      await expect(peek(page).getByRole("button", { name: "Make big", exact: true })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(stage(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(stage(page)).toBeHidden();
      await expect(thing, "the keyboard back on the monitor").toBeFocused();
    } finally {
      await context.close();
    }
  });

  for (const size of SIZES) {
    test(`at ${size.width} by ${size.height}: the monitor, its peek's Turn on, and the stage's Make small and Turn off in reach`, async ({ browser }) => {
      const { page, context } = await amazingPage(browser, { viewport: size });
      try {
        await watchScreens(page);
        const { own, home } = shared;
        await page.goto(`${home.path}?chat=${own}`);
        await expect(shell.composer(page)).toHaveAccessibleName("Message Mercbot");
        const wrong: Record<string, string> = {};
        const check = async (name: string, target: Locator) => {
          const at = await standing(target);
          if (!at.inView || !at.onTop) wrong[name] = JSON.stringify(at);
        };
        await check("the monitor", computerThing(page));
        const turnOn = (await peekAt(page)).getByRole("button", { name: "Turn on", exact: true });
        await check("Turn on", turnOn);
        const woken = answered(page, "POST", `/api${home.path}/chats/${own}/computer/wake`);
        await turnOn.click();
        expect((await woken).ok()).toBe(true);
        await expect(slotOf(page, own)).toHaveAttribute("data-screen", "live");
        await (await peekAt(page)).getByRole("button", { name: "Make big", exact: true }).click();
        await expect(stage(page)).toBeVisible();
        await check("Make small", liveView(page).getByRole("button", { name: "Make small", exact: true }));
        await check("Turn off", liveView(page).getByRole("button", { name: "Turn off", exact: true }));
        await expect.poll(() => drawn(liveView(page))).toBe("orange");
        expect(wrong, "each in view and on top").toEqual({});
        // Turn off on the big view: off, and the stage put away.
        await liveView(page).getByRole("button", { name: "Turn off", exact: true }).click();
        await expect(stage(page)).toBeHidden();
        await expect(slotOf(page, own)).toHaveAttribute("data-screen", "dark");
      } finally {
        await context.close();
      }
    });
  }

  test("with reduced motion: the start's step dot on the little screen is still", async ({ browser }) => {
    const { page, context } = await amazingPage(browser, { reducedMotion: "reduce" });
    try {
      const { own, home, knex } = shared;
      await page.goto(`${home.path}?chat=${own}`);
      const held = await holdNextTurnOn(page, knex, own);
      await (await peekAt(page)).getByRole("button", { name: "Turn on", exact: true }).click();
      const dot = slotOf(page, own).locator(".mb-screen-slot__dot");
      await expect(dot).toBeVisible();
      expect(await dot.evaluate((element) => element.getAnimations().length), "the dot's moves").toBe(0);
      await held.finish();
    } finally {
      await context.close();
    }
  });

  test("the peek, the starting screen and the big view's buttons read well in light and dark (axe's contrast check)", async ({ browser }) => {
    const { page, context } = await amazingPage(browser);
    try {
      await watchScreens(page);
      const { own, home, knex } = shared;
      await page.goto(`${home.path}?chat=${own}`);
      const held = await holdNextTurnOn(page, knex, own);
      await (await peekAt(page)).getByRole("button", { name: "Turn on", exact: true }).click();
      await expect(slotOf(page, own)).toHaveAttribute("data-screen", "starting");
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator(".v-application").first()).toHaveClass(new RegExp(`\\bv-theme--(?:[a-z]+-)*${colorScheme}\\b`, "u"));
        await expectAxeContrast(page, `the little screen starting, ${colorScheme}`, slotOf(page, own));
        await expectAxeContrast(page, `the computer's peek, ${colorScheme}`, await peekAt(page));
        await page.keyboard.press("Escape");
      }
      await held.finish();
      await expect(slotOf(page, own)).toHaveAttribute("data-screen", "live");
      await (await peekAt(page)).getByRole("button", { name: "Make big", exact: true }).click();
      await expect(stage(page)).toBeVisible();
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator(".v-application").first()).toHaveClass(new RegExp(`\\bv-theme--(?:[a-z]+-)*${colorScheme}\\b`, "u"));
        await expectAxeContrast(page, `the big view's bar, ${colorScheme}`, liveView(page).locator(".mb-live__power"));
      }
    } finally {
      await context.close();
    }
  });
});

test.describe("Classic", () => {
  let knex: Knex;
  let chatId = "";
  test.beforeEach(async ({ page }) => {
    knex = connectTestDb();
    const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
    const me = String(home.owner_user_id);
    const otto = String((await knex("bots").where({ workspace_id: home.id, name: "Otto" }).first()).id);
    chatId = String((await seedChat(knex, { homeId: String(home.id), title: `Power ${Date.now().toString(36)}`, people: [me], bots: [otto], madeBy: me })).id);
    await page.setViewportSize(COMPUTER);
  });
  test.afterEach(async ({ page }) => {
    if (page.url() !== "about:blank") await page.goto("about:blank");
    // Its computer turned off first, as a person turns it off, whatever the test left it: the stand-in computer keeps its
    // state in its server's memory, which deleting the chat wouldn't reach.
    await (await homeApi(page, HOME)).post(`/chats/${chatId}/computer/sleep`);
    await knex("conversations").where({ id: chatId }).del();
    await knex.destroy();
  });

  /** The chat's Computer tab in Chat details, and the computer's panel there. */
  async function computerTab(page: Page) {
    await openShell(page, `?chat=${chatId}`);
    const title = String((await knex("conversations").where({ id: chatId }).first("title")).title);
    await shell.chatChip(page, title).click();
    const details = shell.details(page, "Chat details");
    await details.getByRole("tab", { name: "Computer", exact: true }).click();
    return details.getByRole("region", { name: "This chat's computer" });
  }

  test("the Computer tab says Off, Starting… with its step, or On, with Turn on and Turn off; its live view has the picture, Make small and Turn off", async ({ page }) => {
    const screens = await watchScreens(page);
    const panel = await computerTab(page);
    const state = panel.locator(".mb-chat-computer__state");
    await expect(state).toHaveText("Off");
    await expect(panel.getByRole("button", { name: "Turn off", exact: true })).toHaveCount(0);
    const held = await holdNextTurnOn(page, knex, chatId);
    await panel.getByRole("button", { name: "Turn on", exact: true }).click();
    await expect(state).toHaveText("Starting… Starting the desktop, step 3 of 4");
    await expect(panel.getByRole("button", { name: "Turn off", exact: true })).toBeVisible();
    await held.finish();
    await expect(state).toHaveText("On");
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator(".v-application").first()).toHaveClass(new RegExp(`\\bv-theme--(?:[a-z]+-)*${colorScheme}\\b`, "u"));
      await expectAxeContrast(page, `the Computer tab, on, ${colorScheme}`, panel);
    }
    await page.emulateMedia({ colorScheme: "light" });

    // Watch: the live view with the picture, Make small and Turn off; made small, the same connection.
    await panel.getByRole("button", { name: "Watch", exact: true }).click();
    const live = page.getByRole("dialog", { name: "This chat's computer" });
    await expect.poll(() => drawn(live)).toBe("orange");
    await live.getByRole("button", { name: "Make small", exact: true }).click();
    const small = page.getByRole("region", { name: "This chat's computer" }).filter({ has: page.getByRole("button", { name: "Restore the live view" }) });
    await expect(small).toBeVisible();
    await expect.poll(() => drawn(small)).toBe("orange");
    expect([screens.tickets, screens.opened.length, screens.closed], "one connection, big and small").toEqual([[chatId], 1, []]);
    // The small view closed (watching ends, the computer stays on), and the panel's Turn off: Off, with Turn on.
    await small.getByRole("button", { name: "Close the live view" }).click();
    await expect(small).toHaveCount(0);
    await expect(state).toHaveText("On");
    const slept = answered(page, "POST", `/api${HOME}/chats/${chatId}/computer/sleep`);
    await panel.getByRole("button", { name: "Turn off", exact: true }).click();
    expect((await slept).ok()).toBe(true);
    await expect(state).toHaveText("Off");
    await expect(panel.getByRole("button", { name: "Turn on", exact: true })).toBeVisible();
    await expect.poll(() => screens.closed.length, { message: "its socket closed" }).toBe(1);
  });
});
