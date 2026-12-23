import type { Knex } from "knex";
import { COMPUTER, SIZES, amazingDevice, landedOn, noted, rangFor, settled, standing, tapCounter } from "./amazing";
import { expectAxeContrast } from "./axe";
import { connectTestDb, expect, guardedSharedPage, homeWithBen, makeChat, seedMessage, shell, test, type Page } from "./harness";

// Amazing mode's Milestone 2 walked in a real browser (plan item 21; amazing-journeys.md J5, J6, J14's alerts and J15):
// someone writes to the person from another room, a bot needs their OK while they're elsewhere, and coming back after a
// week. Each journey runs once at a computer's size, counting the taps (clicks) it takes as the journeys count them; the
// checks that depend on the screen then run again on the same page at the plan's four sizes (where a call stands, how
// big its buttons are, a phone's strip swiped up), once from the keyboard alone (Alt+G answers the newest call, which is
// said in a polite live region, and the landing takes the focus) and once with reduced motion (a call fades in and
// never wiggles, a landing is a still outline), with axe's contrast check of a call in light and dark.
//
// Someone else writing is the test's own doing: the person's home has Ben Rossi in it, who can't sign in to this copy,
// so his message (or Chef's card) is written to the test database as the server writes one, with the person's place in
// the room marked as it marks it (unread, and "@" for a mention, D-114), then told to the person's pages as the server
// tells them (the "bots" notice of new messages). Nothing here reaches an AI: no bot is asked anything. The stand-in model
// (tools/standInModel.mjs) can't play either: Ben is a person, and Chef's card waits on work of his own begun while she
// was elsewhere, which the stand-in only starts when the person herself asks in that room.
//
// One home of the file's own (harness.ts homeWithBen: Ben Rossi a member, the owner's bot Chef, Mercbot its main bot),
// with three rooms: "Launch party" (Ben and Chef), "Accounts" (Chef) and "Garden club" (Ben), made once for the file and
// removed after it. The device is in amazing mode (shellPreferences.js, this device's localStorage), past its first
// visits, and seen just now (no While you were away) unless a test says it was away.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/amazing-journeys-m2.spec.ts

/** J5's and J6's taps (amazing-journeys.md): Go there, the answer (sending, or the card's button), and back. */
const J5 = { go: 1, send: 1, back: 1 };
const J6 = { go: 1, ok: 1, back: 1 };
/** J15's: one a room to go, one to come back, one to clear the rest. */
const J15 = { go: 1, back: 1, clear: 1 };
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const ROOMS = { launch: "Launch party", accounts: "Accounts", garden: "Garden club" } as const;

type Shared = {
  knex: Knex;
  home: Awaited<ReturnType<typeof homeWithBen>>;
  me: { id: string; name: string };
  rooms: Record<keyof typeof ROOMS, string>;
  page: Page;
};
let shared: Shared;
// The API guard on the shared page (harness.ts guardedSharedPage), checked after each test.
let guard: Awaited<ReturnType<typeof guardedSharedPage>> | undefined;

/** The calls on the page, and one by its room. */
const calls = (page: Page) => page.getByRole("region", { name: "Calls from other rooms" });
const callOf = (page: Page, chatId: string) => calls(page).locator(`[data-call="${chatId}"]`);
/** A message on the page, by its id. */
const message = (page: Page, id: string) => page.locator(`[data-message-id="${id}"]`);
/** The room's name sign, which says the room is open (MercbotRoomScene.vue). */
const sign = (page: Page, title: string) => page.getByRole("button", { name: `${title}: the room's card`, exact: true });
/** The header's way back to Mercbot (MercbotAmazingHeader.vue). */
const backToMercbot = (page: Page) => page.getByRole("button", { name: "Back to Mercbot", exact: true });
/** A door in the row under Mercbot, by its room's name and marks. */
const door = (page: Page, name: string | RegExp) => page.getByRole("navigation", { name: "Your rooms" }).getByRole("button", { name });

/** Mercbot's own chat open, once it shows. */
async function inMercbotsChat(page: Page) {
  await expect(shell.chat(page, "Mercbot")).toBeVisible();
  await expect(shell.composer(page)).toHaveAccessibleName("Message Mercbot");
}

/** The person's place in a room, as the server marks it for news: unread, and since when they were mentioned. */
const markPlace = (chatId: string, { mentioned = false } = {}) => shared.knex("chat_people")
  .where({ conversation_id: chatId, user_id: shared.me.id })
  .update({ unread: true, ...(mentioned ? { mentioned_at: shared.knex.fn.now() } : {}) });
/** The person's pages told of a room's new messages, as the server tells them (notices.js, topic "bots"). */
const tell = (chatId: string) => shared.knex.raw("select pg_notify('mercbot_notices', ?)", [JSON.stringify({ topic: "bots", key: shared.me.id, event: { type: "messages", chatId } })]);

/** Ben writes in a room, mentioning the person when `mention` says so; told to the page unless `quietly`. Its id. */
async function benWrites(chatId: string, text: string, { mention = true, quietly = false } = {}) {
  const { home, me, knex } = shared;
  const body = mention
    ? { text: `<@person:${me.id}> ${text}`, mentions: [], mentionedPeople: [{ id: me.id, name: me.name }] }
    : { text };
  const id = await seedMessage(knex, { homeId: home.homeId, chatId, userId: home.ben, body });
  await markPlace(chatId, { mentioned: mention });
  if (!quietly) await tell(chatId);
  return id;
}

/** Chef asks the person's OK in a room (an approval card for them alone, botTools.js askFirst's shape). Its id. */
async function chefAsks(chatId: string, question: string, { quietly = false } = {}) {
  const { home, me, knex } = shared;
  const id = await seedMessage(knex, {
    homeId: home.homeId, chatId, kind: "choice", botId: home.chef,
    body: { purpose: "approval", question, options: ["Go ahead", "Don't do it"], multi: false, chosen: null, action: { id: "e2e-nothing", args: {} }, for: { id: me.id, name: me.name } }
  });
  await markPlace(chatId);
  if (!quietly) await tell(chatId);
  return id;
}

/** Every room read: none waits for the person (a test's news is its own). */
const allRead = () => shared.knex("chat_people").whereIn("conversation_id", Object.values(shared.rooms)).where({ user_id: shared.me.id })
  .update({ unread: false, mentioned_at: null });

/** The page opened on Mercbot's own chat, once it shows. */
async function openHome(page: Page) {
  // News told before the page's stream is open is caught up as it connects, without ringing (a reconnect now resumes
  // quietly, useChatEvents onConnected): so the page's list, then its stream's catch-up list, are read before any news.
  let lists = 0;
  const listed = (response: { url: () => string }) => { if (/\/chats\?hidden=1$/u.test(response.url())) lists += 1; };
  page.on("response", listed);
  await page.goto(shared.home.path);
  await inMercbotsChat(page);
  await expect.poll(() => lists, { message: "the page's list and its stream's catch-up read" }).toBeGreaterThanOrEqual(2);
  page.off("response", listed);
}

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
    accounts: String((await makeChat(page, { title: ROOMS.accounts, bots: [home.chef] }, home.path)).id),
    garden: String((await makeChat(page, { title: ROOMS.garden, people: [home.ben] }, home.path)).id)
  };
  shared = { knex, home, me: { id: home.owner, name: String(owner.display_name) }, rooms, page };
  await allRead();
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

test("someone writes from another room: the call waits while she types, rings once she's done, Go there lands on the message, and the way back keeps her draft (J5)", async () => {
  const { page, rooms } = shared;
  await page.setViewportSize(COMPUTER);
  await inMercbotsChat(page);
  // She is halfway through a sentence to Mercbot when Ben writes: the call is a quiet pill that never rings and never
  // takes the focus from her.
  const draft = "Flour prices this week are";
  const composer = shell.composer(page);
  await composer.click();
  await composer.fill(draft);
  const asked = await benWrites(rooms.launch, "can you check the date?");
  const call = callOf(page, rooms.launch);
  await expect(call.getByRole("button", { name: `Go to ${ROOMS.launch}: Ben Rossi, in ${ROOMS.launch}: @${shared.me.name} can you check the date?`, exact: true })).toBeVisible();
  await expect(composer).toBeFocused();
  expect(await rangFor(page, rooms.launch), "rings while she types").toBe(0);
  // She finishes her sentence (the composer let go): the call shows whole, Go there and Not now, still without ringing.
  await composer.blur();
  await expect(call.getByRole("button", { name: "Go there", exact: true })).toBeVisible();
  await expect(call).toContainText(`Ben Rossi, in ${ROOMS.launch}: @${shared.me.name} can you check the date?`);
  expect(await rangFor(page, rooms.launch), "doesn't ring once she's done either").toBe(0);

  // Another room's news heard while she isn't typing rings, once.
  await benWrites(rooms.garden, "are you coming on Sunday?");
  await expect(callOf(page, rooms.garden).getByRole("button", { name: "Go there", exact: true })).toBeVisible();
  await expect.poll(() => rangFor(page, rooms.garden), { message: "the garden club's call rang" }).toBe(1);
  // She doesn't want it now: Not now folds it into a mark on Garden club's door, which comes first in the row.
  await callOf(page, rooms.garden).getByRole("button", { name: `Not now: ${ROOMS.garden}`, exact: true }).click();
  await expect(callOf(page, rooms.garden)).toHaveCount(0);
  // (Launch party, still calling, keeps the first door: a call outranks a mark, doorRow.js.)
  await expect(door(page, `Door to ${ROOMS.garden}, 1 mention`)).toBeVisible();

  const taps = tapCounter();
  await taps.tap(call.getByRole("button", { name: "Go there", exact: true }));
  await expect(sign(page, ROOMS.launch)).toBeVisible();
  // Landed on Ben's message: it has the focus, and glowed once.
  await expect(message(page, asked)).toBeFocused();
  await expect.poll(() => landedOn(page, asked)).toEqual(["mb-landed"]);
  await expect(callOf(page, rooms.launch)).toHaveCount(0);
  expect(taps.taps, "to Launch party").toBe(J5.go);

  const answer = "Yes, Friday works.";
  await taps.send(shell.composer(page), answer);
  await expect(shell.chat(page, ROOMS.launch)).toContainText(answer);
  await expect.poll(async () => (await shared.knex("messages").where({ conversation_id: rooms.launch, author_user_id: shared.me.id }).orderBy("id", "desc").first())?.body.text).toBe(answer);

  await taps.tap(backToMercbot(page));
  await inMercbotsChat(page);
  await expect(shell.composer(page)).toHaveValue(draft);
  expect(taps.taps, "J5, there and back with an answer").toBe(J5.go + J5.send + J5.back);
  // The garden club still waits for her, its door marked, its message unseen.
  await expect(door(page, `Door to ${ROOMS.garden}, 1 mention`)).toBeVisible();
  await shell.composer(page).fill("");
});

test("a bot needs her OK in another room: the call says so and never offers the OK itself; Go there lands on the card, and its Go ahead is the second tap (J6)", async () => {
  const { page, rooms } = shared;
  await page.setViewportSize(COMPUTER);
  await allRead();
  await openHome(page);
  const card = await chefAsks(rooms.accounts, "Send Acme the payment reminder?");
  const call = callOf(page, rooms.accounts);
  await expect(call).toContainText("Chef needs your OK: Send Acme the payment reminder?");
  // The call offers going there and Not now, never the card's own answer (J6: she always sees what she approves).
  await expect(call.getByRole("button")).toHaveText(["Go there", ""]);
  await expect.poll(() => rangFor(page, rooms.accounts)).toBe(1);

  const taps = tapCounter();
  await taps.tap(call.getByRole("button", { name: "Go there", exact: true }));
  await expect(sign(page, ROOMS.accounts)).toBeVisible();
  await expect(message(page, card)).toBeFocused();
  await expect.poll(() => landedOn(page, card)).toEqual(["mb-landed"]);
  await taps.tap(message(page, card).getByRole("button", { name: /Go ahead$/u }));
  await expect.poll(async () => (await shared.knex("messages").where({ id: card }).first()).body.chosen).toBe("Go ahead");
  await taps.tap(backToMercbot(page));
  await inMercbotsChat(page);
  expect(taps.taps, "J6, the card answered and back").toBe(J6.go + J6.ok + J6.back);
});

test("a tapped notification opens straight on the room, lands on what waits there, and Back goes to Mercbot's chat (J6, J14)", async () => {
  const { page, rooms } = shared;
  await page.setViewportSize(COMPUTER);
  await allRead();
  const card = await chefAsks(rooms.accounts, "Pay the flour invoice today?", { quietly: true });
  // A notification's address is the room's (push's tap opens it); the page opened there is a deep entry.
  await page.goto(`${shared.home.path}?chat=${rooms.accounts}`);
  await expect(sign(page, ROOMS.accounts)).toBeVisible();
  await expect(message(page, card)).toBeFocused();
  // The platform's Back (a phone's, the browser's) goes to what a deep entry put behind the room, Mercbot's chat
  // (layerStack.js seedDeepEntry), not off the page. Escape closes only what is open over the room (layerStack.js).
  await page.goBack();
  await inMercbotsChat(page);
});

test("news there on load and after coming back to the page shows its calls without ringing (plan item 17, plan-review gap 4)", async () => {
  const { page, rooms } = shared;
  await page.setViewportSize(COMPUTER);
  await allRead();
  await benWrites(rooms.launch, "the cake is ordered", { quietly: true });
  // The page's list, then its stream's catch-up list (useChatEvents.js catchUpAll): both read before it comes back (openHome).
  await openHome(page);
  await expect(callOf(page, rooms.launch).getByRole("button", { name: "Go there", exact: true })).toBeVisible();
  expect(await rangFor(page, rooms.launch), "a call from news there on load").toBe(0);
  // The page comes back in sight (a phone unlocked, a tab chosen again): the next news it reads is caught up, not live.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await benWrites(rooms.garden, "the shed key is under the pot");
  await expect(callOf(page, rooms.garden).getByRole("button", { name: "Go there", exact: true })).toBeVisible();
  expect(await rangFor(page, rooms.garden), "a call from news read on coming back").toBe(0);
});

test("coming back after a week: While you were away lists the rooms waiting, each a tap there and a tap back, and Mark all seen clears the rest (J15, J14)", async ({ browser }) => {
  const { rooms } = shared;
  await allRead();
  await benWrites(rooms.launch, "can you check the date?", { quietly: true });
  await chefAsks(rooms.accounts, "Send Acme the payment reminder?", { quietly: true });
  await benWrites(rooms.garden, "the shed key is under the pot", { mention: false, quietly: true });
  const context = await browser.newContext({ viewport: COMPUTER });
  try {
    await amazingDevice(context, { away: WEEK_MS });
    const page = await context.newPage();
    // The page's clock is the test's to move (Mercbot dozing off again), running as usual otherwise.
    await page.clock.install();
    await page.goto(shared.home.path);
    const away = page.getByRole("dialog", { name: "While you were away" }).or(page.getByRole("region", { name: "While you were away" }));
    await expect(away).toBeVisible();
    // Back after a week, Mercbot is found asleep (eyes closed, a "z"); the first touch wakes him with a stretch (J15).
    const header = page.locator("header.mb-amazing");
    await expect(header).toHaveClass(/\bmb-amazing--asleep\b/u);
    await expect(header.locator(".mb-amazing__z")).toHaveText("z");
    await page.locator("body").dispatchEvent("pointerdown", { pointerType: "touch", bubbles: true });
    await expect(header).not.toHaveClass(/\bmb-amazing--asleep\b/u);
    await expect(header.locator(".mb-amazing__move--stretch")).toHaveCount(1);
    // Left alone again, he dozes off 30 seconds later (P17): once, not at some later multiple of it.
    await page.clock.fastForward(31_000);
    await expect(header).toHaveClass(/\bmb-amazing--asleep\b/u);
    await page.locator("body").dispatchEvent("pointerdown", { pointerType: "touch", bubbles: true });
    await expect(header).not.toHaveClass(/\bmb-amazing--asleep\b/u);
    // A row a room, the card waiting for her first, then the mention, then plain news.
    const rows = away.getByRole("listitem").getByRole("button");
    await expect(rows).toHaveText([
      new RegExp(`^${ROOMS.accounts}\\s*Chef needs your OK: Send Acme the payment reminder\\?$`, "u"),
      new RegExp(`^${ROOMS.launch}\\s*1 mention · Ben Rossi, in ${ROOMS.launch}: @${shared.me.name} can you check the date\\?$`, "u"),
      new RegExp(`^${ROOMS.garden}\\s*Ben Rossi, in ${ROOMS.garden}: the shed key is under the pot$`, "u")
    ]);
    // The calls for what was there on load show without ringing.
    expect((await noted(page)).filter(({ what }) => what === "mb-room-call--ringing"), "rings on coming back").toEqual([]);

    const taps = tapCounter();
    await taps.tap(rows.filter({ hasText: ROOMS.launch }));
    await expect(sign(page, ROOMS.launch)).toBeVisible();
    await taps.tap(backToMercbot(page));
    // Back in Mercbot's chat, the card again, without the room she visited.
    await expect(away).toBeVisible();
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: ROOMS.launch })).toHaveCount(0);
    expect(taps.taps, "one room, there and back").toBe(J15.go + J15.back);
    await taps.tap(away.getByRole("button", { name: "Mark all seen", exact: true }));
    await expect(away).toHaveCount(0);
    expect(taps.taps, "J15").toBe(J15.go + J15.back + J15.clear);
    // Seen on every device: the server has every room read.
    await expect.poll(async () => (await shared.knex("chat_people").whereIn("conversation_id", Object.values(rooms)).where({ user_id: shared.me.id, unread: true })).length).toBe(0);
    // The card that waits for her answer still marks its door (a card stays until answered).
    await expect(door(page, new RegExp(`^Door to ${ROOMS.accounts}, waiting for you$`, "u"))).toBeVisible();
  } finally {
    await context.close();
  }
});

for (const size of SIZES) {
  test(`at ${size.width} by ${size.height}: a call stands wholly on the screen above the composer, its buttons at least 44 px${size.width < 600 ? ", a strip across the top that a swipe up puts away" : ""}`, async () => {
    const { page, rooms } = shared;
    await page.setViewportSize(size);
    await allRead();
    await openHome(page);
    await benWrites(rooms.launch, `a word at ${size.width}`);
    const call = callOf(page, rooms.launch);
    const go = call.getByRole("button", { name: "Go there", exact: true });
    await expect(go).toBeVisible();
    await settled(call);
    const wrong: Record<string, unknown> = {};
    const box = await standing(call);
    if (!box.inView) wrong.call = box;
    for (const [name, button] of Object.entries({ go, notNow: call.getByRole("button", { name: `Not now: ${ROOMS.launch}` }) })) {
      const at = await standing(button);
      if (!at.inView || !at.onTop || at.width < 44 || at.height < 44) wrong[name] = at;
    }
    // It never covers the composer (J5: it waits, never covering where she writes).
    const composer = await standing(shell.composer(page));
    if (box.bottom > composer.top && box.top < composer.bottom) wrong.coversComposer = { call: box, composer };
    if (size.width < 600 && (box.left > 8.5 || box.right < size.width - 8.5)) wrong.strip = box;
    // Nor anything the header holds (the menu, Mercbot, his doors): each stays a tap away while it shows.
    const header = page.locator("header.mb-amazing");
    for (const name of await header.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") || button.textContent?.trim() || ""))) {
      const at = await standing(header.getByRole("button", { name, exact: true }).first());
      if (at.under.includes("mb-room-call")) wrong[`covers ${name}`] = at;
    }
    expect(wrong, "the call's place").toEqual({});
    if (size.width < 600) {
      // A phone's strip: swiped up, it folds into its room's mark as Not now does.
      await call.evaluate((element) => {
        const at = element.getBoundingClientRect();
        const touch = (y: number) => new Touch({ identifier: 1, target: element, clientX: at.left + at.width / 2, clientY: y });
        element.dispatchEvent(new TouchEvent("touchstart", { changedTouches: [touch(at.bottom - 4)], touches: [touch(at.bottom - 4)], bubbles: true }));
        element.dispatchEvent(new TouchEvent("touchend", { changedTouches: [touch(at.bottom - 84)], touches: [], bubbles: true }));
      });
      await expect(call).toHaveCount(0);
      await expect(door(page, new RegExp(`^Door to ${ROOMS.launch}, 1 mention$`, "u"))).toBeVisible();
    } else {
      await call.getByRole("button", { name: `Not now: ${ROOMS.launch}` }).click();
      await expect(call).toHaveCount(0);
    }
  });
}

test("a call reads well in light and dark (axe's contrast check)", async () => {
  const { page, rooms } = shared;
  await page.setViewportSize(COMPUTER);
  await allRead();
  await openHome(page);
  await benWrites(rooms.launch, "the balloons are here");
  const call = callOf(page, rooms.launch);
  await expect(call.getByRole("button", { name: "Go there", exact: true })).toBeVisible();
  await page.mouse.move(-1, -1);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator(".v-application").first()).toHaveClass(new RegExp(`\\bv-theme--(?:[a-z]+-)*${colorScheme}\\b`, "u"));
    await expectAxeContrast(page, `a call, ${colorScheme}`, calls(page));
  }
  await page.emulateMedia({ colorScheme: "light" });
  await call.getByRole("button", { name: `Not now: ${ROOMS.launch}` }).click();
});

test("from the keyboard alone: the call is said in a polite live region, Alt+G goes there, and the focus lands on the message", async () => {
  const { page, rooms } = shared;
  await page.setViewportSize(COMPUTER);
  await allRead();
  await openHome(page);
  await page.locator("body").focus();
  const asked = await benWrites(rooms.launch, "where are the candles?");
  const live = page.locator("[aria-live='polite']").filter({ hasText: `${ROOMS.launch} is calling.` });
  await expect(live).toContainText(`${ROOMS.launch} is calling. Ben Rossi, in ${ROOMS.launch}: @${shared.me.name} where are the candles?`);
  // The call never takes the focus.
  await expect(callOf(page, rooms.launch).getByRole("button", { name: "Go there", exact: true })).not.toBeFocused();
  await page.keyboard.press("Alt+g");
  await expect(sign(page, ROOMS.launch)).toBeVisible();
  await expect(message(page, asked)).toBeFocused();
  await backToMercbot(page).focus();
  await page.keyboard.press("Enter");
  await inMercbotsChat(page);
});

test("with reduced motion: a call fades in and never wiggles, and a landing is a still outline", async ({ browser }) => {
  const { rooms } = shared;
  await allRead();
  const context = await browser.newContext({ viewport: COMPUTER, reducedMotion: "reduce" });
  try {
    await amazingDevice(context);
    const page = await context.newPage();
    await page.goto(shared.home.path);
    await inMercbotsChat(page);
    const asked = await benWrites(rooms.launch, "is the cake ready?");
    const call = callOf(page, rooms.launch);
    await expect(call.getByRole("button", { name: "Go there", exact: true })).toBeVisible();
    // Its only moves: the fade in (opacity), never the slide (transform) or the ring's wiggle.
    const moves = await call.evaluate((element) => [element, ...element.querySelectorAll("*")]
      .map((each) => getComputedStyle(each).animationName).filter((name) => name && name !== "none"));
    // A component's keyframes carry its style's scope (Vue: "<name>-<hash>").
    expect(moves.map((name) => name.replace(/-[0-9a-f]{8}$/u, "")), "its animations").toEqual(["mb-room-call-fade"]);
    await call.getByRole("button", { name: "Go there", exact: true }).click();
    await expect(message(page, asked)).toBeFocused();
    await expect.poll(() => landedOn(page, asked)).toEqual(["mb-landed--still"]);
  } finally {
    await context.close();
  }
});
