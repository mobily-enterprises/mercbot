import type { Knex } from "knex";
import type { Locator } from "@playwright/test";
import { COMPUTER, OFF_ON_GLASS, SIZES, amazingDevice, animatedCount, animatedSince, card, menuItem, mercbot, standing, tapCounter } from "./amazing";
import { type Excuse, expectAxeContrast } from "./axe";
import { expectReadable } from "./readable";
import { connectTestDb, directChat, expect, guardedSharedPage, homeApi, homeWithBen, makeChat, newHome, othersHome, removeHome, shell, test, type Browser, type Page } from "./harness";

// Amazing mode's Milestone 1 walked in a real browser (plan item 14; amazing-journeys.md J1, J2, J13's moves and J16):
// a first visit to a new home (Mercbot big and awake, "tap me", the setup cards in his chat, then asleep after 30 s
// with no input and awake again at a touch); arriving in a home by invitation (his chat made, a welcome naming who
// invited you, the home's everyone room behind a door); getting around (a door into a room, back to Mercbot, room to
// room with the way back parked by the cloud, starting a room); and starting a project room from a bot's card. Each
// journey runs once on a phone (390 by 844; J13 counts a phone's taps), counting the taps (clicks) it takes as the
// journeys count them; the checks that depend on the screen then run again on the same page at the plan's four sizes
// (the doors, the way back and who's in a room in reach, on top and at least 44 px; at most four figures and "+n" on a
// phone, the "+" in view; a room shrunk to its band on a phone on its side), once from the keyboard alone (Tab to a
// door, Enter to peek, Enter to go in, the way back by Tab and Enter, Escape closing a peek) and once with reduced
// motion (entering a room fades, and asleep nothing moves at all).
//
// Tap counts are amazing-journeys.md's, written before the owner's 21 Dec decision that a drawn thing's first tap shows
// its peek and the second acts (plan item 28): a thing drawn in a room's scene (its door, its name sign) takes one tap
// more here (PEEK), as amazing-journeys-m4.spec.ts counts it. The header's things (the doors under Mercbot, the way back
// parked by his cloud) act at their first tap (MercbotDoorRow.vue), so they cost what J13 counts.
//
// What only a model's turn does is the test's own doing where the stand-in model can't do it: Mercbot getting to know a
// new home's person ends with his getting_to_know_done (gettingToKnow.js), which the stand-in never calls, so the test
// ends that step on the chat as the tool does. Chef's room proposal is the stand-in model's own (tools/standInModel.mjs:
// asked to make an app, a bot that isn't the Builder proposes a room with start_room).
//
// One home of the file's own (harness.ts homeWithBen: Ben Rossi, Cara Bianchi and Dario Conti members, the owner's bot
// Chef, Mercbot its main bot) with two rooms, "Launch party" (the three, Chef and Mercbot: six with the person, more than a
// phone shows) and "Accounts" (Chef), made once for the file and removed after it; the first visit's new home and the invitation's home are each
// made by their own test and removed after it. The device is in amazing mode and past its first visits
// (amazing.ts amazingDevice), but for the first visit's own.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/amazing-journeys-m1.spec.ts

/** The one tap a drawn thing's first use costs over the journeys' counts: its peek (plan item 28). */
const PEEK = 1;
/** J13's taps (amazing-journeys.md), on a phone, from where the move starts. */
const J13 = { goIn: 1, back: 1, roomToRoom: 2, startRoom: 2 };
/** J1's taps on the setup cards: two apps ticked, Next, then Next past the crew (T5 to T8). */
const J1_PICKS = 4;
/** How long a peek shown lets the next tap on its thing act at once (tappables.js PEEK_RECENT_MS), and a moment more. */
const PEEK_FORGOTTEN_MS = 11_000;
/** J2's taps after signing up, to Mercbot's welcome: none (the call from a room is Milestone 2's, its spec's). */
const J2_WELCOME = 0;
/** J16's: the request sent, Go ahead, then the name sign and Pin. */
const J16 = { send: 1, goAhead: 1, pin: 2 };
const PHONE = { width: 390, height: 844 };
/** Mercbot falls asleep after this long with no input (MercbotAmazingHeader.vue SLEEPS_AFTER_MS), and a moment more. */
const ASLEEP_AFTER_MS = 31_000;
/** The least a tap target takes each way (plan.md's ground rules). */
const TARGET_PX = 44;
const ROOMS = { launch: "Launch party", accounts: "Accounts" } as const;

type Shared = {
  knex: Knex;
  home: Awaited<ReturnType<typeof homeWithBen>>;
  me: string;
  mainBot: string;
  rooms: Record<keyof typeof ROOMS, string>;
  page: Page;
};
let shared: Shared;
// The API guard on the shared page (harness.ts guardedSharedPage), checked after each test.
let guard: Awaited<ReturnType<typeof guardedSharedPage>> | undefined;

const header = (page: Page) => page.locator("header.mb-amazing");
/** The room's name sign, which says the room is open (MercbotRoomScene.vue). */
const sign = (page: Page, title: string) => page.getByRole("button", { name: `${title}: the room's card`, exact: true });
/** The header's way back to Mercbot, his cloud at the top-left of every room (MercbotAmazingHeader.vue). */
const backToMercbot = (page: Page) => page.getByRole("button", { name: "Back to Mercbot", exact: true });
/** The doors under Mercbot (MercbotDoorRow.vue), and one by its room's name and marks. */
const doorRow = (page: Page) => page.getByRole("navigation", { name: "Your rooms" });
const door = (page: Page, title: string) => doorRow(page).getByRole("button", { name: new RegExp(`^Door to ${title}(,|$)`, "u") });
/** A drawn thing's peek, by its title. */
const peek = (page: Page, title: string) => page.getByRole("dialog", { name: title, exact: true });
/** Who stands in a room's picture. */
const cast = (page: Page) => page.getByRole("list", { name: "Who's in this room" });

async function inMercbotsChat(page: Page) {
  await expect(shell.chat(page, "Mercbot")).toBeVisible();
  await expect(shell.composer(page)).toHaveAccessibleName("Message Mercbot");
}

/** In a room: its sign shows and the composer writes there. */
async function inRoom(page: Page, title: string) {
  await expect(sign(page, title)).toBeVisible();
  await expect(shell.composer(page)).toHaveAccessibleName(`Message ${title}`);
}

/** Once what the page started (a flight, a room's way in, a card rising) has played: only endless loops run. */
const settledDown = (page: Page) => expect.poll(() => page.evaluate(() => document.getAnimations()
  .filter((animation) => animation.playState === "running" && animation.effect?.getComputedTiming().endTime !== Infinity).length), { message: "the page's moves played" }).toBe(0);

/** Through a door in the row: one tap, and the room is there. */
async function throughDoor(page: Page, title: string, taps: ReturnType<typeof tapCounter>) {
  await taps.tap(door(page, title));
  await inRoom(page, title);
}

/**
 * Into a room from Mercbot's chat: its door in the row, or his menu's Go to a room and the room where the row doesn't
 * show it (it holds the three likeliest, and on a phone hides while he's small).
 */
async function enterRoom(page: Page, title: string) {
  if (await door(page, title).isVisible()) await door(page, title).click();
  else {
    await mercbot(page).click({ force: true });
    await menuItem(page, "Go to a room").click();
    const place = card(page, "Go to a room").getByRole("button", { name: `Go to ${title}`, exact: true });
    // Scrolled to the middle of the chat, as a person scrolls to see it, clear of the composer at the foot.
    await place.evaluate((button) => button.scrollIntoView({ block: "center" }));
    // On its name, at the row's start (the chat's "latest" arrow floats over its middle on a short screen).
    await place.click({ position: { x: 24, y: 20 } });
  }
  await inRoom(page, title);
}

/** Whether a target is whole in the window, on top at its middle and at least TARGET_PX each way; what's wrong if not. */
async function reachable(target: Locator) {
  const at = await standing(target);
  return at.inView && at.onTop && at.width >= TARGET_PX && at.height >= TARGET_PX ? "" : JSON.stringify(at);
}

// The API guard: on each test's own context (apiGuard) and on the shared page (guard.check), after each test.
test.use({ apiGuard: true });
test.afterEach(async () => guard?.check());

test.beforeAll(async ({ browser }) => {
  const knex = connectTestDb();
  guard = await guardedSharedPage(browser, { viewport: PHONE });
  const page = guard.page;
  const home = await homeWithBen(page, knex, { people: 3, bots: 1 });
  const mainBot = String((await knex("bots").where({ workspace_id: home.homeId, is_main: true }).first("id")).id);
  const rooms = {
    launch: String((await makeChat(page, { title: ROOMS.launch, people: home.people, bots: [home.chef, mainBot] }, home.path)).id),
    accounts: String((await makeChat(page, { title: ROOMS.accounts, bots: [home.chef] }, home.path)).id)
  };
  shared = { knex, home, me: home.owner, mainBot, rooms, page };
  await page.clock.install();
  await amazingDevice(page);
  await page.goto(home.path);
  await inMercbotsChat(page);
});

// The shared page has no trace of its own: a failed test keeps a picture of it, and what it said, to read.
test.afterEach(async () => {
  const testInfo = test.info();
  if (testInfo.status === testInfo.expectedStatus || !shared) return;
  await testInfo.attach("shared page", { body: await shared.page.screenshot().catch(() => Buffer.from("")), contentType: "image/png" });
  await testInfo.attach("shared page's tree", { body: await shared.page.locator("body").ariaSnapshot().catch(() => ""), contentType: "text/plain" });
});

test.afterAll(async () => {
  if (!shared) return;
  await guard?.close().catch(() => null);
  await shared.home.remove();
  await shared.knex.destroy();
});

/**
 * A new home of the test's own, made as New home makes it, on a page of a device of its own on its first visit (amazing.ts
 * amazingDevice): `walk` gets the page, the home and the database, and the home goes when it's done.
 */
async function firstVisit(browser: Browser, walk: (page: Page, home: { path: string; name: string; id: string; owner: string }, knex: Knex) => Promise<void>) {
  const context = await browser.newContext({ viewport: PHONE });
  const knex = connectTestDb();
  const page = await context.newPage();
  const name = `Bakery ${Date.now().toString(36)}`;
  const made = await newHome(page, name);
  const { id, owner_user_id: owner } = await knex("workspaces").where({ slug: made.slug }).first("id", "owner_user_id");
  try {
    await amazingDevice(context, { firstVisit: true });
    await page.clock.install();
    await walk(page, { path: made.path, name, id: String(id), owner: String(owner) }, knex);
  } finally {
    await context.close();
    await removeHome(knex, String(id));
    await knex.destroy();
  }
}

test("a first visit: Mercbot big and awake says hello and \"tap me\", the home's room behind its door, and asleep after 30 s he wakes at a touch (J1)", async ({ browser }) => {
  await firstVisit(browser, async (page, home) => {
    await page.goto(home.path);
    await inMercbotsChat(page);
    // Big, awake, saying hello in his chat, and telling the person to tap him (his first appearances on a device).
    await expect(header(page)).toHaveClass(/mb-amazing--big/u);
    await expect(header(page)).not.toHaveClass(/mb-amazing--asleep/u);
    await expect(page.getByRole("status").filter({ hasText: "Tap me whenever you need something" })).toBeVisible();
    await expect(shell.chat(page).locator(".mb-message--bot").first()).toBeVisible();
    // The home's one room so far, its everyone room (D-294), behind its door, and All rooms.
    await expect(doorRow(page).getByRole("button")).toHaveText([home.name, "All rooms"]);

    // She stops touching the screen: 30 s on he's asleep; a touch wakes him with a stretch.
    await settledDown(page);
    await page.clock.fastForward(ASLEEP_AFTER_MS);
    await expect(header(page)).toHaveClass(/mb-amazing--asleep/u);
    await page.mouse.move(200, 200);
    await expect(header(page)).not.toHaveClass(/mb-amazing--asleep/u);
    await expect(page.locator(".mb-amazing__move--stretch")).toHaveCount(1);
  });
});

test("a first visit's setup cards: two apps picked, Next, Add to home, and they're in the home (J1)", async ({ browser }) => {
  await firstVisit(browser, async (page, home, knex) => {
    // His chat as the home's first open makes it (POST /chats/welcome, amazing mode's style), and he's done getting to
    // know her (his getting_to_know_done, which the stand-in model never calls): the setup cards come in his chat.
    const { chat } = await (await homeApi(page, home.path)).post("/chats/welcome", { style: "amazing" });
    await knex("conversations").where({ id: chat.id }).update({ onboarding_step: null });
    await page.goto(home.path);
    await inMercbotsChat(page);
    const taps = tapCounter();
    const apps = card(page, "Pick apps");
    await expect(apps.getByRole("group", { name: "Pick apps" }).getByRole("button").first()).toBeVisible();
    for (const name of ["Customer orders", "Stock"]) {
      const tile = apps.getByRole("group", { name: "Pick apps" }).getByRole("button", { name: new RegExp(`^${name}\\b`, "u") });
      await taps.tap(tile);
      await expect(tile).toHaveAttribute("aria-pressed", "true");
    }
    await taps.tap(apps.getByRole("button", { name: "Next", exact: true }));
    const crew = card(page, "Pick your crew");
    await expect(crew.getByRole("group", { name: "Pick your crew" }).getByRole("button").first()).toBeVisible();
    // Add to home installs each app from its template, one at a time (setupCards.js setUpPicks): the work this waits for,
    // about 2 to 3 s an app on a quiet machine (a new home's starter apps, 21 Dec), so its two installs are waited for
    // as the server answers them, and the card's words then with the usual bound.
    let installs = 0;
    const installed = page.waitForResponse((response) => response.request().method() === "POST"
      && /\/apps-templates\/[^/]+\/install$/u.test(new URL(response.url()).pathname) && ++installs === 2);
    await taps.tap(crew.getByRole("button", { name: "Add to home", exact: true }));
    expect(taps.taps, "the setup cards").toBe(J1_PICKS);
    expect((await installed).ok(), "both apps installed").toBe(true);
    const done = card(page, "All set");
    await expect(done.getByRole("status")).toHaveText("2 apps added. Your apps are a tap away on the + by the chat, and your crew is in Go to a room.");
    const listed = (await (await homeApi(page, home.path)).get("/apps")).apps.map((app: { name: string }) => app.name);
    // A new home's starter apps and Calendar (D-130, D-277), and the two picked, by name.
    expect(listed).toEqual(["Calendar", "Contacts", "Customer orders", "Stock", "To-dos"]);
    await done.getByRole("button", { name: "Done", exact: true }).click();
    await expect(done).toHaveCount(0);
  });
});

test("arriving by invitation: Mercbot's chat is there, his welcome names who invited her, and the home's room is behind a door (J2)", async () => {
  const { page, knex } = shared;
  await page.setViewportSize(PHONE);
  const kims = await othersHome(knex, { owner: "Kim Lee", name: "Sara's Bakery", slug: "bakery" });
  try {
    // Kim has been in her home: its Mercbot is there, hers (onboarding.js, bots.ensureMain), before she invited anyone.
    await knex("bots").insert({ workspace_id: kims.homeId, made_by: kims.owner, name: "Mercbot", color: "#FF7A00", library_template: "general", is_main: true });
    const taps = tapCounter();
    await page.goto(kims.path);
    await inMercbotsChat(page);
    const me = await knex("users").where({ id: shared.me }).first("display_name");
    const welcome = card(page, `Welcome to ${kims.name}, ${String(me.display_name).split(/\s+/u)[0]}!`);
    await expect(welcome).toContainText("Kim invited you.");
    await expect(welcome).toContainText("I'm Mercbot, this home's helper. Tap me whenever you need something.");
    expect(taps.taps, "to Mercbot's welcome").toBe(J2_WELCOME);
    await welcome.getByRole("button", { name: "Thanks!", exact: true }).click();
    await expect(welcome).toHaveCount(0);
    // Invited to the home and no room: the home's everyone room is the door there is (on a phone the row shows once the
    // card is put away and Mercbot is big again).
    await expect(door(page, kims.name)).toBeVisible();
  } finally {
    await kims.remove(page);
  }
  await page.goto(shared.home.path);
  await inMercbotsChat(page);
});

/** The page's clock moved past a peek's 10 seconds, so a drawn thing's next tap peeks again (tappables.js). */
const forgetPeeks = (page: Page) => page.clock.fastForward(PEEK_FORGOTTEN_MS);

test("getting around: a door into a room, back to Mercbot in one tap, room to room in two, or back by the way parked by the cloud (J13)", async () => {
  const { page, home } = shared;
  await page.setViewportSize(PHONE);
  await page.goto(home.path);
  await inMercbotsChat(page);
  await settledDown(page);

  // Into a room: its door under Mercbot, one tap. The room arrives by moving into place.
  const goIn = tapCounter();
  const before = await animatedCount(page);
  await throughDoor(page, ROOMS.launch, goIn);
  expect(goIn.taps, "into a room").toBe(J13.goIn);
  expect([...new Set((await animatedSince(page, before)).flat())], "what entering the room moved").toContain("transform");
  await settledDown(page);

  // Back to Mercbot: his cloud at the top-left, one tap.
  const back = tapCounter();
  await back.tap(backToMercbot(page));
  await inMercbotsChat(page);
  expect(back.taps, "back to Mercbot").toBe(J13.back);

  // Room to room: back to Mercbot by his cloud, and his row's door goes on (the scene's own door, at the picture's edge,
  // is out of a phone's sight: the keyboard test takes it).
  await throughDoor(page, ROOMS.launch, tapCounter());
  await settledDown(page);
  const across = tapCounter();
  await across.tap(backToMercbot(page));
  await inMercbotsChat(page);
  await throughDoor(page, ROOMS.accounts, across);
  expect(across.taps, "room to room by the doors").toBe(J13.roomToRoom);

  // Straight from room to room (Mercbot's menu, Another room): the room left parks by his cloud, the way back to it.
  await settledDown(page);
  await mercbot(page).first().click({ force: true });
  // In a room his menu's first six are its things; Another room is under Everything else… (amazingMenu.js).
  await menuItem(page, "Everything else…").click();
  await menuItem(page, "Another room").click();
  await card(page, "Go to a room").getByRole("button", { name: `Go to ${ROOMS.launch}`, exact: true }).click();
  await inRoom(page, ROOMS.launch);
  const returnDoor = header(page).getByRole("button", { name: `Door to ${ROOMS.accounts}`, exact: true });
  await expect(returnDoor).toBeVisible();
  await settledDown(page);
  const returning = tapCounter();
  await returning.tap(returnDoor);
  await inRoom(page, ROOMS.accounts);
  expect(returning.taps, "back to the room left, by the way back").toBe(J13.back);
});

/**
 * Tab, from where the keyboard is, until `target` has it, or a failure past `most` presses. A room's thing is out of reach
 * while the keyboard is in the composer (the room is its band then, item 10), so it is looked for without waiting.
 */
async function tabTo(page: Page, target: Locator, most = 80) {
  for (let presses = 1; presses <= most; presses += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluateAll((elements) => elements.some((element) => element === document.activeElement))) return;
  }
  throw new Error(`${most} presses of Tab never reached it`);
}

test("from the keyboard alone: Tab and Enter on a door go in, the scene's door peeks at Enter, Escape gives the keyboard back to it, and Enter then goes back", async () => {
  const { page } = shared;
  await page.setViewportSize(COMPUTER);
  if (await backToMercbot(page).isVisible()) await backToMercbot(page).click();
  await inMercbotsChat(page);
  await settledDown(page);
  await forgetPeeks(page);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // The first door under Mercbot to one of the file's rooms (a den's door, a bot's chat, has no name sign to check).
  const first = doorRow(page).getByRole("button", { name: new RegExp(`^Door to (${ROOMS.launch}|${ROOMS.accounts})(,|$)`, "u") }).first();
  const title = String(await first.getAttribute("aria-label")).replace(/^Door to /u, "").split(", ")[0];
  await tabTo(page, first);
  await page.keyboard.press("Enter");
  await inRoom(page, title);
  await settledDown(page);

  const sceneDoor = page.getByRole("button", { name: "Door: back to Mercbot", exact: true });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await tabTo(page, sceneDoor);
  await page.keyboard.press("Enter");
  const goBack = peek(page, "Door").getByRole("button", { name: "Go back", exact: true });
  await expect(goBack).toBeFocused();
  // A peek's action is a tap target 44 px tall and at least 44 px wide (its label sets the rest), as the page draws it.
  // Measured once the peek's opening has played (it grows into place).
  await goBack.evaluate((button) => Promise.all(button.closest("[role=dialog]")!.getAnimations({ subtree: true }).map((animation) => animation.finished)));
  const target = (await goBack.boundingBox())!;
  expect([target.height, target.width >= 44]).toEqual([44, true]);
  await page.keyboard.press("Escape");
  await expect(goBack).toHaveCount(0);
  await expect(sceneDoor).toBeFocused();
  // Peeked a moment ago: Enter on it now goes back at once (tappables.js PEEK_RECENT_MS).
  await page.keyboard.press("Enter");
  await inMercbotsChat(page);
});

test("starting a room: Mercbot's menu, Start a room and its name; the page goes in, with Mercbot there, and it's among her rooms (J13)", async () => {
  const { page, knex, home } = shared;
  await page.setViewportSize(PHONE);
  if (await backToMercbot(page).isVisible()) await backToMercbot(page).click();
  await inMercbotsChat(page);
  await settledDown(page);

  // A new room: Mercbot's menu, Start a room, its name (typed and sent with Enter, one tap as J13 counts a name), the
  // open door kept. Mercbot comes in it, and the page goes in.
  const start = tapCounter();
  await start.tap(mercbot(page), { moving: true });
  await start.tap(menuItem(page, "Start a room"));
  const newRoom = card(page, "New room");
  await expect(newRoom.getByRole("radio", { name: /^Open room: /u })).toHaveAttribute("aria-checked", "true");
  const name = `Christmas market ${home.stamp}`;
  await start.send(newRoom.getByRole("textbox", { name: "Name" }), name);
  await inRoom(page, name);
  expect(start.taps, "a new room, and its name").toBe(J13.startRoom + 1);
  const made = await knex("conversations").where({ workspace_id: home.homeId, title: name }).first("id", "kind");
  expect(made.kind).toBe("public");
  await expect(cast(page).getByRole("button", { name: /^Mercbot: /u })).toBeVisible();
  await backToMercbot(page).click();
  await inMercbotsChat(page);
  // His own view back (the header out of its room look, a frame after the chat) and his flight there played out, so the
  // tap lands on him rather than where he was a moment ago.
  await expect(page.locator("header.mb-amazing")).not.toHaveClass(/mb-amazing--room/u);
  await settledDown(page);
  // It's one of her rooms, in Go to a room (the row under Mercbot shows the three likeliest).
  await mercbot(page).click({ force: true });
  await menuItem(page, "Go to a room").click();
  await expect(card(page, "Go to a room").getByRole("region", { name: "Your rooms" }).getByRole("button", { name: `Go to ${name}`, exact: true })).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(card(page, "Go to a room")).toHaveCount(0);
});

test("a project room from a bot's card: asked for an app, Chef proposes a room, Go ahead makes it, and its sign pins it (J16)", async () => {
  const { page, home, knex } = shared;
  await page.setViewportSize(PHONE);
  const den = await directChat(page, home.chef, home.path);
  await knex("conversations").where({ id: den.id }).update({ onboarding_step: null });
  await page.goto(`${home.path}?chat=${den.id}`);
  await expect(shell.composer(page)).toHaveAccessibleName("Message Chef");
  await settledDown(page);
  const taps = tapCounter();
  await taps.send(shell.composer(page), "Please make an app for our Christmas market stall");
  await expect(shell.composer(page), "sent").toHaveValue("");
  const proposal = shell.chat(page).locator(".mb-choice").filter({ has: page.getByRole("region", { name: "The room's brief" }) });
  // Chef's turn on the stand-in model (start_room's card): a model turn with no real AI, so the usual bound.
  await expect(proposal).toBeVisible();
  await taps.tap(proposal.getByRole("button", { name: /Go ahead$/u }));
  const title = "Christmas market stall database";
  // Go ahead makes the room and takes her in at once (roomStarted.js), the room arriving by moving into place.
  await inRoom(page, title);
  const room = await knex("conversations").where({ workspace_id: home.homeId, title }).first("id");
  await settledDown(page);
  await forgetPeeks(page);
  await taps.tap(sign(page, title));
  await taps.tap(peek(page, title).getByRole("button", { name: "Open its card", exact: true }));
  const roomCard = card(page, title);
  await taps.tap(roomCard.getByRole("switch", { name: "Pin" }).or(roomCard.getByRole("checkbox", { name: "Pin" })));
  await expect.poll(async () => (await (await homeApi(page, home.path)).get(`/chats/${room.id}`)).chat.place.pinPosition).not.toBeNull();
  expect(taps.taps, "to a working room, pinned").toBe(J16.send + J16.goAhead + J16.pin + PEEK);
  await page.keyboard.press("Escape");
  await expect(roomCard).toHaveCount(0);
});

for (const size of SIZES) {
  test(`at ${size.width} by ${size.height}: the doors, the way back and who's in a room in reach, at most four and "+n" on a phone, the band on a short screen`, async () => {
    const { page } = shared;
    await page.setViewportSize(size);
    // A call an earlier test left (J16's Chef, done in his den while she was in the new room) is put away, as Not now
    // puts it: what this test reaches is the header's and the room's, which a call never covers (MercbotRoomCall.vue).
    const notNow = page.getByRole("region", { name: "Calls from other rooms" }).getByRole("button", { name: /^Not now: /u });
    for (let left = await notNow.count(); left > 0; left -= 1) await notNow.first().click();
    await expect(notNow).toHaveCount(0);
    if (await backToMercbot(page).isVisible()) await backToMercbot(page).click();
    await inMercbotsChat(page);
    await settledDown(page);
    const wrong: Record<string, string> = {};
    for (const name of await doorRow(page).getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") || ""))) {
      const problem = await reachable(doorRow(page).getByRole("button", { name, exact: true }));
      if (problem) wrong[name] = problem;
    }
    const face = await reachable(mercbot(page));
    if (face) wrong.Mercbot = face;

    await enterRoom(page, ROOMS.launch);
    await settledDown(page);
    // On a short screen, or a phone on its side, the room is its band (its sign, a small Mercbot, its leader, its screen).
    const banded = size.height < 560;
    if (banded) await expect(header(page)).toHaveClass(/mb-amazing--room-band/u);
    else await expect(header(page)).not.toHaveClass(/mb-amazing--room-band/u);
    const there: Record<string, Locator> = { back: backToMercbot(page), sign: sign(page, ROOMS.launch) };
    if (!banded) there.plus = cast(page).getByRole("button", { name: "Invite someone", exact: true });
    for (const [name, target] of Object.entries(there)) {
      const problem = await reachable(target);
      if (problem) wrong[name] = problem;
    }
    expect(wrong, "each in reach, on top and at least 44 by 44 px").toEqual({});
    if (banded) {
      await backToMercbot(page).click();
      await inMercbotsChat(page);
      return;
    }
    // Who stands there: all six on a computer; on a phone at most four, and "+n" for the rest, beside the "+".
    const figures = (await cast(page).getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") || "")))
      .filter((name) => name !== "Invite someone");
    const more = cast(page).locator("li").filter({ hasText: /^\+\d+$/u });
    if (size.width < 600) {
      expect(figures.length, `figures on a phone: ${figures.join("; ")}`).toBeLessThanOrEqual(4);
      await expect(more).toHaveText(`+${6 - figures.length}`);
      expect((await standing(more)).inView, "the +n in view").toBe(true);
    } else {
      expect(figures, "everyone standing there").toHaveLength(6);
      await expect(more).toHaveCount(0);
    }
    await backToMercbot(page).click();
    await inMercbotsChat(page);
  });
}

/**
 * The texts drawn over a room's picture (who's standing there, the name sign), which axe reads against the drawing under
 * the things' transparent layer: excused as amazing-journeys-m4.spec.ts excuses them (readable.ts measures them there).
 */
async function pictureExcuses(picture: Locator, title: string): Promise<Excuse[]> {
  const why = "drawn on its own pill or face over the picture, under the things' transparent layer; readable.ts measures it there";
  const texts = await picture.locator(".mb-scene__tag, .mb-scene__person").evaluateAll((spans) => spans.map((span) => (span.textContent || "").trim()).filter(Boolean));
  return [
    ...texts.flatMap((text) => ["bgOverlap", "imgNode"].map((reason) => ({ text, reason, why }))),
    { text: title, reason: "imgNode", why: "the name sign's pill over the picture's drawing; readable.ts measures it on its pill" }
  ];
}

test("Mercbot's header and doors, a room's picture and Go to a room read well in light and dark (axe's contrast check)", async () => {
  const { page } = shared;
  await page.setViewportSize(COMPUTER);
  if (await backToMercbot(page).isVisible()) await backToMercbot(page).click();
  await inMercbotsChat(page);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator(".v-application").first()).toHaveClass(new RegExp(`\\bv-theme--(?:[a-z]+-)*${colorScheme}\\b`, "u"));
    await settledDown(page);
    await page.mouse.move(-1, -1);
    await expectAxeContrast(page, `Mercbot's header and doors, ${colorScheme}`, header(page), [OFF_ON_GLASS]);
    await enterRoom(page, ROOMS.launch);
    await settledDown(page);
    await page.mouse.move(-1, -1);
    const picture = page.getByRole("banner").getByRole("region").first();
    await expectAxeContrast(page, `the room's picture, ${colorScheme}`, picture, [...await pictureExcuses(picture, ROOMS.launch), OFF_ON_GLASS]);
    await backToMercbot(page).click();
    await inMercbotsChat(page);
    await settledDown(page);
    await doorRow(page).getByRole("button", { name: "All rooms", exact: true }).click();
    const picker = card(page, "Go to a room");
    await expect(picker).toBeVisible();
    await page.mouse.move(-1, -1);
    // Its first line, partly under the header's band over the chat's top as the card opens, which axe can't decide:
    // readable.ts measures it, with the rest of the card.
    const intro = "Where to? Pick a place and I'll take you there.";
    await expectAxeContrast(page, `Go to a room, ${colorScheme}`, picker, [{ text: intro, reason: "elmPartiallyObscured", why: "partly under the header's band over the chat's top; readable.ts measures it" }]);
    await expectReadable(page, `Go to a room, ${colorScheme}`, picker);
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
  }
  await page.emulateMedia({ colorScheme: "light" });
});

test("with reduced motion: entering a room fades rather than travels, and asleep nothing moves at all", async ({ browser }) => {
  const context = await browser.newContext({ viewport: PHONE, reducedMotion: "reduce" });
  try {
    await amazingDevice(context);
    const page = await context.newPage();
    await page.clock.install();
    await page.goto(shared.home.path);
    await inMercbotsChat(page);
    await settledDown(page);
    const before = await animatedCount(page);
    await enterRoom(page, ROOMS.accounts);
    expect([...new Set((await animatedSince(page, before)).flat())], "what entering the room moved").toEqual(["opacity"]);
    await backToMercbot(page).click();
    await inMercbotsChat(page);
    await settledDown(page);
    await page.clock.fastForward(ASLEEP_AFTER_MS);
    await expect(header(page)).toHaveClass(/mb-amazing--asleep/u);
    // Eyes closed and a "z" that stays, still (MercbotAmazingHeader.vue's reduced motion).
    await expect(page.locator(".mb-amazing__z")).toHaveCSS("opacity", "1");
    const moving = await page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running")
      .map((animation) => `${animation instanceof CSSAnimation ? animation.animationName : animation instanceof CSSTransition ? animation.transitionProperty : "animate"} on ${((animation.effect as KeyframeEffect | null)?.target as Element | null)?.getAttribute("class") || ""}`));
    expect(moving, "what moves while he sleeps").toEqual([]);
  } finally {
    await context.close();
  }
});
