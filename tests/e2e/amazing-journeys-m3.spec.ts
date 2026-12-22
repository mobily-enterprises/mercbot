import type { Knex } from "knex";
import type { Locator } from "@playwright/test";
import { COMPUTER, SIZES, amazingDevice, animatedCount, animatedSince, landedOn, settled, standing, tapCounter } from "./amazing";
import { expectAxeContrast } from "./axe";
import { connectTestDb, expect, homeApi, homeWithBen, seedChat, seedMessage, shell, test, type Page } from "./harness";

// Amazing mode's Milestone 3 walked in a real browser (plan item 27; amazing-journeys.md J3, J4 and J7): making an app
// from "I need…" to published (Mercbot taking her to the Workshop, his question, the blueprint lighting up in the room's
// screen while he builds, the Workshop's door wearing its ring while she's away, "ready, have a look" calling her back,
// the draft's bubble arriving, the preview on the stage with Ask for changes, Publish and "keep it as a bubble"); using
// an app every day (its bubble grows it onto the stage and takes it back, keeping its place; dragged to the right edge it
// stays beside the chats as she moves around); and watching the computer (the screen slot at its fixed spot in a room,
// turned on from its peek, the live view growing from it on the stage (Make big) and shrinking back (Make small), a dark screen while it sleeps and "Can't show the
// screen" with Try again when its picture doesn't come). Each journey runs once (J3 on a phone, J4 and J7 at a
// computer's size, as the journeys tell them), counting the taps (clicks) it takes as the journeys count them; the checks
// that depend on the screen then run again on the same page at the plan's four sizes (the bubbles and the room's
// computer in reach, on top and at least 44 px; the stage filling the window, put away by its ×, or on a phone by a swipe
// down its bar), once from the keyboard alone (Tab to a bubble, Enter grows its app, Escape puts it away and gives the
// keyboard back to the bubble) and once with reduced motion (an app's stage fades in rather than grows).
//
// Tap counts are amazing-journeys.md's, written before the owner's 21 Dec decision that a drawn thing's first tap shows
// its peek and the second acts (plan item 28): the room's computer, drawn in its scene, takes one tap more here (PEEK),
// as amazing-journeys-m4.spec.ts counts it. On a phone the scene's own door is at the picture's edge, out of sight, so J3's
// way out of the Workshop is Mercbot's cloud at the top-left (one tap, as J3 counts the door).
//
// What only a model's turn or a bot's work does is the test's own doing, as the server does it (the test target's AI is
// the stand-in model, tools/standInModel.mjs, which builds nothing): Mercbot's go_to to the Workshop (his line and the
// "nudge" to the person's pages, placeTools.js), his question card, his run while he builds (agent_runs, and the
// "working" news), his to-do card ticking its steps off (update_todos's "todos" card, changed in place and told as news),
// and the draft he saves (the Customer orders template installed, then made a draft never published, with his
// "app_draft" card, as app_save_draft leaves one). The person's own sends reach the stand-in, whose replies say only that
// it is one. The room's computer is the test target's stand-in (MERCBOT_TEST_DESKTOPS=stand-in, standInDesktops.js):
// it wakes and sleeps but has no live screen, so its live picture is never drawn; what that leaves unproven is said in
// J7's test.
//
// One home of the file's own (harness.ts homeWithBen: Ben Rossi a member, the owner's bot Chef, Mercbot its main bot and
// Builder) with two rooms: "Workshop" (Private: the person and Mercbot) and "Accounts" (the person and Chef), made once
// for the file and removed after it. The device is in amazing mode and past its first visits (amazing.ts amazingDevice).
// Run with: vibe64-helper playwright suite mercbot-e2e tests/e2e/amazing-journeys-m3.spec.ts

/** The one tap a drawn thing's first use costs over the journeys' counts: its peek (plan item 28). */
const PEEK = 1;
/** J3's taps (amazing-journeys.md), from her request to the stage put away, one round of changes. */
const J3 = 10;
/** J4's: open the app and put it away (J13's open an app, close an app), its button asking a bot, the drag beside the chats, the call answered. */
const J4 = { open: 1, close: 1, ask: 1, dock: 1, go: 1 };
/** J7's: watch the computer, put it back (J13: watch the computer, 1). */
const J7 = { watch: 1, back: 1 };
const PHONE = { width: 390, height: 844 };
/** How long a peek shown lets the next tap on its thing act at once (tappables.js PEEK_RECENT_MS), and a moment more. */
const PEEK_FORGOTTEN_MS = 11_000;
/** How long the screen slot waits for an awake computer's picture (MercbotScreenSlot.vue FAILS_AFTER_MS), and a moment more. */
const PICTURE_GIVEN_UP_MS = 21_000;
/** How long Mercbot's chat rests after its last use before he's big again (MercbotAmazingHeader.vue RESTS_AFTER_MS), and a moment more. */
const RESTED_MS = 11_000;
/** The least a tap target takes each way (plan.md's ground rules). */
const TARGET_PX = 44;
const ROOMS = { workshop: "Workshop", accounts: "Accounts" } as const;
const APP = "Customer orders";
const STEPS = ["Orders table", "Customers table", "List screen", "Order form", "Due-soon board", "Tests"];
const REQUEST = "I need a tracker for my wholesale orders: who ordered what, when it's due, paid or not.";
const CHANGE = "Make overdue unpaid orders red, and add a phone number.";

type Shared = {
  knex: Knex;
  home: Awaited<ReturnType<typeof homeWithBen>>;
  me: string;
  mainBot: string;
  ownChat: string;
  rooms: Record<keyof typeof ROOMS, string>;
  seats: Record<keyof typeof ROOMS, string>;
  page: Page;
  app: { id: string; slug: string } | null;
};
let shared: Shared;

/** The room's name sign, which says the room is open (MercbotRoomScene.vue). */
const sign = (page: Page, title: string) => page.getByRole("button", { name: `${title}: the room's card`, exact: true });
const backToMercbot = (page: Page) => page.getByRole("button", { name: "Back to Mercbot", exact: true });
const doorRow = (page: Page) => page.getByRole("navigation", { name: "Your rooms" });
const peek = (page: Page, title: string) => page.getByRole("dialog", { name: title, exact: true });
/** The bubbles (MercbotAppBubbles.vue), and one by its app's name and marks. */
const bubbles = (page: Page) => page.getByRole("navigation", { name: "Your apps" });
const bubble = (page: Page, name: string | RegExp) => bubbles(page).getByRole("button", { name, exact: typeof name === "string" });
/**
 * The stage (MercbotStage.vue), by what's on it. An app on it has no stage bar: its own header, in its frame,
 * is the stage's one bar (the review's change: one bar, not two), with the app's name and its × (AppFrame.vue).
 */
const stage = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true })
  .filter({ has: page.getByRole("heading", { name: title, exact: true }).or(page.locator(`iframe[title="${title}"]`)) });
/** The app's own header on the stage, in its frame, and its ×, which puts the stage away (the app still open). */
const appHeader = (page: Page) => page.frameLocator(`iframe[title="${APP}"]`).locator("header.app-frame__bar");
const putAppAway = (page: Page) => appHeader(page).getByRole("button", { name: `Put ${APP} away`, exact: true });
const calls = (page: Page) => page.getByRole("region", { name: "Calls from other rooms" });
/** The room's computer, drawn around its screen slot (tappables.js "screen"), and the slot itself. */
const computer = (page: Page) => page.getByRole("button", { name: "Computer: watch it work, or take over", exact: true });
const slotOf = (page: Page, chatId: string) => page.locator(`.mb-scene .mb-screen-slot[data-chat="${chatId}"]`);

async function inMercbotsChat(page: Page) {
  await expect(shell.chat(page, "Mercbot")).toBeVisible();
  await expect(shell.composer(page)).toHaveAccessibleName("Message Mercbot");
}

async function inRoom(page: Page, title: string) {
  await expect(sign(page, title)).toBeVisible();
  await expect(shell.composer(page)).toHaveAccessibleName(`Message ${title}`);
}

/** Once what the page started (a flight, a room's way in, a stage growing) has played: only endless loops run. */
const settledDown = (page: Page) => expect.poll(() => page.evaluate(() => document.getAnimations()
  .filter((animation) => animation.playState === "running" && animation.effect?.getComputedTiming().endTime !== Infinity).length), { message: "the page's moves played" }).toBe(0);

/** The page's clock moved past a peek's 10 seconds, so a drawn thing's next tap peeks again (tappables.js). */
const forgetPeeks = (page: Page) => page.clock.fastForward(PEEK_FORGOTTEN_MS);

/** News for the person's own pages, as the server tells them (notices.js, topic "bots"). */
const tell = (event: object) => shared.knex.raw("select pg_notify('mercbot_notices', ?)", [JSON.stringify({ topic: "bots", key: shared.me, event })]);

/** Mercbot working in a room for the person, on `status`, as a running reply keeps its record and tells it; null stops. */
async function mercbotWorks(room: keyof typeof ROOMS, status: string | null) {
  const { knex, rooms, seats, mainBot, me } = shared;
  const chatId = rooms[room];
  const run = knex("agent_runs").where({ conversation_id: seats[room] });
  if (status === null) await run.del();
  else if (await run.clone().first("conversation_id")) await run.update({ doing: status, doing_at: knex.fn.now(), heartbeat_at: knex.fn.now() });
  else await knex("agent_runs").insert({ conversation_id: seats[room], bot_id: mainBot, user_id: me, started_at: knex.fn.now(), heartbeat_at: knex.fn.now(), doing: status, doing_at: knex.fn.now() });
  const at = new Date().toISOString();
  await tell({ type: "working", chatId, botId: mainBot, working: status !== null, forUserId: me, ...(status ? { status, at } : {}) });
}

/** Mercbot's to-do card in a room, as update_todos keeps it: `done` steps done and the next one doing. Its id. */
async function todos(room: keyof typeof ROOMS, done: number, id: string | null = null) {
  const { knex, home, rooms, mainBot } = shared;
  const body = { items: STEPS.map((text, at) => ({ text, status: at < done ? "done" : at === done ? "doing" : "todo" })) };
  const written = id
    ? (await knex("messages").where({ id }).update({ body }), id)
    : await seedMessage(knex, { homeId: home.homeId, chatId: rooms[room], kind: "todos", botId: mainBot, body });
  await tell({ type: "messages", chatId: rooms[room] });
  return String(written);
}

/**
 * The Builder's draft of the app saved again: a new version (its definition as `change` makes it), and his card for it in
 * the Workshop. The card's id.
 */
async function draftSaved(summary: string, change: (definition: Definition) => Definition = (definition) => definition) {
  const { knex, home, rooms, mainBot } = shared;
  const app = await knex("apps").where({ id: shared.app!.id }).first();
  const version = await knex("app_versions").where({ id: app.draft_version_id }).first("definition");
  const definition = change(typeof version.definition === "string" ? JSON.parse(version.definition) : version.definition);
  const [{ id: versionId }] = await knex("app_versions").insert({ app_id: app.id, workspace_id: home.homeId, definition: JSON.stringify(definition), summary }).returning("id");
  await knex("apps").where({ id: app.id }).update({ draft_version_id: versionId });
  const card = await seedMessage(knex, { homeId: home.homeId, chatId: rooms.workshop, kind: "app_draft", botId: mainBot, body: { slug: app.slug, name: APP, summary, versionId: String(versionId) } });
  await tell({ type: "messages", chatId: rooms.workshop });
  return String(card);
}

type Definition = { navigation: { items: object[] }; screens: Record<string, object> } & Record<string, unknown>;
/**
 * The orders still to chase, each with the button that asks Chef about its customer (an app's askBot, as "Ask Otto"), as
 * the app's checks want it: its place in the navigation in a word or two, a list with the button trailing each order, and
 * Chef named as a saved definition names a bot, by id.
 */
const CHASE = "To chase";
const ASK_CHEF = "Ask Chef about this customer";
const withChase = (definition: Definition): Definition => ({
  ...definition,
  navigation: { ...definition.navigation, items: [...definition.navigation.items, { screen: "chase", label: CHASE, icon: "person" }] },
  screens: {
    ...definition.screens,
    chase: {
      title: "Orders to chase",
      data: { orders: { from: "orders", sort: "number" } },
      content: [{
        type: "list", rows: "=data.orders", title: "=row.number", supporting: "=row.status",
        trailing: { button: { label: ASK_CHEF, icon: "done", do: [{ askBot: { bot: shared.home.chef, task: '="Find out about the customer of order " + row.number' } }] } },
        empty: "Nothing to chase."
      }]
    }
  }
});

async function reachable(target: Locator) {
  const at = await standing(target);
  return at.inView && at.onTop && at.width >= TARGET_PX && at.height >= TARGET_PX ? "" : JSON.stringify(at);
}

test.beforeAll(async ({ browser }) => {
  const knex = connectTestDb();
  const page = await browser.newPage({ viewport: PHONE });
  const home = await homeWithBen(page, knex, { people: 1, bots: 1 });
  const mainBot = String((await knex("bots").where({ workspace_id: home.homeId, is_main: true }).first("id")).id);
  const workshop = await seedChat(knex, { homeId: home.homeId, kind: "private", title: ROOMS.workshop, people: [home.owner], bots: [mainBot], madeBy: home.owner });
  const accounts = await seedChat(knex, { homeId: home.homeId, kind: "private", title: ROOMS.accounts, people: [home.owner], bots: [home.chef], madeBy: home.owner });
  shared = {
    knex, home, me: home.owner, mainBot, ownChat: "", page, app: null,
    rooms: { workshop: workshop.id, accounts: accounts.id },
    seats: { workshop: workshop.chatBotIds.get(mainBot)!, accounts: accounts.chatBotIds.get(home.chef)! }
  };
  await page.clock.install();
  await amazingDevice(page);
  await page.goto(home.path);
  await inMercbotsChat(page);
  shared.ownChat = String((await knex("conversations").where({ workspace_id: home.homeId, direct_bot_id: mainBot, direct_user_id: home.owner }).first("id")).id);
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
  await shared.page.close().catch(() => null);
  await shared.knex("agent_runs").whereIn("conversation_id", Object.values(shared.seats)).del();
  await shared.home.remove();
  await shared.knex.destroy();
});

// J3 makes the app the tests after it use (shared.app): they run in order, one after another, and a failure in one
// skips the rest rather than running them without the app.
test.describe("the app J3 makes, used", () => {
  test.describe.configure({ mode: "serial" });

  test("making an app: from \"I need…\" in Mercbot's chat to the Workshop, its blueprint lit, a call when it's ready, the preview changed in place, published and kept as a bubble (J3)", async () => {
    const { page, knex, home, rooms, mainBot, me } = shared;
    await page.setViewportSize(PHONE);
    const taps = tapCounter();

    // T1: she asks in Mercbot's chat, and looks up from the keyboard (the composer let go: Mercbot moves her only then).
    // His go_to takes her to the Workshop with no tap: his line stays in his chat, Stay here offered for a moment.
    await taps.send(shell.composer(page), REQUEST);
    await expect.poll(async () => (await knex("messages").where({ conversation_id: shared.ownChat, author_user_id: me }).orderBy("id", "desc").first("body"))?.body.text, { message: "her request sent" }).toBe(REQUEST);
    await shell.composer(page).blur();
    const open = { target: "chat", params: { chatId: rooms.workshop } };
    const line = `e2e-${Date.now().toString(36)}`;
    await seedMessage(knex, { homeId: home.homeId, chatId: shared.ownChat, kind: "event", botId: mainBot, body: { text: `Went to “${ROOMS.workshop}”`, detail: "", open, forUserId: me, line } });
    await tell({ type: "messages", chatId: shared.ownChat });
    await tell({ type: "nudge", chatId: shared.ownChat, open, line, homeId: home.homeId });
    await expect(page.getByRole("button", { name: "Stay here", exact: true })).toBeVisible();
    await inRoom(page, ROOMS.workshop);
    await settledDown(page);

    // T2: his one question, on a card.
    const question = await seedMessage(knex, {
      homeId: home.homeId, chatId: rooms.workshop, kind: "choice", botId: mainBot,
      body: { question: "Should customers see their own orders?", options: ["No, just us", "Yes, their own"], multi: false, chosen: null, for: { id: me, name: "" } }
    });
    await tell({ type: "messages", chatId: rooms.workshop });
    const card = page.locator(`[data-message-id="${question}"]`);
    await taps.tap(card.getByRole("button", { name: /No, just us$/u }));
    await expect.poll(async () => (await knex("messages").where({ id: question }).first("body")).body.chosen, { message: "her answer kept" }).toBe("No, just us");
    // The stand-in's reply to her answer comes and goes before his building is played.
    await expect.poll(async () => Number((await knex("messages").where({ conversation_id: rooms.workshop }).whereNotNull("author_bot_id").where("id", ">", Number(question)).count("* as n").first())!.n), { message: "Mercbot answered her answer" }).toBeGreaterThan(0);
    await expect(page.locator(".mb-scene .mb-screen-slot[data-work]")).toHaveCount(0);

    // While he builds, the room's screen shows the blueprint, its parts lit as the steps are done.
    await mercbotWorks("workshop", `Making the ${STEPS[0]}`);
    const list = await todos("workshop", 0);
    const blueprint = (page: Page) => slotOf(page, rooms.workshop).getByRole("img", { name: /^Blueprint: /u });
    await expect(blueprint(page)).toHaveAccessibleName("Blueprint: 0 of 6 steps done");
    await todos("workshop", 2, list);
    await expect(blueprint(page)).toHaveAccessibleName("Blueprint: 2 of 6 steps done");
    await expect(slotOf(page, rooms.workshop).locator("[data-step='done']")).toHaveCount(2);

    // T3: bored, she goes back to Mercbot (his cloud): the Workshop's door wears his progress ring.
    await settledDown(page);
    await taps.tap(backToMercbot(page));
    await inMercbotsChat(page);
    // A phone's band has no doors (by design), and she's back within his 10 s rest of her typing: the chat rests first.
    await settledDown(page);
    await page.clock.fastForward(RESTED_MS);
    await expect(page.locator("header.mb-amazing")).toHaveClass(/\bmb-amazing--big\b/u);
    const ring = doorRow(page).getByRole("button", { name: "Mercbot is working in Workshop: 2 of 6 steps done. Go there or stop", exact: true });
    await expect(ring).toBeVisible();
    await todos("workshop", 4, list);
    await expect(doorRow(page).getByRole("button", { name: "Mercbot is working in Workshop: 4 of 6 steps done. Go there or stop", exact: true })).toBeVisible();

    // He saves the draft (the template installed, then made a draft never published), and stops: ready, have a look.
    const { app } = await (await homeApi(page, home.path)).post("/apps-templates/orders/install", { sample: true });
    const installed = await knex("apps").where({ id: app.id }).first("live_version_id", "slug");
    // Made for her, as the Builder records it (plan item 18: only the drafts made for a person float as their bubbles).
    await knex("apps").where({ id: app.id }).update({ draft_version_id: installed.live_version_id, live_version_id: null, made_by_user_id: me });
    shared.app = { id: String(app.id), slug: installed.slug };
    await todos("workshop", STEPS.length, list);
    const draftCard = await draftSaved("Orders: who ordered what, when it's due, paid or not");
    await mercbotWorks("workshop", null);
    const call = calls(page).locator(`[data-call="${rooms.workshop}"]`);
    await expect(call).toContainText("Mercbot: ready, have a look!");

    // T4: Go there flies her back, landing on the draft; its dashed bubble arrives among her apps.
    await taps.tap(call.getByRole("button", { name: "Go there", exact: true }));
    await inRoom(page, ROOMS.workshop);
    const draft = page.getByRole("region", { name: `Draft of ${APP}`, exact: true });
    await expect(draft).toBeVisible();
    test.info().annotations.push({ type: "J3 landing", description: (await landedOn(page, draftCard)).join(", ") || "not landed on the draft card" });
    await expect(bubble(page, `${APP}, your draft`)).toBeVisible();

    // T5: Have a look grows the preview out of the card onto the stage, on practice data.
    await settledDown(page);
    const before = await animatedCount(page);
    await taps.tap(draft.getByRole("button", { name: "Have a look", exact: true }));
    const preview = page.getByRole("region", { name: `Preview of ${APP}`, exact: true });
    await expect(stage(page, APP)).toBeVisible();
    await expect(preview).toContainText("Practice data");
    expect([...new Set((await animatedSince(page, before)).flat())], "what the stage's coming out moved").toContain("transform");

    // T6: Ask for changes, in the stage: sent to the Builder in the Workshop; his next draft loads in place, one shimmer.
    await taps.send(preview.getByRole("textbox", { name: "Ask for changes" }), CHANGE);
    await expect.poll(async () => (await knex("messages").where({ conversation_id: rooms.workshop, author_user_id: me }).orderBy("id", "desc").first("body"))?.body.text, { message: "her change sent to the Builder" }).toBe(CHANGE);
    await expect(stage(page, APP)).toBeVisible();
    await expect(preview.getByRole("textbox", { name: "Ask for changes" })).toBeVisible();
    await draftSaved("Overdue unpaid orders in red; a phone number for each customer; orders to chase, each asking Chef", withChase);
    await expect(preview.getByRole("status")).toHaveText("Showing the newest draft");
    await expect(page.locator(".mb-preview__shimmer")).toHaveCount(1);

    // T7, T8: Publish, asked once more there; T9: kept as a bubble for everyone.
    await taps.tap(preview.getByRole("button", { name: "Publish", exact: true }));
    await taps.tap(preview.getByRole("group", { name: "Publish" }).getByRole("button", { name: "Publish", exact: true }));
    // Its first version was the template's own, published as it installed: this is its second.
    await expect(preview).toContainText("Published as version 2");
    await expect(bubble(page, new RegExp(`^${APP}(, open)?$`, "u"))).toBeVisible();
    await taps.tap(preview.getByRole("group", { name: "Keep it as a bubble" }).getByRole("button", { name: "Yes", exact: true }));
    await expect.poll(async () => (await (await homeApi(page, home.path)).get("/apps")).pins.map(String), { message: "the home's pins" }).toContain(shared.app.id);

    // T10: put away, the stage goes back into its bubble.
    await taps.tap(putAppAway(page));
    await expect(stage(page, APP)).toBeHidden();
    await expect(bubble(page, new RegExp(`^${APP}`, "u"))).toBeVisible();
    const published = await knex("apps").where({ id: shared.app.id }).first("live_version_id", "draft_version_id");
    expect([published.live_version_id === null, published.draft_version_id]).toEqual([false, null]);
    expect(taps.taps, "from \"I need…\" to published, one round of changes").toBe(J3);
  });

  test("using an app every day: its bubble grows it onto the stage in one tap, and one tap puts it back (J4)", async () => {
    const { page } = shared;
    await page.setViewportSize(COMPUTER);
    if (await backToMercbot(page).isVisible()) await backToMercbot(page).click();
    await inMercbotsChat(page);
    await settledDown(page);
    const taps = tapCounter();
    const before = await animatedCount(page);
    await taps.tap(bubble(page, new RegExp(`^${APP}`, "u")));
    await expect(stage(page, APP)).toBeVisible();
    expect([...new Set((await animatedSince(page, before)).flat())], "what the stage's coming out moved").toContain("transform");
    await expect(bubble(page, new RegExp(`^${APP}, open`, "u"))).toHaveAttribute("aria-current", "page");
    expect(taps.taps, "open the app").toBe(J4.open);
    await settled(stage(page, APP));
    await taps.tap(putAppAway(page));
    await expect(stage(page, APP)).toBeHidden();
    expect(taps.taps, "open and close the app").toBe(J4.open + J4.close);
  });

  test("using an app every day: a button in the app asks Chef, the app dragged to the right edge stays beside the chats, and Chef's call takes her to his chat with it still there (J4)", async () => {
    const { page, knex, home, me } = shared;
    await page.setViewportSize(COMPUTER);
    if (await backToMercbot(page).isVisible()) await backToMercbot(page).click();
    await inMercbotsChat(page);
    await settledDown(page);
    const taps = tapCounter();
    await taps.tap(bubble(page, new RegExp(`^${APP}`, "u")));
    await expect(stage(page, APP)).toBeVisible();

    // T2: in the app, the orders to chase, and its button asking Chef about a customer: sent, to Chef's own chat.
    const app = page.frameLocator(`iframe[title="${APP}"]`);
    await app.getByRole("navigation").getByText(CHASE, { exact: true }).click();
    await taps.tap(app.getByRole("listitem").filter({ hasText: "1001" }).getByRole("button", { name: `${ASK_CHEF}: 1001`, exact: true }));
    await expect(app.getByRole("status").filter({ hasText: "Sent to Chef" })).toHaveText("Sent to Chef");
    const den = async () => (await knex("conversations").where({ workspace_id: home.homeId, direct_bot_id: home.chef, direct_user_id: me }).first("id"))?.id;
    await expect.poll(den, { message: "Chef's chat with her, where his task is" }).toBeTruthy();
    const denId = String(await den());

    // T3: she wants the chat beside it: the stage put away, its bubble dragged to the window's right edge.
    await taps.tap(putAppAway(page));
    await expect(stage(page, APP)).toBeHidden();
    await settledDown(page);
    const from = (await bubble(page, new RegExp(`^${APP}`, "u")).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    for (let step = 1; step <= 10; step += 1) await page.mouse.move(from.x + ((COMPUTER.width - 4 - from.x) * step) / 10, from.y + from.height / 2);
    await page.mouse.up();
    const beside = page.getByRole("complementary", { name: `${APP}, beside the chats`, exact: true });
    await expect(beside).toBeVisible();

    // T4: Chef, done, calls from his chat; Go there takes her there, the app still beside the chats.
    // His task's turn runs on the stand-in model (no real AI), so the call is waited for with the usual bound: the task's
    // whole turn, from the app's button to his call, is what that bound holds (the coordinator measures it in the run).
    const call = calls(page).locator(`[data-call="${denId}"]`);
    await expect(call).toContainText("Chef: ready, have a look!");
    await taps.tap(call.getByRole("button", { name: "Go there", exact: true }));
    await expect(shell.composer(page)).toHaveAccessibleName("Message Chef");
    await expect(beside).toBeVisible();
    // The drag counted as J4 counts it, one (the counter counts clicks); putting the stage away first is the one more.
    expect(taps.taps + J4.dock, "open it, ask Chef, keep it beside, answer his call (putting the stage away first)").toBe(J4.open + J4.ask + 1 + J4.dock + J4.go);
    await beside.getByRole("button", { name: "Back to the bar" }).click();
    await expect(beside).toHaveCount(0);
    // Back in Mercbot's chat for what follows (Chef's own chat has no cloud back to him: his menu has it).
    await page.goto(home.path);
    await inMercbotsChat(page);
  });

  for (const size of SIZES) {
    test(`at ${size.width} by ${size.height}: the bubbles and the room's computer in reach, the stage filling the window and put away by its × (on a phone, a swipe down)`, async () => {
      const { page } = shared;
      await page.setViewportSize(size);
      if (await backToMercbot(page).isVisible()) await backToMercbot(page).click();
      await inMercbotsChat(page);
      await settledDown(page);
      const wrong: Record<string, string> = {};
      for (const name of await bubbles(page).getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") || ""))) {
        const problem = await reachable(bubble(page, name));
        if (problem) wrong[name] = problem;
      }
      expect(wrong, "each bubble in reach, on top and at least 44 by 44 px").toEqual({});

      await bubble(page, new RegExp(`^${APP}`, "u")).click();
      const on = stage(page, APP);
      await expect(on).toBeVisible();
      await settled(on);
      const box = await standing(on);
      expect(box.inView && box.width >= size.width - 1, `the stage ${JSON.stringify(box)} across the window`).toBe(true);
      expect(await reachable(putAppAway(page)), "its ×").toBe("");
      if (size.width < 600) {
        // A swipe down its bar, the app's own header, puts it away (layerStack.js swipeCloser), as a finger does.
        await appHeader(page).evaluate((bar) => {
          const at = bar.getBoundingClientRect();
          const touch = (y: number) => new Touch({ identifier: 1, target: bar, clientX: at.left + at.width / 2, clientY: y });
          bar.dispatchEvent(new TouchEvent("touchstart", { changedTouches: [touch(at.top + 8)], touches: [touch(at.top + 8)], bubbles: true }));
          bar.dispatchEvent(new TouchEvent("touchend", { changedTouches: [touch(at.top + 128)], touches: [], bubbles: true }));
        });
      } else {
        await putAppAway(page).click();
      }
      await expect(on).toBeHidden();
    });
  }

  test("the bubbles and an app's card read well in light and dark (axe's contrast check)", async () => {
    const { page } = shared;
    await page.setViewportSize(COMPUTER);
    if (await backToMercbot(page).isVisible()) await backToMercbot(page).click();
    await inMercbotsChat(page);
    await settledDown(page);
    await page.mouse.move(-1, -1);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(page.locator(".v-application").first()).toHaveClass(new RegExp(`\\bv-theme--(?:[a-z]+-)*${colorScheme}\\b`, "u"));
      await expectAxeContrast(page, `the bubbles, ${colorScheme}`, bubbles(page));
      await bubble(page, new RegExp(`^${APP}`, "u")).click();
      await expect(stage(page, APP)).toBeVisible();
      await settled(stage(page, APP));
      // No stage bar over an app now (its own header is the bar, inside its frame, read as the app's page in screens-contrast.spec.ts).
      await putAppAway(page).click();
      await expect(stage(page, APP)).toBeHidden();
      // Its card: a right click on its bubble (MercbotAppBubbles.vue, as a long press on a phone).
      await bubble(page, new RegExp(`^${APP}`, "u")).click({ button: "right" });
      // Titled with the app's name, as its stage is: told apart by its frame (MercbotAppCard.vue).
      const appCard = page.getByTestId("app-card");
      await expect(appCard).toBeVisible();
      await page.mouse.move(-1, -1);
      await expectAxeContrast(page, `the app's card, ${colorScheme}`, appCard);
      await page.keyboard.press("Escape");
      await expect(appCard).toHaveCount(0);
    }
    await page.emulateMedia({ colorScheme: "light" });
  });

  /** Tab, from where the keyboard is, until `target` has it, or a failure past `most` presses. */
  async function tabTo(page: Page, target: Locator, most = 80) {
    for (let presses = 1; presses <= most; presses += 1) {
      await page.keyboard.press("Tab");
      if (await target.evaluate((element) => element === document.activeElement)) return;
    }
    throw new Error(`${most} presses of Tab never reached it`);
  }

  test("from the keyboard alone: Tab to a bubble, Enter grows its app onto the stage, Escape puts it away and gives the keyboard back to the bubble", async () => {
    const { page } = shared;
    await page.setViewportSize(COMPUTER);
    if (await backToMercbot(page).isVisible()) await backToMercbot(page).click();
    await inMercbotsChat(page);
    await settledDown(page);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const target = bubble(page, new RegExp(`^${APP}`, "u"));
    await tabTo(page, target);
    await page.keyboard.press("Enter");
    await expect(stage(page, APP)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(stage(page, APP)).toBeHidden();
    await expect(target).toBeFocused();
  });

  test("with reduced motion: an app's stage fades in rather than grows out of its bubble", async ({ browser }) => {
    const context = await browser.newContext({ viewport: COMPUTER, reducedMotion: "reduce" });
    try {
      await amazingDevice(context);
      const page = await context.newPage();
      await page.goto(shared.home.path);
      await inMercbotsChat(page);
      await settledDown(page);
      const before = await animatedCount(page);
      await bubble(page, new RegExp(`^${APP}`, "u")).click();
      await expect(stage(page, APP)).toBeVisible();
      expect([...new Set((await animatedSince(page, before)).flat())], "what the stage's coming out moved").toEqual(["opacity"]);
    } finally {
      await context.close();
    }
  });
});

test("watching the computer: the room's screen is dark while it sleeps; its peek turns it on and makes it big, growing its live view out of the slot, and Make small shrinks it back; a picture that never comes says so, with Try again (J7)", async () => {
  const { page, rooms, home } = shared;
  await page.setViewportSize(COMPUTER);
  // A script error on the page says where it was thrown.
  page.on("pageerror", (error) => console.log(`[J7] page error: ${error.stack || error.message}`));
  page.on("console", async (message) => {
    if (message.type() !== "error") return;
    const stacks = await Promise.all(message.args().map((arg) => arg.evaluate((value) => (value instanceof Error ? value.stack : "")).catch(() => "")));
    console.log(`[J7] console error: ${message.text()} ${stacks.filter(Boolean).join(" ")}`);
  });
  if (await backToMercbot(page).isVisible()) await backToMercbot(page).click();
  await page.goto(`${home.path}?chat=${rooms.accounts}`);
  await inRoom(page, ROOMS.accounts);
  await settledDown(page);
  const slot = slotOf(page, rooms.accounts);
  await expect(slot).toHaveAttribute("data-screen", "dark");

  // Changed for items 12 and 13: the peek's Turn on and Make big, the big view's Make small, the slot's "On the big screen".
  // The peek's Turn on wakes it (the stand-in computer at once); it has no live screen, so its picture never comes and
  // the slot stays dark glass, waking. Turning it on isn't one of J7's taps (it starts from a working computer).
  await forgetPeeks(page);
  await computer(page).click();
  await expect(peek(page, "Computer").getByRole("button")).toHaveText(["Turn on"]);
  await peek(page, "Computer").getByRole("button", { name: "Turn on", exact: true }).click();
  await expect(slot).toHaveAttribute("data-screen", "waking");

  // T1: the computer around the slot, its peek, Make big: the live view grows out of the slot on the stage.
  await forgetPeeks(page);
  const taps = tapCounter();
  await taps.tap(computer(page));
  const before = await animatedCount(page);
  await taps.tap(peek(page, "Computer").getByRole("button", { name: "Make big", exact: true }));
  const live = stage(page, "The computer");
  // The stand-in computer's stream is refused (it has no live screen): the page says so in its slot, never with a script
  // error over everything.
  await expect(page.getByRole("dialog", { name: "Attention required" }), "a script error as the live view came out").toHaveCount(0);
  await expect(live).toBeVisible();
  expect([...new Set((await animatedSince(page, before)).flat())], "what the live view's coming out moved").toContain("transform");
  expect(taps.taps, "watch the computer").toBe(J7.watch + PEEK);
  await expect(slot).toHaveAttribute("data-screen", "big");
  await expect(slot.locator(".mb-screen-slot__note")).toHaveText("On the big screen");
  test.info().annotations.push({ type: "J7 live view", description: (await live.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") || button.textContent?.trim() || ""))).join("; ") });

  // T2: Make small: it shrinks back into the slot, which shows it again.
  await settledDown(page);
  await taps.tap(live.getByRole("button", { name: "Make small", exact: true }));
  await expect(live).toBeHidden();
  await expect(slot).toHaveAttribute("data-screen", "waking");
  expect(taps.taps, "watch it, and put it back").toBe(J7.watch + PEEK + J7.back);

  // No picture in 20 s: the slot says so, with Try again, which tries afresh.
  await page.clock.fastForward(PICTURE_GIVEN_UP_MS);
  await expect(slot).toHaveAttribute("data-screen", "failed");
  await expect(slot.getByRole("button", { name: "Can't show the screen Try again" })).toBeVisible();
  await slot.getByRole("button", { name: "Can't show the screen Try again" }).click();
  await expect(slot).toHaveAttribute("data-screen", "waking");
});
