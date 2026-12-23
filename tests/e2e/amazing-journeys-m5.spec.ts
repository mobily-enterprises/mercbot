import type { Knex } from "knex";
import type { Locator } from "@playwright/test";
import { COMPUTER, SIZES, amazingDevice, animatedCount, animatedWhereSince, card, menuItem, mercbot, openedWindows, settled, standing, tapCounter, tapMoving } from "./amazing";
import { expectAxeContrast } from "./axe";
import { connectTestDb, expect, guardedSharedPage, homeApi, homeWithBen, makeChat, othersHome, seedMessage, shell, test, type Page } from "./harness";

// Amazing mode's Milestone 5 walked in a real browser (plan item 41; amazing-journeys.md J8, J10, J11's find, J12, and
// J13's dark mode): changing a setting (the pocket's Dark mode, then Settings as a card of tiles with a section's card
// stacked on it), connecting Gmail as far as the provider's hand-off, inviting from a room's "+", Mercbot opening a card
// when asked, finding an old file with Find anything, and switching homes from the pocket's houses (and Mercbot taking
// the person there). Each journey runs once at a computer's size, counting the taps (clicks) it takes as the journeys
// count them; the checks that depend on the screen then run again on the same page at the plan's four sizes (the menu
// and a card wholly on the screen, their tiles at least 88 px), once from the keyboard alone (Mercbot, Find anything, the
// first result) and once with reduced motion (a card fades in), with axe's contrast check of the menu and a card in
// light and dark.
//
// Mercbot's show_card and go_to are his own: the person asks him in his chat ("Show me my general settings", "Take me to
// the home …"), and his turn on the test target's stand-in model (tools/standInModel.mjs, no AI) calls manage as a model
// would, whose line with its Open chip and nudge to the person's own pages are the server's (placeTools.js). His reply
// is held back (the page's POST …/reply, routed) while the person puts the phone down or types on, so it reaches the
// page as she left it. A provider's sign-in page is outside this copy: the window it would open is noted, not opened.
//
// One home of the file's own (harness.ts homeWithBen: Ben Rossi a member, the owner's bot Chef, Mercbot its main bot),
// with a room "Launch party" (Chef; Ben is invited) whose folder holds Suppliers/flour-prices.txt, which Chef shared there; and
// another home the person belongs to, "Family" (harness.ts othersHome). Both are made once for the file and removed
// after it; the account's theme is put back as the fixtures left it.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/amazing-journeys-m5.spec.ts

/** J13's (amazing-journeys.md): Dark mode from the pocket, a home switched from its houses. */
const J13 = { dark: 2, switchHome: 2 };
/** J8's without asking: the menu's Connect an account, Gmail, Sign in…, then the provider's own screens. */
const J8 = 3;
/** J10's, from the room: the "+" (its peek's Invite the one tap more a drawn thing's first use costs, plan item 28), then the card's own. */
const PEEK = 1;
const J10 = { plus: 1 };
/** J11's Find anything: Mercbot, Find anything, the result (typing aside). */
const J11 = 3;
const ROOM = "Launch party";
const FOLDER = "Suppliers";
const FILE = "flour-prices.txt";
const FILE_TEXT = "Flour, 25 kg: 18.40";

type Shared = {
  knex: Knex;
  home: Awaited<ReturnType<typeof homeWithBen>>;
  family: Awaited<ReturnType<typeof othersHome>>;
  me: string;
  mainBot: string;
  ownChat: string;
  room: string;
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

/** The page opened on Mercbot's own chat in the file's home, once it shows. */
async function openHome(page: Page) {
  await page.goto(shared.home.path);
  await inMercbotsChat(page);
}

/** Mercbot's menu opened by tapping him. */
async function openMenu(page: Page, taps?: ReturnType<typeof tapCounter>) {
  if (taps) await taps.tap(mercbot(page), { moving: true });
  else await tapMoving(mercbot(page));
  await expect(menuItem(page, "Find anything").first()).toBeVisible();
}

/**
 * The person asks Mercbot `words` in his chat `chatId`, typed and sent; his reply (the page's POST …/reply, which starts
 * his turn) is held back until `meanwhile` has run, so his line and nudge reach the page as she left it.
 */
async function askMercbot(page: Page, chatId: string, words: string, meanwhile: () => Promise<unknown>) {
  let release = () => {};
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`**/chats/${chatId}/reply`, async (route) => {
    await released;
    await route.continue();
  }, { times: 1 });
  const composer = shell.composer(page);
  await composer.fill(words);
  await composer.press("Enter");
  await expect(composer, "sent").toHaveValue("");
  await meanwhile();
  release();
}

/** Mercbot's line saying `text` in the chat open, once it shows. */
const mercbotSaid = (page: Page, text: string) => shell.chat(page).locator("[data-message-id]").filter({ hasText: text }).last();

/** She sent it and put the phone down: the composer empty and unfocused (the nudge rule). */
const putDown = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

// The API guard: on each test's own context (apiGuard) and on the shared page (guard.check), after each test.
test.use({ apiGuard: true });
test.afterEach(async () => guard?.check());

test.beforeAll(async ({ browser }) => {
  const knex = connectTestDb();
  guard = await guardedSharedPage(browser, { viewport: COMPUTER });
  const page = guard.page;
  const home = await homeWithBen(page, knex, { people: 1, bots: 1 });
  // Ben isn't in the room yet: J10 invites him.
  const room = await makeChat(page, { title: ROOM, bots: [home.chef] }, home.path);
  const api = await homeApi(page, home.path);
  // The room's own folder, its Suppliers folder and the price list in it, as a person's upload puts it there.
  const at = `chat=${room.id}&bot=${home.chef}`;
  await api.post(`/files/folder?${at}`, { path: `/files/chat/${FOLDER}` });
  const upload = await page.request.post(`/api${home.path}/files/upload?folder=${encodeURIComponent(`/files/chat/${FOLDER}`)}&${at}`, {
    headers: api.headers, multipart: { file: { name: FILE, mimeType: "text/plain", buffer: Buffer.from(`${FILE_TEXT}\n`) } }
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  // Chef shared it in the room last spring (a files card), as search finds what bots made (botLibrary.js search).
  await seedMessage(knex, { homeId: home.homeId, chatId: String(room.id), kind: "files", botId: home.chef, body: { files: [{ path: `/files/chat/${FOLDER}/${FILE}`, name: FILE, size: FILE_TEXT.length + 1 }] } });
  const mainBot = String((await knex("bots").where({ workspace_id: home.homeId, is_main: true }).first("id")).id);
  const { chat: own } = await api.post(`/bots/${mainBot}/direct`);
  // His chat past his introduction, so what she asks there is his turn's.
  await knex("conversations").where({ id: own.id }).update({ onboarding_step: null });
  const family = await othersHome(knex, { owner: "Kim", name: "Family", slug: "family" });
  shared = { knex, home, family, me: home.owner, mainBot, ownChat: String(own.id), room: String(room.id), page };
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
  const { page } = shared;
  // The account's theme as the fixtures left it (botsApi.js setThemePreference's call).
  const { csrfToken } = await (await page.request.get("/api/session")).json();
  await page.request.patch("/api/settings/preferences", {
    headers: { "csrf-token": csrfToken, "content-type": "application/vnd.api+json", accept: "application/vnd.api+json" },
    data: JSON.stringify({ data: { type: "user-preferences", attributes: { theme: "system" } } })
  });
  await guard?.close().catch(() => null);
  await shared.family.remove();
  await shared.home.remove();
  await shared.knex.destroy();
});

/** Whether the app shows `scheme`. */
const showsScheme = (page: Page, scheme: "light" | "dark") =>
  expect(page.locator(".v-application").first()).toHaveClass(new RegExp(`\\bv-theme--(?:[a-z]+-)*${scheme}\\b`, "u"));

test("changing a setting: Dark mode is two taps from the pocket, and Settings is a card of tiles with a section's card on it (J13)", async () => {
  const { page } = shared;
  await page.setViewportSize(COMPUTER);
  await page.emulateMedia({ colorScheme: "light" });
  await inMercbotsChat(page);

  const dark = tapCounter();
  await openMenu(page, dark);
  await expect(menuItem(page, "Dark mode")).toHaveAttribute("aria-checked", "false");
  await dark.tap(menuItem(page, "Dark mode"));
  await showsScheme(page, "dark");
  expect(dark.taps, "dark mode").toBe(J13.dark);

  // Settings: Mercbot, its Settings tile, then a section's tile; the section's card stacks on the Settings card.
  const settings = tapCounter();
  await openMenu(page, settings);
  await settings.tap(menuItem(page, "Settings"));
  const tiles = card(page, "Settings");
  await expect(tiles.getByRole("navigation", { name: "Settings sections" })).toBeVisible();
  await settings.tap(tiles.getByRole("button", { name: "General", exact: true }));
  const general = card(page, "General");
  await expect(general).toBeVisible();
  await expect(tiles.getByRole("button", { name: "General", exact: true })).toHaveAttribute("aria-current", "true");
  // The theme the pocket chose is the one the section shows; choosing System there is the setting changed (the app
  // follows the page's light scheme again, as the fixtures left it).
  const theme = general.getByRole("button", { name: "Theme", exact: true });
  await expect(theme).toContainText("Dark");
  await settings.tap(theme);
  await settings.tap(page.getByRole("listbox", { name: "Theme" }).getByRole("option", { name: "Follow system", exact: true }));
  await showsScheme(page, "light");
  await expect(theme).toContainText("Follow system");
  expect(settings.taps, "a setting changed in Settings").toBe(5);
  // Back: the section's card first, then the Settings card.
  await page.keyboard.press("Escape");
  await expect(general).toHaveCount(0);
  await expect(tiles).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tiles).toHaveCount(0);
});

test("connecting Gmail: the menu's Connect an account opens Your accounts at once, Gmail's one-account card, and its sign-in opens the provider's window (J8)", async () => {
  const { page, home, knex } = shared;
  await page.setViewportSize(COMPUTER);
  await inMercbotsChat(page);
  const before = (await openedWindows(page)).length;
  const taps = tapCounter();
  await openMenu(page, taps);
  await taps.tap(menuItem(page, "Connect an account"));
  const accounts = card(page, "Your accounts");
  await expect(accounts).toBeVisible();
  // No words were sent as the person (G-9): Mercbot's chat has none of theirs.
  await expect(shell.chat(page, "Mercbot").getByText("I'd like to connect an account")).toHaveCount(0);
  await taps.tap(accounts.getByRole("button", { name: "Gmail", exact: true }));
  const gmail = card(page, "Connect Gmail");
  await expect(gmail.getByRole("form", { name: "Add account" })).toBeVisible();
  await taps.tap(gmail.getByRole("button", { name: "Sign in with Google", exact: true }));
  // The account is the home's, and its sign-in opens in a window of its own at Connect's page for it (pluginsApi.js).
  await expect.poll(async () => (await openedWindows(page)).slice(before)).toHaveLength(1);
  const account = await knex("plugin_accounts").where({ workspace_id: home.homeId, plugin_id: "gmail" }).first();
  expect(account, "Gmail's account in the home").toBeTruthy();
  expect((await openedWindows(page)).slice(before)).toEqual([`/account/connect?${new URLSearchParams({ plugin: "gmail", home: home.slug, account: String(account.id) })}`]);
  // J13's table counts "menu → badge → Sign in"; opening the menu (tapping Mercbot) is a tap of its own here.
  expect(taps.taps, "Gmail, to the provider's window").toBe(J8 + 1);
  await page.keyboard.press("Escape");
  await expect(accounts).toHaveCount(0);
});

test("inviting from a room's \"+\": its peek's Invite opens the Invite card, and Ben picked stands in the room (J10)", async () => {
  const { page, home, room } = shared;
  await page.setViewportSize(COMPUTER);
  await page.goto(`${home.path}?chat=${room}`);
  await expect(page.getByRole("button", { name: `${ROOM}: the room's card`, exact: true })).toBeVisible();
  await settled(page.locator(".mb-amazing"));
  const taps = tapCounter();
  await taps.tap(page.getByRole("button", { name: "Invite someone", exact: true }));
  const peek = page.getByRole("dialog", { name: "Invite someone", exact: true });
  await expect(peek).toBeVisible();
  await taps.tap(peek.getByRole("button", { name: "Invite", exact: true }));
  const invite = card(page, "Invite");
  await expect(invite).toBeVisible();
  expect(taps.taps, "the Invite card, from the room").toBe(J10.plus + PEEK);
  await taps.tap(invite.getByRole("combobox", { name: "People and bots" }));
  await taps.tap(page.getByRole("option", { name: /\bBen Rossi Person$/u }));
  await taps.tap(invite.getByRole("button", { name: "Invite", exact: true }));
  await expect(invite).toHaveCount(0);
  await expect.poll(async () => (await (await homeApi(page, home.path)).get(`/chats/${room}`)).chat.people.map((person: { userId: string }) => String(person.userId))).toContain(home.ben);
  // He stands in the room, by his first name as the cast names people.
  await expect(page.getByRole("list", { name: "Who's in this room" }).getByRole("button", { name: "Ben", exact: true })).toBeVisible();
  expect(taps.taps, "Ben invited, from the room").toBe(J10.plus + PEEK + 3);
  await page.getByRole("button", { name: "Back to Mercbot", exact: true }).click();
  await inMercbotsChat(page);
});

test("show me a card: Mercbot's show_card opens the card on the page she asked from, and while she types its Open chip waits for her (plan item 37)", async () => {
  const { page } = shared;
  await page.setViewportSize(COMPUTER);
  await openHome(page);
  // She asks "show me my general settings" and puts the phone down: the General section's card opens by itself, no tap.
  await askMercbot(page, shared.ownChat, "Show me my general settings", () => putDown(page));
  await expect(mercbotSaid(page, "Here it is, in Settings.")).toBeVisible();
  const general = card(page, "General");
  await expect(general).toBeVisible();
  await expect(general.getByRole("button", { name: "Theme", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(card(page, "Settings")).toHaveCount(0);
  // While she types, nothing opens over her words: the line's Open chip is hers to press.
  const composer = shell.composer(page);
  await askMercbot(page, shared.ownChat, "Show me Find flour", async () => {
    await composer.click();
    await composer.fill("and also");
  });
  const said = mercbotSaid(page, "Here's Find, looking for “flour”.");
  await expect(said).toBeVisible();
  await expect(card(page, "Find anything")).toHaveCount(0);
  await expect(composer).toBeFocused();
  const taps = tapCounter();
  await taps.tap(said.getByRole("button", { name: "Open", exact: true }));
  const find = card(page, "Find anything");
  await expect(find.getByRole("textbox", { name: "Find a room, app, file or person" })).toHaveValue("flour");
  expect(taps.taps, "a card she asked for, opened from its line").toBe(1);
  await page.keyboard.press("Escape");
  await expect(find).toHaveCount(0);
  await composer.fill("");
});

test("finding an old file: Mercbot, Find anything, \"flour\", the file, and its viewer shows it (J11)", async () => {
  const { page } = shared;
  await page.setViewportSize(COMPUTER);
  await openHome(page);
  const taps = tapCounter();
  await openMenu(page, taps);
  await taps.tap(menuItem(page, "Find anything").first());
  const find = card(page, "Find anything");
  const field = find.getByRole("textbox", { name: "Find a room, app, file or person" });
  await expect(field).toBeFocused();
  await field.fill("flour");
  await taps.tap(find.getByRole("button", { name: new RegExp(`^${FILE.replace(".", "\\.")}`, "u") }));
  const viewer = page.getByRole("dialog", { name: FILE });
  await expect(viewer).toContainText(FILE_TEXT);
  expect(taps.taps, "the file, from Mercbot's chat (typing aside)").toBe(J11);
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
});

test("switching homes: the pocket's houses mark the home she's in, Family is the second tap, and its Mercbot's band names it; asking him goes back with no tap (J12)", async () => {
  const { page, home, family } = shared;
  await page.setViewportSize(COMPUTER);
  await openHome(page);
  const taps = tapCounter();
  await openMenu(page, taps);
  const houses = page.getByRole("group", { name: "Your homes" });
  await expect(houses.getByRole("menuitem", { name: `${home.name}, the home you're in`, exact: true })).toHaveAttribute("aria-current", "true");
  await taps.tap(houses.getByRole("menuitem", { name: `Go to ${family.name}`, exact: true }));
  await expect(page).toHaveURL(new RegExp(`/w/${family.slug}(\\?|$)`, "u"));
  await inMercbotsChat(page);
  // Which home she's in: its name under Mercbot's.
  await expect(page.locator(".mb-amazing__home-name")).toHaveText(family.name);
  expect(taps.taps, "switch home").toBe(J13.switchHome);
  // "Take me to <home>": Mercbot's go_to there, announced with Stay here, then the move, no tap. Asked in Family's own
  // chat with him, past his introduction (the page opened again on it), once the page's stream of Family's news is open
  // (its GET …/bot-events answered), so his nudge reaches it.
  const familyMain = String((await shared.knex("bots").where({ workspace_id: family.homeId, is_main: true }).first("id")).id);
  const familyChat = String((await shared.knex("conversations").where({ workspace_id: family.homeId, direct_bot_id: familyMain, direct_user_id: shared.me }).first("id")).id);
  await shared.knex("conversations").where({ id: familyChat }).update({ onboarding_step: null });
  const streaming = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/w/${family.slug}/bot-events`));
  await page.reload();
  await inMercbotsChat(page);
  await streaming;
  await askMercbot(page, familyChat, `Take me to the home ${home.name}`, () => putDown(page));
  await expect(page.getByRole("button", { name: "Stay here", exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/w/${home.slug}(\\?|$)`, "u"));
  await inMercbotsChat(page);
  await expect(page.locator(".mb-amazing__home-name")).toHaveText(home.name);
});

for (const size of SIZES) {
  test(`at ${size.width} by ${size.height}: Mercbot's menu and the Settings card lie wholly on the screen, their tiles at least 88 px and on top`, async () => {
    const { page } = shared;
    await page.setViewportSize(size);
    await openHome(page);
    await openMenu(page);
    const menu = page.getByRole("menu").filter({ has: menuItem(page, "Find anything").first() });
    // Its popover's opening played (Vuetify animates the box around the menu, which takes no taps until it's done).
    await settled(page.locator(".v-overlay__content").filter({ has: menu }));
    const wrong: Record<string, unknown> = {};
    const box = await standing(menu);
    if (!box.inView) wrong.menu = box;
    const tiles = menu.locator(".mb-amazing-menu__tile");
    for (const at of await tiles.all()) {
      const tile = await standing(at);
      if (tile.width < 88 || tile.height < 88) wrong[`tile ${await at.innerText()}`] = tile;
    }
    // The first tile is on top where it stands (scrolled into the menu's view first, on a short screen).
    // Reached from the keyboard: focused, the chat scrolls it clear of the box and the apps' row.
    await tiles.first().focus();
    const first = await standing(tiles.first());
    if (!first.onTop || !first.inView) wrong.firstTile = first;
    expect(wrong, "the menu").toEqual({});
    await menuItem(page, "Settings").click();
    const settings = card(page, "Settings");
    await expect(settings).toBeVisible();
    await settled(settings);
    const shown = await standing(settings.getByRole("navigation", { name: "Settings sections" }));
    expect(shown.width <= size.width && shown.left >= 0, `the Settings card's tiles ${JSON.stringify(shown)} across the screen`).toBe(true);
    const general = settings.getByRole("button", { name: "General", exact: true });
    // Reached from the keyboard: focused, the chat scrolls it clear of the box and the apps' row.
    await general.focus();
    const tile = await standing(general);
    expect(tile.onTop && tile.inView && tile.width >= 88 && tile.height >= 88, `General's tile ${JSON.stringify(tile)}`).toBe(true);
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
  });
}

test("the menu and a card read well in light and dark (axe's contrast check)", async () => {
  const { page } = shared;
  await page.setViewportSize(COMPUTER);
  await openHome(page);
  await page.mouse.move(-1, -1);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await showsScheme(page, colorScheme);
    await openMenu(page);
    const menu = page.getByRole("menu").filter({ has: menuItem(page, "Find anything").first() });
    await settled(menu);
    await expectAxeContrast(page, `Mercbot's menu, ${colorScheme}`, menu);
    await menuItem(page, "Settings").click();
    const settings = card(page, "Settings");
    await settled(settings);
    await expectAxeContrast(page, `the Settings card, ${colorScheme}`, settings);
    await page.keyboard.press("Escape");
    await expect(settings).toHaveCount(0);
  }
  await page.emulateMedia({ colorScheme: "light" });
});

/** Tab, from where the keyboard is, until `target` has it: how many presses it took, or a failure past `most`. */
async function tabTo(page: Page, target: Locator, most = 60) {
  for (let presses = 1; presses <= most; presses += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((element) => element === document.activeElement)) return presses;
  }
  throw new Error(`${most} presses of Tab never reached it`);
}

test("from the keyboard alone: Tab to Mercbot, Enter opens his menu, the arrows to Find anything, typing and Enter open the first file found", async () => {
  const { page } = shared;
  await page.setViewportSize(COMPUTER);
  await openHome(page);
  await page.locator("body").focus();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await tabTo(page, mercbot(page));
  await page.keyboard.press("Enter");
  const find = menuItem(page, "Find anything");
  await expect(find.first()).toBeVisible();
  // In a menu the arrows move (Tab leaves it): down to Find anything, the tiles' or the pocket's.
  for (let presses = 1; !(await find.evaluateAll((items) => items.includes(document.activeElement as Element))); presses += 1) {
    if (presses > 40) throw new Error("40 presses of the down arrow never reached Find anything");
    await page.keyboard.press("ArrowDown");
  }
  await page.keyboard.press("Enter");
  const field = card(page, "Find anything").getByRole("textbox", { name: "Find a room, app, file or person" });
  await expect(field).toBeFocused();
  await page.keyboard.type("flour-prices");
  await expect(card(page, "Find anything").getByRole("button", { name: new RegExp(`^${FILE.replace(".", "\\.")}`, "u") })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: FILE })).toContainText(FILE_TEXT);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: FILE })).toHaveCount(0);
});

test("with reduced motion: a card comes in as a fade, never a move", async ({ browser }) => {
  const context = await browser.newContext({ viewport: COMPUTER, reducedMotion: "reduce" });
  try {
    await amazingDevice(context);
    const page = await context.newPage();
    await page.goto(shared.home.path);
    await inMercbotsChat(page);
    await openMenu(page);
    const before = await animatedCount(page);
    await menuItem(page, "Settings").click();
    await expect(card(page, "Settings")).toBeVisible();
    const moves = await animatedWhereSince(page, before);
    expect(moves.filter((move) => !/: opacity$/u.test(move)), "its moves that change more than opacity").toEqual([]);
    const transitions = await card(page, "Settings").evaluate((element) => element.getAnimations({ subtree: true })
      .map((move) => (move instanceof CSSTransition ? move.transitionProperty : move instanceof CSSAnimation ? move.animationName : "an animation")));
    expect(transitions.filter((name) => /transform|translate|scale/u.test(name)), "moving transitions").toEqual([]);
  } finally {
    await context.close();
  }
});
