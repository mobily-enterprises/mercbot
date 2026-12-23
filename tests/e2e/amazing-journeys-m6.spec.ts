import { readFileSync } from "node:fs";
import type { Knex } from "knex";
import type { Locator } from "@playwright/test";
import { COMPUTER, SIZES, amazingDevice, animatedCount, animatedWhereSince, card, menuItem, mercbot, settled, standing, tapCounter, tapMoving } from "./amazing";
import { connectTestDb, expect, guardedSharedPage, homeApi, homeWithBen, makeChat, seedMessage, shell, test, type Page } from "./harness";

// Amazing mode's Milestone 6 walked in a real browser (plan item 45; amazing-journeys.md J14, and items 42 and 44):
// hiring a bot from Mercbot's Hire card, a phone-only day (the bubbles in reach and folding while she types, a peek at
// the bottom edge, the room's picture dragged sideways and settling back, Notifications from the pocket, a stacked
// card's back chip), and arranging (a room's tile held in Go to a room for its menu: favourites, put away) and a
// message's touch gestures (swiped right to reply, held for its menu, never from the screen's edge, never a mouse).
// Each journey runs once, counting the taps (clicks) it takes; the checks that depend on the screen then run again at
// the plan's four sizes, once from the keyboard alone (a tile's More, the arrows, Enter) and once with reduced motion.
//
// Topping up when credit runs low (J9) is money, which Mercbot doesn't handle (it records what work uses and never
// charges), so this suite doesn't walk it.
//
// Mercbot's propose_bots is his own: the person asks him in his chat ("Hire a bot for …"), and his turn on the test
// target's stand-in model (tools/standInModel.mjs, no AI) calls manage's propose_bots as a model would, with Mercbot's
// templates whose tag the words name; the Hire card under his reply, for the person who asked, is the server's
// (hireTools.js).
// Touch is the page's own pointer events with pointerType "touch", as a phone's finger sends them.
//
// One home of the file's own (harness.ts homeWithBen: Ben Rossi a member, the owner's bot Chef, Mercbot its main bot),
// with rooms "Launch party" (Ben and Chef; Ben wrote there) and "Accounts" (Chef), made once for the file and removed
// after it. The page's clock is the test's to move (a hold, a drag settling back), running as usual otherwise.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/amazing-journeys-m6.spec.ts

// Chromium's own stand-in camera (a moving test picture) plays the phone's camera, as vault.spec.ts has it.
test.use({ permissions: ["camera"], launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

const PHONE = { width: 390, height: 844 };
const ROOMS = { launch: "Launch party", accounts: "Accounts" } as const;
/** How long a still finger is held for a menu (messageGestures.js HOLD_MS), and a moment more. */
const HELD_MS = 600;
/** How long a dragged picture waits before settling back (roomScenes.js PAN_SETTLES_MS), and a moment more. */
const SETTLES_MS = 8_500;
/** What she asks a bot for: work naming one of Mercbot's templates by its tag, Shoebox (expenses), with no app to set up. */
const RECEIPTS = "receipts and expenses";
/** What she asks for in a room: Longhand (blog), with no app to set up either. */
const BLOG = "blog posts";
/** A Mercbot template as its file has it (bot-templates/), whose own line the Hire card shows. */
const template = (slug: string) => JSON.parse(readFileSync(new URL(`../../bot-templates/${slug}.json`, import.meta.url), "utf8")) as { name: string; description: string };

type Shared = {
  knex: Knex;
  home: Awaited<ReturnType<typeof homeWithBen>>;
  me: { id: string; name: string };
  mainBot: string;
  ownChat: string;
  rooms: Record<keyof typeof ROOMS, string>;
  bensWord: string;
  page: Page;
};
let shared: Shared;
// The API guard on the shared page (harness.ts guardedSharedPage), checked after each test.
let guard: Awaited<ReturnType<typeof guardedSharedPage>> | undefined;

/** Mercbot's own chat open, once it shows. */
async function inMercbotsChat(page: Page) {
  await expect(shell.chat(page, "Mercbot")).toBeVisible();
  await expect(shell.composer(page)).toHaveAccessibleName("Message Mercbot");
}
async function openHome(page: Page) {
  await page.goto(shared.home.path);
  await inMercbotsChat(page);
}
async function openRoom(page: Page, room: keyof typeof ROOMS) {
  await page.goto(`${shared.home.path}?chat=${shared.rooms[room]}`);
  await expect(page.getByRole("button", { name: `${ROOMS[room]}: the room's card`, exact: true })).toBeVisible();
}

/** A finger on `target`: down at (x, y) in the window, then each move, then up (or held still `holdMs` first). */
async function finger(page: Page, target: Locator, { x, y, moves = [], holdMs = 0 }: { x: number; y: number; moves?: Array<[number, number]>; holdMs?: number }) {
  const fire = (type: string, at: [number, number]) => target.dispatchEvent(type, { pointerType: "touch", pointerId: 7, isPrimary: true, clientX: at[0], clientY: at[1], bubbles: true, button: 0, buttons: type === "pointerup" ? 0 : 1 });
  await fire("pointerdown", [x, y]);
  if (holdMs) await page.clock.fastForward(holdMs);
  for (const at of moves) await fire("pointermove", at);
  await fire("pointerup", moves.at(-1) ?? [x, y]);
}
/** Where on the screen an element's middle is, and its left edge. */
const middleOf = async (target: Locator) => {
  await expect(target).toBeVisible();
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, left: box.x };
};

// The API guard: on each test's own context (apiGuard) and on the shared page (guard.check), after each test.
test.use({ apiGuard: true });
test.afterEach(async () => guard?.check());

test.beforeAll(async ({ browser }) => {
  const knex = connectTestDb();
  guard = await guardedSharedPage(browser, { viewport: COMPUTER });
  const page = guard.page;
  const home = await homeWithBen(page, knex, { people: 1, bots: 1 });
  const owner = await knex("users").where({ id: home.owner }).first("display_name");
  const rooms = {
    launch: String((await makeChat(page, { title: ROOMS.launch, people: [home.ben], bots: [home.chef] }, home.path)).id),
    accounts: String((await makeChat(page, { title: ROOMS.accounts, bots: [home.chef] }, home.path)).id)
  };
  const bensWord = await seedMessage(knex, { homeId: home.homeId, chatId: rooms.launch, userId: home.ben, body: { text: "The cake is ordered for Friday." } });
  const api = await homeApi(page, home.path);
  const mainBot = String((await knex("bots").where({ workspace_id: home.homeId, is_main: true }).first("id")).id);
  const { chat: own } = await api.post(`/bots/${mainBot}/direct`);
  // His chat past his introduction, so what she asks there is his turn's.
  await knex("conversations").where({ id: own.id }).update({ onboarding_step: null });
  shared = { knex, home, me: { id: home.owner, name: String(owner.display_name) }, mainBot, ownChat: String(own.id), rooms, bensWord, page };
  await page.clock.install();
  await amazingDevice(page);
  await openHome(page);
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
 * She asks Mercbot in his chat for a bot for `work`, sent, then puts the phone down; his turn's propose_bots shows the
 * Hire card under his reply (hireTools.js), named with his line, "A bot for your <work>". The card, once it shows.
 */
async function hireCardAsked(page: Page, work: string) {
  const composer = shell.composer(page);
  await composer.fill(`Hire a bot for ${work}`);
  await composer.press("Enter");
  await expect(composer, "sent").toHaveValue("");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const hire = shell.chat(page).getByRole("region", { name: `A bot for your ${work}`, exact: true }).last();
  await expect(hire).toBeVisible();
  return hire;
}

test("hiring a bot: Mercbot's Hire card adds the bot he suggests with one tap, Add, and nothing without it (item 42)", async () => {
  const { page, knex, home } = shared;
  await page.setViewportSize(COMPUTER);
  await openHome(page);
  const hire = await hireCardAsked(page, RECEIPTS);
  await expect(hire).toContainText("Shoebox expenses");
  // The stand-in now calls the real propose_bots, whose card shows the template's own line (the test no longer writes it).
  await expect(hire).toContainText(template("expense-receipt-tidy").description);
  // Nothing is in the home until Add is pressed.
  const shoeboxes = () => knex("bots").where({ workspace_id: home.homeId, name: "Shoebox" });
  expect(await shoeboxes()).toHaveLength(0);
  const taps = tapCounter();
  await taps.tap(hire.getByRole("button", { name: "Add Shoebox", exact: true }));
  await expect(hire.getByText("Added", { exact: true })).toBeVisible();
  await expect.poll(async () => (await shoeboxes()).length).toBe(1);
  expect(taps.taps, "a bot hired from the card").toBe(1);
  await expect(hire.getByRole("button", { name: "Add Shoebox" })).toHaveCount(0);
});

test("hiring a bot in a room: the Hire card there adds the bot and it walks into the room, and nothing without Add (item 42)", async () => {
  const { page, knex, home, rooms } = shared;
  await page.setViewportSize(COMPUTER);
  await openRoom(page, "accounts");
  const longhand = template("blog-article-desk");
  // Chef, the room's bot, asked in her own turn: his propose_bots puts the card under his reply, in the room.
  const hire = await hireCardAsked(page, BLOG);
  await expect(hire).toContainText(longhand.description);
  const hired = () => knex("bots").where({ workspace_id: home.homeId, name: longhand.name }).pluck("id");
  const inRoom = async () => (await knex("chat_bots").where({ conversation_id: rooms.accounts }).pluck("bot_id")).map(String);
  expect(await hired()).toHaveLength(0);
  const cast = page.getByRole("list", { name: "Who's in this room" });
  await expect(cast.getByRole("button", { name: new RegExp(`^${longhand.name}\\b`, "u") })).toHaveCount(0);
  const before = await animatedCount(page);
  const taps = tapCounter();
  await taps.tap(hire.getByRole("button", { name: `Add ${longhand.name}`, exact: true }));
  await expect(hire.getByText("Added", { exact: true })).toBeVisible();
  // Hired into the home and brought into this room, where the figure steps in (arrivals.js), with that one tap.
  await expect.poll(async () => (await hired()).length).toBe(1);
  await expect.poll(inRoom).toContain(String((await hired())[0]));
  await expect(cast.getByRole("button", { name: new RegExp(`^${longhand.name}\\b`, "u") })).toBeVisible();
  await expect.poll(async () => (await animatedWhereSince(page, before)).filter((move) => move.startsWith("li.mb-scene__member")), { message: "the figure stepping in" }).not.toEqual([]);
  expect(taps.taps, "a bot hired into the room from the card").toBe(1);
});

test("a phone-only day: the apps' bubbles in reach and folding while she types, a peek at the bottom edge, the picture dragged sideways settling back, Notifications from the pocket, and a stacked card's back chip (J14)", async () => {
  const { page } = shared;
  await page.setViewportSize(PHONE);
  await openHome(page);
  // 08:00, one-handed: the apps sit in the thumb zone, the bottom half, each at least 44 px.
  const apps = page.getByRole("navigation", { name: "Your apps" });
  const center = apps.getByRole("button", { name: "More apps: BotApp Center", exact: true });
  await expect(center).toBeVisible();
  const reach = await standing(center);
  expect(reach.top >= PHONE.height / 2 && reach.width >= 44 && reach.height >= 44, `BotApp Center's bubble ${JSON.stringify(reach)}`).toBe(true);
  // 12:00, typing: the bubbles fold into one, never covering the field.
  await shell.composer(page).click();
  const folded = page.getByTestId("app-bubbles-folded");
  await expect(folded).toBeVisible();
  const field = await standing(shell.composer(page));
  const fold = await standing(folded);
  expect(fold.bottom <= field.top || fold.top >= field.bottom || fold.right <= field.left || fold.left >= field.right, `the folded bubble ${JSON.stringify(fold)} beside the field ${JSON.stringify(field)}`).toBe(true);
  await shell.composer(page).blur();

  // A drawn thing's peek docks to the bottom edge on a phone. (Opened from the keyboard: at this width a figure of the
  // cast stands over the cabinet's middle, which a finger can't reach.)
  await openRoom(page, "launch");
  await settled(page.locator(".mb-amazing"));
  await page.getByRole("button", { name: "Filing cabinet: this room's files", exact: true }).focus();
  await page.keyboard.press("Enter");
  const peek = page.getByRole("dialog", { name: "Files", exact: true });
  await expect(peek).toBeVisible();
  await settled(peek);
  const docked = await standing(peek);
  expect(docked.inView && docked.bottom >= PHONE.height - 24, `the peek ${JSON.stringify(docked)} at the bottom edge`).toBe(true);
  await page.keyboard.press("Escape");
  await expect(peek).toHaveCount(0);

  // 18:00: the room's picture dragged sideways, and back in the middle eight seconds later.
  // (Dragged with the page's pointer: a finger made up by the test has no pointer the scene can capture.)
  const world = page.locator(".mb-scene__pan").first();
  const scene = page.locator(".mb-scene").first();
  const at = await middleOf(scene);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 40, at.y);
  await page.mouse.move(at.x + 120, at.y);
  await page.mouse.up();
  await expect(world).toHaveAttribute("style", /translateX\(\d+(\.\d+)?px\)/u);
  await page.clock.fastForward(SETTLES_MS);
  await expect(world).not.toHaveAttribute("style", /translateX\((?!0px)/u);

  // 22:00: Notifications from the pocket, two taps.
  await page.getByRole("button", { name: "Back to Mercbot", exact: true }).click();
  await inMercbotsChat(page);
  // His flight home played out first (his chat now draws as it lands): mid-flight the tap lands on his computer instead.
  await expect(page.locator("header.mb-amazing")).not.toHaveClass(/mb-amazing--room/u);
  await settled(page.locator("header.mb-amazing"));
  const taps = tapCounter();
  await taps.tap(mercbot(page), { moving: true });
  await taps.tap(menuItem(page, "Notifications"));
  await expect(card(page, "Notifications")).toBeVisible();
  expect(taps.taps, "Notifications, from Mercbot's chat").toBe(2);
  await page.keyboard.press("Escape");
  await expect(card(page, "Notifications")).toHaveCount(0);

  // A stacked card shows its parent's title as a back chip, which goes back to it.
  await tapMoving(mercbot(page));
  await menuItem(page, "Settings").click();
  await card(page, "Settings").getByRole("button", { name: "General", exact: true }).click();
  const back = card(page, "General").getByRole("button", { name: "Back to Settings", exact: true });
  await expect(back).toBeVisible();
  await back.click();
  await expect(card(page, "General")).toHaveCount(0);
  await expect(card(page, "Settings")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card(page, "Settings")).toHaveCount(0);
});

/** Go to a room's card, from the doors' All rooms. */
async function goToARoom(page: Page) {
  await page.getByRole("navigation", { name: "Your rooms" }).getByRole("button", { name: "All rooms", exact: true }).click();
  const picker = card(page, "Go to a room");
  await expect(picker).toBeVisible();
  return picker;
}
/** A room's row as the server has it, for the person. */
const roomNow = async (room: keyof typeof ROOMS) => (await (await homeApi(shared.page, shared.home.path)).get(`/chats/${shared.rooms[room]}`)).chat;

test("arranging rooms: a room's tile held in Go to a room opens its menu, Add to favourites pins it and Put away puts it away (item 44)", async () => {
  const { page } = shared;
  await page.setViewportSize(PHONE);
  await openHome(page);
  const picker = await goToARoom(page);
  const accounts = picker.getByRole("button", { name: `Go to ${ROOMS.accounts}`, exact: true });
  const at = await middleOf(accounts);
  await finger(page, accounts, { x: at.x, y: at.y, holdMs: HELD_MS });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Add to favourites" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Add to favourites" }).click();
  await expect.poll(async () => (await roomNow("accounts")).place.pinPosition).not.toBeNull();
  // The card stays open; the room's menu now offers taking it out of favourites.
  await expect(picker).toBeVisible();
  await finger(page, accounts, { x: at.x, y: at.y, holdMs: HELD_MS });
  await expect(menu.getByRole("menuitem", { name: "Take out of favourites" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Put away" }).click();
  await expect.poll(async () => (await roomNow("accounts")).place.hidden).toBe(true);
  // Put away, it's in the card's Put away, with Show again, and the snackbar says so in amazing mode's words, with Undo.
  const putAway = picker.getByRole("region", { name: "Put away" });
  await expect(putAway.getByText(ROOMS.accounts, { exact: true })).toBeVisible();
  await expect(putAway.getByRole("button", { name: "Show again" })).toBeVisible();
  const said = page.getByText(`${ROOMS.accounts} is put away: it's under Put away in Go to a room.`, { exact: true });
  await expect(said).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await roomNow("accounts")).place.hidden).toBe(false);
  await expect(picker.getByRole("button", { name: `Go to ${ROOMS.accounts}`, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
});

test("a message's touch: swiped right it's answered, held it opens its menu, and neither from the screen's edge nor with a mouse (item 44)", async () => {
  const { page, bensWord } = shared;
  await page.setViewportSize(PHONE);
  await openRoom(page, "launch");
  // The message's bubble, where a finger lands (its message follows the finger).
  const said = page.locator(`[data-message-id="${bensWord}"] .mb-bubble`);
  await expect(said).toContainText("The cake is ordered for Friday.");
  const replying = page.getByRole("group", { name: "Replying to" });
  const at = await middleOf(said);
  const from = Math.max(at.left + 24, 40);
  // From the screen's edge (within 16 px), the edge swipe's: nothing.
  await finger(page, said, { x: 8, y: at.y, moves: [[30, at.y], [90, at.y]] });
  await expect(replying).toHaveCount(0);
  // A mouse dragged the same way: nothing (touch only).
  await said.dispatchEvent("pointerdown", { pointerType: "mouse", clientX: from, clientY: at.y, bubbles: true, button: 0, buttons: 1 });
  await said.dispatchEvent("pointermove", { pointerType: "mouse", clientX: from + 80, clientY: at.y, bubbles: true, buttons: 1 });
  await said.dispatchEvent("pointerup", { pointerType: "mouse", clientX: from + 80, clientY: at.y, bubbles: true });
  await expect(replying).toHaveCount(0);
  // A finger, swiped right: Reply, Ben's words quoted over the field.
  await finger(page, said, { x: from, y: at.y, moves: [[from + 20, at.y], [from + 70, at.y]] });
  await expect(replying).toContainText("The cake is ordered for Friday.");
  await replying.getByRole("button", { name: "Stop replying" }).click();
  await expect(replying).toHaveCount(0);
  // Held still: its menu.
  await finger(page, said, { x: from, y: at.y, holdMs: HELD_MS });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Reply" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

for (const size of SIZES) {
  test(`at ${size.width} by ${size.height}: Go to a room's tiles and their More, and the Hire card's Add, at least 44 px and on the screen`, async () => {
    const { page } = shared;
    await page.setViewportSize(size);
    await openHome(page);
    const picker = await goToARoom(page);
    await settled(picker);
    const wrong: Record<string, unknown> = {};
    for (const [name, target] of Object.entries({
      tile: picker.getByRole("button", { name: `Go to ${ROOMS.launch}`, exact: true }),
      more: picker.getByRole("button", { name: `More for ${ROOMS.launch}`, exact: true })
    })) {
      // Reached from the keyboard: focused, the chat scrolls it clear of the box and the apps' row.
      await target.focus();
      const at = await standing(target, { down: 0.2 });
      if (!at.inView || !at.onTop || at.width < 44 || at.height < 44) wrong[name] = at;
    }
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
    const add = (await hireCardAsked(page, `proposals at ${size.width}`)).getByRole("button", { name: "Add Quotewright", exact: true });
    await expect(add).toBeVisible();
    // Reached from the keyboard: focused, the chat scrolls it clear of the box and the apps' row.
    await add.focus();
    const button = await standing(add);
    if (!button.inView || !button.onTop || button.width < 44 || button.height < 44) wrong.add = button;
    expect(wrong, "where they stand").toEqual({});
  });
}

test("from the keyboard alone: a room tile's More opens its menu, the arrows and Enter add it to favourites", async () => {
  const { page } = shared;
  await page.setViewportSize(COMPUTER);
  await openHome(page);
  const picker = await goToARoom(page);
  const more = picker.getByRole("button", { name: `More for ${ROOMS.launch}`, exact: true });
  for (let presses = 1; !(await more.evaluate((element) => element === document.activeElement)); presses += 1) {
    if (presses > 40) throw new Error("40 presses of Tab never reached the room's More");
    await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Enter");
  const favourite = page.getByRole("menu").getByRole("menuitem", { name: /favourites$/u }).first();
  await expect(favourite).toBeVisible();
  // Launch party is never a favourite before this test: its menu offers to add it.
  await expect(favourite).toHaveText("Add to favourites");
  for (let presses = 1; !(await favourite.evaluate((element) => element === document.activeElement)); presses += 1) {
    if (presses > 10) throw new Error("10 presses of the down arrow never reached the favourites item");
    await page.keyboard.press("ArrowDown");
  }
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await roomNow("launch")).place.pinPosition !== null, "Launch party is a favourite").toBe(true);
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
});

test("with reduced motion: Go to a room comes in as a fade, never a move", async ({ browser }) => {
  const context = await browser.newContext({ viewport: PHONE, reducedMotion: "reduce" });
  try {
    await amazingDevice(context);
    const page = await context.newPage();
    await page.goto(shared.home.path);
    await inMercbotsChat(page);
    const before = await animatedCount(page);
    await goToARoom(page);
    const moves = await animatedWhereSince(page, before);
    expect(moves.filter((move) => !/: opacity$/u.test(move)), "its moves that change more than opacity").toEqual([]);
  } finally {
    await context.close();
  }
});

test("15:00, a photo from the composer: Take a photo, the camera's card, and the photo sent with her words (J14)", async ({ browser }) => {
  const context = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true, permissions: ["camera"] });
  try {
    await amazingDevice(context);
    const page = await context.newPage();
    await page.goto(shared.home.path);
    await inMercbotsChat(page);
    const taps = tapCounter();
    await taps.tap(page.getByRole("button", { name: "Add files and more", exact: true }));
    await taps.tap(page.getByRole("menuitem", { name: "Take a photo" }));
    const camera = card(page, "Take a photo");
    const view = camera.getByLabel("Camera view");
    await expect(view).toBeVisible();
    await expect.poll(() => view.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBeGreaterThan(0);
    await taps.tap(camera.getByRole("button", { name: "Take photo", exact: true }));
    await expect(camera).toHaveCount(0);
    const words = "Add this to Orders";
    await taps.send(shell.composer(page), words);
    expect(taps.taps, "a photo sent with her words").toBe(4);
    await expect.poll(async () => {
      const sent = await shared.knex("messages").where({ conversation_id: shared.ownChat, author_user_id: shared.me.id }).orderBy("id", "desc").first();
      return sent ? [sent.body.text, (sent.body.attachments || []).length] : null;
    }).toEqual([words, 1]);
  } finally {
    await context.close();
  }
});
