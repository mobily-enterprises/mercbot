import type { Knex } from "knex";
import { MADE_UP, botNamed, cleanupAfterEach, connectTestDb, directChat, expect, homeApi, homeWithBen, makeBot, makeChat, openShell, seedMessage, seedMessages, shell, sidebarEntry, test, type Page, type Route } from "./harness";

// The signed-in shell around a chat (D-112), on the Test Preview target: what it shows, the actions it offers and the
// calls they make. The file works in a home of its own (homeWithBen), made by its first test and gone when its tests
// end, with the bots Otto and Vera and the person's direct chats with them, so no other spec's chats, pins or sections
// are in what it reads, and none of its messages are in theirs. Most tests use the person's direct chat with Otto, which
// its row in the chat list opens. The target's AI is the stand-in model, so Otto answers that it runs on one
// (tools/standInModel.mjs), as a reply says in the chat. Run with:
// vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/shell.spec.ts
const STAND_IN_TEXT = "This copy runs on a stand-in model, which only plays the bot templates' first steps.";
const STAND_IN_REPLY = new RegExp(`^${STAND_IN_TEXT.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`, "u");
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();
/** The account's theme put back as the fixtures left it, whatever failed in the test (the shell's own call, botsApi.js). */
async function systemTheme(page: Page) {
  const { csrfToken } = await (await page.request.get("/api/session")).json();
  await page.request.patch("/api/settings/preferences", {
    headers: { "csrf-token": csrfToken, "content-type": "application/vnd.api+json", accept: "application/vnd.api+json" },
    data: JSON.stringify({ data: { type: "user-preferences", attributes: { theme: "system" } } })
  });
}

// The file's own home, made once by the first test that needs it (ownHome), and the database connection that removes it.
let own: Awaited<ReturnType<typeof homeWithBen>> | null = null;
let ownKnex: Knex | null = null;
/** The file's home's address, "/w/<slug>", once a test has made it. */
const HOME_OF = () => own!.path;

/** The file's own home, with Otto and Vera and the person's direct chats with them (makeBot), made once. */
async function ownHome(page: Page) {
  if (own) return own;
  ownKnex = connectTestDb();
  own = await homeWithBen(page, ownKnex);
  for (const name of ["Otto", "Vera"]) await makeBot(page, name, { home: own.path });
  return own;
}

test.afterAll(async () => {
  if (own) await own.remove();
  own = null;
  await ownKnex?.destroy();
  ownKnex = null;
});

// The calls the page makes to the home's API, as "METHOD /path" with numeric ids as :id and no query; a PATCH also
// names the fields it changes ("PATCH /bots/:id name").
function homeCalls(page: Page) {
  const calls: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (!pathname.startsWith(`/api${HOME_OF()}/`)) return;
    const fields = request.method() === "PATCH" ? ` ${Object.keys(request.postDataJSON() || {}).sort().join(",")}` : "";
    calls.push(`${request.method()} ${pathname.slice(`/api${HOME_OF()}`.length).replace(/\/\d+/gu, "/:id")}${fields}`);
  });
  return calls;
}

// Answers the next POST to a route with an error, once (made up, so the API guard expects it); everything else goes through.
async function failNextPost(page: Page, url: string, status: number) {
  let failed = false;
  await page.route(url, async (route: Route) => {
    if (failed || route.request().method() !== "POST") return route.fallback();
    failed = true;
    return route.fulfill({ status, contentType: "application/json", headers: { [MADE_UP]: "1" }, body: JSON.stringify({ error: "Pinned failure" }) });
  });
}

const composer = (page: Page) => shell.chat(page).getByRole("textbox", { name: "Message Otto" });
const sent = (calls: string[]) => calls.filter((call) => /\/(messages|activity|reply)$/u.test(call) && call.startsWith("POST"));

// The person's direct chat with Otto, as its [Message] opens it (made the first time).
async function ottoChat(page: Page) {
  const otto = await botNamed(page, "Otto", HOME_OF());
  return { otto, chat: await directChat(page, String(otto.id), HOME_OF()) };
}

// How many of Otto's replies in its direct chat are the stand-in's.
async function standInReplies(page: Page) {
  const { chat } = await ottoChat(page);
  const { messages } = await (await homeApi(page, HOME_OF())).get(`/chats/${chat.id}/messages`);
  return messages.filter((message: { body?: { text?: string } }) => STAND_IN_REPLY.test(message.body?.text || "")).length;
}

// Deletes a chat the test made. The page is left first, so it doesn't go on reading the chat once it's gone (the API
// guard would see that).
async function deleteChat(page: Page, chatId: string) {
  await page.goto("about:blank");
  await (await homeApi(page, HOME_OF())).del(`/chats/${chatId}`);
}

// A chat's home, as the database has it, for what a test writes straight into it.
async function homeOf(knex: Knex, chatId: string) {
  return String((await knex("conversations").where({ id: chatId }).first()).workspace_id);
}

// `count` text messages written straight into a chat in one statement (seedMessages): the person's and the bot's in
// turn, the person's first. Resolves with their ids, oldest first.
async function seedLines(knex: Knex, { chatId, userId, botId, count, text }: { chatId: string; userId: string; botId: string; count: number; text: (line: number) => string }) {
  const rows = Array.from({ length: count }, (_, index) => ({ ...(index % 2 ? { botId } : { userId }), body: { text: text(index + 1) } }));
  return seedMessages(knex, { homeId: await homeOf(knex, chatId), chatId, rows });
}

// Each test starts in the file's home with Otto's direct chat in the chat list as a row, read, whichever test ran before.
test.beforeEach(async ({ page }) => {
  await ownHome(page);
  const { chat } = await ottoChat(page);
  await (await homeApi(page, HOME_OF())).patch(`/chats/${chat.id}/place`, { pinned: false, hidden: false, unread: false });
});

test("a message is sent and answered; a reply that can't be had offers Try again, which asks again", async ({ page }) => {
  const calls = homeCalls(page);
  await failNextPost(page, `**/api${HOME_OF()}/chats/*/reply`, 409);
  await openShell(page, "", HOME_OF());
  await shell.chatRow(page, "Otto").click();
  const repliedBefore = await standInReplies(page);
  const text = `Pinned reply ${Date.now()}`;
  await composer(page).fill(text);
  await composer(page).press("Enter");
  await expect(composer(page)).toHaveValue("");
  await expect(shell.chat(page).getByText(text)).toBeVisible();
  // A refused reply says the server's own words (D-220), here the stand-in's.
  const failure = shell.chat(page).getByRole("alert").filter({ hasText: "Pinned failure" });
  await expect(failure).toBeVisible();
  expect(sent(calls)).toEqual(["POST /chats/:id/messages", "POST /chats/:id/reply"]);
  calls.length = 0;
  await failure.getByRole("button", { name: "Try again" }).click();
  await expect(failure).toBeHidden();
  await expect(shell.chat(page).getByText(STAND_IN_TEXT, { exact: true }).last()).toBeVisible();
  expect(sent(calls)).toEqual(["POST /chats/:id/reply"]);
  // The answer to Try again arrives, so no reply is still on its way when the next test starts.
  await expect.poll(() => standInReplies(page)).toBe(repliedBefore + 1);
});

// A chat that's slow to load (a slow connection, a busy server) keeps what the person did meanwhile. Otto's chat is
// read before the message is sent, and that answer arrives only once the reply has failed, so it knows neither.
test("a message sent while its chat is loading stays, and so does Try again when its reply can't be had", async ({ page }) => {
  const { chat } = await ottoChat(page);
  // A message from before, which shows once the chat's read has arrived.
  const before = `Pinned before ${Date.now()}`;
  await (await homeApi(page, HOME_OF())).post(`/chats/${chat.id}/messages`, { text: before });
  const repliedBefore = await standInReplies(page);
  await failNextPost(page, `**/api${HOME_OF()}/chats/*/reply`, 409);
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  let held = false;
  await page.route(`**/api${HOME_OF()}/chats/${chat.id}/messages`, async (route) => {
    if (held || route.request().method() !== "GET") return route.fallback();
    held = true;
    const response = await route.fetch();
    await arrived;
    return route.fulfill({ response });
  });
  await openShell(page, "", HOME_OF());
  await shell.chatRow(page, "Otto").click();
  const text = `Pinned while loading ${Date.now()}`;
  await composer(page).fill(text);
  await composer(page).press("Enter");
  // A refused reply says the server's own words (D-220), here the stand-in's.
  const failure = shell.chat(page).getByRole("alert").filter({ hasText: "Pinned failure" });
  await expect(failure).toBeVisible();
  await expect(shell.chat(page).getByText(before), "the chat's read hasn't arrived").toHaveCount(0);
  arrive();
  await expect(shell.chat(page).getByText(before)).toBeVisible();
  await expect(shell.chat(page).getByText(text)).toBeVisible();
  await expect(failure).toBeVisible();
  await failure.getByRole("button", { name: "Try again" }).click();
  await expect(failure).toBeHidden();
  // The answer to Try again arrives, so no reply is still on its way when the next test starts.
  await expect.poll(() => standInReplies(page)).toBe(repliedBefore + 1);
});

test("a message that doesn't send stays with Try again, which sends it", async ({ page }) => {
  const calls = homeCalls(page);
  await failNextPost(page, `**/api${HOME_OF()}/chats/*/messages`, 400);
  await openShell(page, "", HOME_OF());
  await shell.chatRow(page, "Otto").click();
  const repliedBefore = await standInReplies(page);
  const text = `Pinned send ${Date.now()}`;
  await composer(page).fill(text);
  await composer(page).press("Enter");
  const retry = shell.chat(page).getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeVisible();
  await expect(shell.chat(page).getByText(text)).toBeVisible();
  expect(sent(calls)).toEqual(["POST /chats/:id/messages"]);
  await retry.click();
  await expect(retry).toBeHidden();
  await expect(shell.chat(page).getByText(text)).toHaveCount(1);
  await expect.poll(() => sent(calls)).toEqual(["POST /chats/:id/messages", "POST /chats/:id/messages", "POST /chats/:id/reply"]);
  // Its answer arrives, so no reply is still on its way when the next test starts.
  await expect.poll(() => standInReplies(page)).toBe(repliedBefore + 1);
});

// Acting on messages as soon as they show, Reply on the one just sent and a reaction on Otto's answer, uses
// the ids the server gave them, never one the page made up while a message was on its way.
test("a sent message and its answer can be acted on as soon as they show", async ({ page }) => {
  const sends: Array<{ replyTo?: { id: string } | null }> = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/chats\/\d+\/messages$/u.test(new URL(request.url()).pathname)) sends.push(request.postDataJSON());
  });
  await openShell(page, "", HOME_OF());
  await shell.chatRow(page, "Otto").click();
  const repliedBefore = await standInReplies(page);
  const text = `Pinned act ${Date.now()}`;
  await composer(page).fill(text);
  await composer(page).press("Enter");
  // The sent message, an article of the chat's, as it shows: pending at first, then saved (when both briefly show, the
  // saved one is last).
  const mine = shell.chat(page).getByRole("article").filter({ hasText: text }).last();
  await mine.getByRole("button", { name: "Reply" }).click();
  // The composer's reply bar, named for what it does.
  await expect(shell.chat(page).getByRole("group", { name: "Replying to", exact: true })).toHaveText(text);
  const mineId = await mine.getAttribute("data-message-id");
  expect(mineId, "Reply is offered once the message is saved").toMatch(/^\d+$/u);
  // Otto's answer to it: the first of the chat's articles after the saved message, by its id, that has its words.
  const answer = shell.chat(page).locator(`[data-message-id="${mineId}"]`).locator("xpath=following-sibling::*[@role='article']").filter({ hasText: STAND_IN_TEXT }).first();
  await answer.hover();
  await answer.getByRole("button", { name: "React" }).click();
  await page.getByRole("button", { name: "React with 👍" }).click();
  await expect(answer.getByRole("img", { name: /^Reactions: /u })).toHaveAccessibleName("Reactions: 👍 (yours)");
  await composer(page).fill("Pinned reply to it");
  await composer(page).press("Enter");
  await expect(shell.chat(page).getByRole("blockquote").filter({ hasText: text })).toBeVisible();
  expect(sends.at(-1)?.replyTo?.id, "the reply names the sent message by its saved id").toBe(mineId);
  // Its answer arrives, so no reply is still on its way when the next test starts.
  await expect.poll(() => standInReplies(page)).toBe(repliedBefore + 2);
});

// A direct chat, a bot's row in Bots, takes no title (its bot's name is its name), no section and no archive, and can't
// be left; its maker, as the home's owner too, deletes it (chatMenus.js). Pinned, it's a pinned row too.
test("a chat's menu offers its actions, and Pin pins it until Unpin", async ({ page }) => {
  const calls = homeCalls(page);
  await ottoChat(page);
  await openShell(page, "", HOME_OF());
  await (await sidebarEntry(page, "Bots", "Otto")).click({ button: "right" });
  await expect(shell.menuItems(page)).toHaveText(["Pin", "Mark as unread", "Mute", "Copy chat ID", "Delete"]);
  await shell.menuItems(page).filter({ hasText: /^Pin$/u }).click();
  const pinned = shell.sidebar(page).getByRole("region", { name: "Pinned chats" }).getByRole("button", { name: "Otto", exact: true });
  await expect(pinned).toBeVisible();
  await pinned.click({ button: "right" });
  // A direct chat offers no Hide from sidebar, pinned or not (fc5b8b2).
  await expect(shell.menuItems(page)).toHaveText(["Unpin", "Mark as unread", "Mute", "Copy chat ID", "Delete"]);
  await shell.menuItems(page).filter({ hasText: "Unpin" }).click();
  await expect(pinned).toHaveCount(0);
  await expect(shell.chatRow(page, "Otto")).toBeVisible();
  expect(calls.filter((call) => call.includes("pinned"))).toEqual(["PATCH /chats/:id/place pinned", "PATCH /chats/:id/place pinned"]);
});

// In a direct chat, Details is its bot's card, whose Details opens this chat's computer (MercbotShell.vue details). The
// rename is the team's: the chat's row and header, named after the bot, follow it.
test("a direct chat's details are its bot's card: its tabs read each, it opens the chat's computer, and it renames the bot in place", async ({ page }) => {
  const calls = homeCalls(page);
  const { otto } = await ottoChat(page);
  await openShell(page, "", HOME_OF());
  await shell.chatRow(page, "Otto").click();
  calls.length = 0;
  await shell.chatChip(page, "Otto").click();
  // The card is named after its bot, so it follows the rename. A dot stands for the apostrophe: Playwright 1.61 misreads a
  // regular expression with one in a selector.
  const details = shell.details(page, /^Otto( Pinned)?.s card$/u);
  await expect(details.getByRole("tab")).toHaveText(["Details", "Files", "Library"]);
  await expect(details.getByRole("tab", { name: "Details" })).toHaveAttribute("aria-selected", "true");
  // No recurring tasks yet: no Recurring tasks section (D-119), but its Archive.
  await expect(details.getByRole("region", { name: "Archive" })).toBeVisible();
  // The chat stays in the sidebar, Otto's row in Bots: nothing here hides it (fc5b8b2, help/chats.md).
  await expect(details.getByRole("button", { name: /Hide from sidebar/u })).toHaveCount(0);
  // Its instructions, and its routines in this chat.
  await expect.poll(() => calls.filter((call) => /\/(instructions|routines)$/u.test(call)).sort()).toEqual(["GET /bots/:id/instructions", "GET /chats/:id/routines"]);
  calls.length = 0;
  for (const [tab, call] of [["Files", "GET /files"], ["Library", "GET /bots/:id/library"]]) {
    await details.getByRole("tab", { name: tab }).click();
    await expect(details.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => calls).toContain(call);
  }
  await details.getByRole("tab", { name: "Details" }).click();
  // Otto leads its direct chat, so it uses this chat's computer, which its Details opens beside the chat.
  const computerLine = details.locator("[data-chat-computer]");
  await expect(computerLine).toContainText("Uses this chat's computer");
  await computerLine.getByRole("button", { name: "Open this chat's computer" }).click();
  const live = page.getByRole("dialog", { name: "This chat's computer" });
  await expect(live).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(live).toHaveCount(0);
  if (!(await details.isVisible())) await shell.chatChip(page, "Otto").click();
  calls.length = 0;
  cleanup.after(async () => {
    // Otto keeps its name for the tests after, whatever failed here.
    await (await homeApi(page, HOME_OF())).patch(`/bots/${otto.id}`, { name: "Otto" });
  });
  await details.getByRole("button", { name: "Rename Otto", exact: true }).click();
  const name = details.getByRole("textbox", { name: "Bot name" });
  await name.fill("Otto Pinned");
  await name.press("Enter");
  await expect(details.getByRole("button", { name: "Rename Otto Pinned", exact: true })).toBeVisible();
  await expect.soft(shell.chatRow(page, "Otto Pinned"), "the direct chat's row takes the bot's new name").toBeVisible();
  await expect.soft(shell.chatChip(page, "Otto Pinned"), "and so does its header").toBeVisible();
  await details.getByRole("button", { name: "Rename Otto Pinned", exact: true }).click();
  await name.fill("Otto");
  await name.press("Escape");
  await expect(details.getByRole("button", { name: "Rename Otto Pinned", exact: true })).toBeVisible();
  await details.getByRole("button", { name: "Rename Otto Pinned", exact: true }).click();
  await name.fill("Otto");
  await name.press("Enter");
  await expect(details.getByRole("button", { name: "Rename Otto", exact: true })).toBeVisible();
  await expect.soft(shell.chatRow(page, "Otto")).toBeVisible();
  expect(calls.filter((call) => call.endsWith(" name"))).toEqual(["PATCH /bots/:id name", "PATCH /bots/:id name"]);
});

test("the search palette lists chats then commands, and runs what is chosen", async ({ page }) => {
  await openShell(page, "", HOME_OF());
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  const options = palette.getByRole("listbox", { name: "Results" }).getByRole("option");
  // Each command's title and second line.
  const settings = (section: string) => [`Settings: ${section}`, "Settings"];
  const commands = [
    ["Add bots", ""], ["New room", ""], ["BotApp Center", ""], ["Create an app", ""], ["Help centre", "Help"], ["Keyboard shortcuts", "Help"], ["Your account", ""], settings("General"),
    settings("Computer"), settings("Permissions"), settings("File storage"), settings("Website"), settings("Templates"),
    // The home's main bot and Builder and its common knowledge are Settings sections (D-119: dfc16f7, 4c94837), and so
    // are its recurring tasks (D-132).
    settings("Main bot and Builder"), settings("Bots' common knowledge"), settings("Recurring tasks"), settings("Vault"),
    settings("Spending"), settings("Mercbot account"), settings("About"), ["Connect accounts", "Search accounts and skills"],
    ["Skills", "Your private skills"], ["Theme: System", "Settings · Appearance"], ["Theme: Light", "Settings · Appearance"],
    ["Theme: Dark", "Settings · Appearance"]
  ];
  await expect(options.filter({ hasText: "Theme: Dark" })).toBeVisible();
  // Each of the person's homes follows Skills ("Home: <name>"); other files' homes come and go meanwhile, so they're
  // checked apart: this one is listed once.
  await expect(options.filter({ hasText: `Home: ${own!.name}` }), "the home is listed").toHaveCount(1);
  // Each option is its title, then its second line (paletteEntries.js), read without the spaces between them.
  const squeeze = (text: string) => text.replace(/\s+/gu, "");
  const all = (await options.allTextContents()).map(squeeze).filter((entry) => !entry.startsWith("Home:"));
  expect(all.slice(-commands.length)).toEqual(commands.map(([title, line]) => squeeze(`${title}${line}`)));
  // Before typing, the person's chats come first: the direct chats with Otto and Vera, each named after its bot.
  expect(all.slice(0, -commands.length).sort(), "the chats before the commands").toEqual(["Otto", "Vera"]);
  await page.keyboard.type("Keyboard");
  await expect(options.first()).toContainText("Keyboard shortcuts");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");

  // A chat by its name comes first, then the bot of that name; the General helper's own tag isn't shown (UX pass,
  // D-241), another template's would be (D-98).
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Otto");
  await expect(options.first()).toHaveText(/^\s*Otto\s*$/u);
  await expect(options.filter({ hasText: /^\s*Otto\s*Bot\s*$/u })).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(shell.chatRow(page, "Otto")).toHaveAttribute("aria-current", "page");
  // A bot's row opens the person's direct chat with it.
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Vera");
  await options.filter({ hasText: /^\s*Vera\s*Bot\s*$/u }).click();
  await expect(palette).toBeHidden();
  await expect(shell.chatRow(page, "Vera")).toHaveAttribute("aria-current", "page");

  // A theme applies at once and is saved to the account, as Settings → Preferences saves it. System puts it back.
  // JSKIT then shows the home's own variant of it (v-theme--workspace-dark), as it does from the start.
  const savedTheme = async () => /"theme":"(\w+)"/u.exec(await (await page.request.get("/api/settings")).text())?.[1];
  cleanup.after(() => systemTheme(page));
  for (const [theme, shown] of [["Dark", "dark"], ["System", "light"]]) {
    await page.keyboard.press("Control+k");
    await page.keyboard.type("Theme");
    await options.filter({ hasText: `Theme: ${theme}` }).click();
    await expect(palette).toBeHidden();
    await expect(page.locator(".v-application")).toHaveClass(new RegExp(`\\bv-theme--(workspace-)?${shown}\\b`, "u"));
    await expect.poll(savedTheme, `the account's theme after Theme: ${theme}`).toBe(theme.toLowerCase());
  }
});

// D-133: the phone's status bar and an installed app's title bar take the background of the theme shown, not only the
// one the page opened with (src/main.js). On a light device: Mercbot's light background, then its dark one once Theme:
// Dark is chosen, and the light one again with System.
test("the status bar's colour follows a theme chosen in the shell", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openShell(page, "", HOME_OF());
  const bar = () => page.locator('meta[name="theme-color"]').evaluateAll((metas) => metas.map((meta) => meta.getAttribute("content")));
  expect(await bar()).toEqual(["#f9f9ff", "#f9f9ff"]);
  const palette = page.getByRole("dialog", { name: "Search" });
  const options = palette.getByRole("listbox", { name: "Results" }).getByRole("option");
  cleanup.after(() => systemTheme(page));
  for (const [theme, colour] of [["Dark", "#111318"], ["System", "#f9f9ff"]]) {
    await page.keyboard.press("Control+k");
    await page.keyboard.type("Theme");
    await options.filter({ hasText: `Theme: ${theme}` }).click();
    await expect(palette).toBeHidden();
    await expect.poll(bar, `the bar after Theme: ${theme}`).toEqual([colour, colour]);
  }
});

test("Connect accounts and skills searches its catalogue and opens an app's page", async ({ page }) => {
  await openShell(page, "", HOME_OF());
  await page.keyboard.press("Control+Shift+m");
  // The dialog is named by the page it shows: Connect accounts, then the app's own.
  const modal = page.getByRole("dialog", { name: /^(Connect accounts|Gmail)$/u });
  await expect(modal.getByRole("heading", { name: "Connect accounts", level: 2 })).toBeVisible();
  await modal.getByRole("textbox", { name: "Search accounts and skills" }).fill("mail");
  const results = modal.getByRole("group", { name: "Search results" });
  await expect(results).toContainText("Accounts");
  await expect(results.getByRole("button").first()).toHaveText("Gmail");
  // "mail" matches more apps than the search shows: it says how many, never the first eight as all there is. The release's
  // catalogue (plugins/) has 27 it matches, Gmail first; which ones match is searchApps', proven where it's written.
  await expect(results.getByRole("status")).toHaveText("Showing 8 of 27 accounts. Type more of a name to narrow them.");
  await results.getByRole("button", { name: "Gmail" }).click();
  await expect(modal.getByRole("heading", { name: /^Gmail/u, level: 2 })).toBeVisible();
  await expect(modal.getByRole("heading", { name: "Accounts", level: 3 })).toBeVisible();
  await modal.getByRole("button", { name: "Connect accounts", exact: true }).click();
  await expect(modal.getByRole("heading", { name: "Connect accounts", level: 2 })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
});

test("Skills opens Your accounts and skills at Private skills, from its shortcut and the search palette, and the sidebar has no Skills button", async ({ page }) => {
  await openShell(page, "", HOME_OF());
  const modal = page.getByRole("dialog", { name: /^(Connect accounts|Your accounts and skills)$/u });
  // Closed with its button: Escape goes to the overlay on top, which may be a tooltip the pointer left behind.
  const close = async () => {
    await modal.getByRole("button", { name: "Close", exact: true }).click();
    await expect(modal).toBeHidden();
  };
  const atSkills = async () => {
    await expect(modal.getByRole("heading", { name: "Your accounts and skills", level: 2 })).toBeVisible();
    await expect(modal.getByRole("heading", { name: "Private skills", level: 3 })).toBeInViewport();
    await expect(modal.getByText("Open a skill to change its name, description or instructions.")).toBeVisible();
    await expect(modal.getByRole("button", { name: /Weekly report/u })).toBeVisible();
    await close();
  };
  // One private skill, as a bot makes one, so Private skills lists it under its hint.
  // Connect accounts' read of its list (`?state=1`), not the installed apps alone the palette reads (`?installed=1`).
  await page.route((url) => url.pathname === `/api${HOME_OF()}/plugins` && url.searchParams.get("installed") !== "1", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const json = await response.json();
    json.skills = [...(json.skills || []), { id: "weekly-report", name: "Weekly report", description: "Sums up the week" }];
    await route.fulfill({ response, json });
  });
  await page.keyboard.press("Control+Alt+w");
  await atSkills();
  // The sidebar's footer has one entry for accounts and skills, Connect accounts, and no Skills button of its own.
  await expect(shell.sidebar(page).getByRole("button", { name: "Skills", exact: true })).toHaveCount(0);
  await expect(shell.sidebar(page).getByRole("button", { name: "Connect accounts", exact: true })).toHaveCount(1);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Skills");
  await page.getByRole("dialog", { name: "Search" }).getByRole("option").filter({ hasText: "Your private skills" }).click();
  await atSkills();
  // Connect accounts itself still opens on its catalogue.
  await page.keyboard.press("Control+Shift+m");
  await expect(modal.getByRole("heading", { name: "Connect accounts", level: 2 })).toBeVisible();
  await close();
});

// New room (D15), which took New chat's place, from its shortcut, with its Name to type in; nothing is made until Create.
// What it offers (Public unless the person picks Private, a Name and Create, no To: line and no bots) is
// tests/client/newChat.vitest.js's, and the page's own New room in chats-people.spec.ts.
test("New room opens from its shortcut with its name to type in, and makes nothing when it's closed", async ({ page }) => {
  const calls = homeCalls(page);
  await openShell(page, "", HOME_OF());
  await page.keyboard.press("Control+Alt+g");
  const newRoom = page.getByRole("dialog", { name: "New room" });
  await expect(newRoom.getByRole("heading", { name: "New room" })).toBeVisible();
  const name = newRoom.getByRole("textbox", { name: "Name" });
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("placeholder", "For example, Kitchen renovation");
  await name.fill("Pinned nobody");
  await newRoom.getByRole("button", { name: "Close", exact: true }).click();
  await expect(newRoom).toBeHidden();
  expect(calls.filter((call) => call === "POST /chats"), "closed before Create, no room is made").toEqual([]);
});

// Two chats made for one test through the API, of the person alone (no bot answers what's written there), the second
// the newer and so the first in the list. `news` writes in the older one, which puts it first; `remove` leaves the
// page first, so it doesn't go on reading them once they're gone (the API guard would see that). The newer opens first
// with no chat in the address only when nothing is pinned and the person has no sections, as in the file's home.
async function twoNewChats(page: Page) {
  const api = await homeApi(page, HOME_OF());
  const { chats, sections } = await api.get("/chats");
  const pinned = chats.filter((chat: { everyone?: boolean; place?: { pinPosition?: number | null } }) => chat.everyone || (chat.place?.pinPosition ?? null) !== null);
  expect({ pinned: pinned.length, sections: sections.length }, "nothing pinned and no sections, so the newest chat is first").toEqual({ pinned: 0, sections: 0 });
  const stamp = Date.now().toString(36);
  const older = await makeChat(page, { title: `Older ${stamp}` }, HOME_OF());
  const newer = await makeChat(page, { title: `Newer ${stamp}` }, HOME_OF());
  return {
    older: { id: String(older.id), name: String(older.title) },
    newer: { id: String(newer.id), name: String(newer.title) },
    async news() {
      await api.post(`/chats/${older.id}/messages`, { text: "Anything new?" });
    },
    async remove() {
      await page.goto("about:blank");
      for (const chat of [older, newer]) await api.del(`/chats/${chat.id}`);
    }
  };
}

// 2026-11-11 review: with nothing named in the address, the chat shown was whichever was first in the list, so another
// one's news moved it there until the person picked one.
test("with no chat in the address, the chat it opened on stays open when another chat's news puts that one first", async ({ page }) => {
  const made = await twoNewChats(page);
  cleanup.after(() => made.remove());
  await openShell(page, "", HOME_OF());
  // The rooms' rows, the newest first (the section's own title and + are buttons too, outside its list).
  const rows = shell.section(page, "Rooms").getByRole("listitem").getByRole("button");
  await expect(rows.first()).toHaveAttribute("aria-label", made.newer.name);
  await expect(shell.chatRow(page, made.newer.name)).toHaveAttribute("aria-current", "page");
  await made.news();
  await expect(rows.first(), "the older chat's news puts it first").toHaveAttribute("aria-label", made.older.name);
  await expect(shell.chatRow(page, made.newer.name), "the chat stays where it opened").toHaveAttribute("aria-current", "page");
  await expect(shell.chat(page)).toHaveAttribute("aria-label", made.newer.name);
  expect(new URL(page.url()).searchParams.has("chat")).toBe(false);
});

// 2026-11-11 review: picking the one already shown added a history entry, so Back could land on an address with
// nothing named, which showed whichever was first by then.
test("picking the chat already shown names it in place, adding no history entry, so Back returns to it", async ({ page }) => {
  const made = await twoNewChats(page);
  cleanup.after(() => made.remove());
  await openShell(page, "", HOME_OF());
  await expect(shell.chatRow(page, made.newer.name)).toHaveAttribute("aria-current", "page");
  const entries = await page.evaluate(() => history.length);
  await shell.chatRow(page, made.newer.name).click();
  await expect(page).toHaveURL(shell.chatInAddress(made.newer.id));
  const named = await page.evaluate(() => history.length);
  expect.soft(named, "no new history entry").toBe(entries);
  await shell.chatRow(page, made.older.name).click();
  await expect(page).toHaveURL(shell.chatInAddress(made.older.id));
  expect(await page.evaluate(() => history.length)).toBe(named + 1);
  await page.goBack();
  await expect(page).toHaveURL(shell.chatInAddress(made.newer.id));
  await expect(shell.chatRow(page, made.newer.name)).toHaveAttribute("aria-current", "page");
});

// A long chat opens on its newest 100 messages, reading no older page until the person scrolls up (its newest drawn first
// and the rest put in above a few a frame, 2a94a71b, is no scroll up); scrolling up brings the older ones above, a page at
// a time, in order and each once. Its 230 messages, the person's and Otto's in turn, are written straight to the database.
test("a long chat opens on its newest messages, and scrolling up brings the older ones in order", async ({ page }) => {
  const otto = await botNamed(page, "Otto", HOME_OF());
  const made = await makeChat(page, { title: `Long chat ${Date.now().toString(36)}`, bots: [String(otto.id)] }, HOME_OF());
  const knex = connectTestDb();
  cleanup.after(async () => {
    await knex.destroy();
    await deleteChat(page, String(made.id));
  });
  const written = await seedLines(knex, { chatId: String(made.id), userId: String(made.madeBy), botId: String(otto.id), count: 230, text: (line) => `Line ${line}` });
  const ours = new Set(written);
  const shown = async () => (await shell.chat(page).locator("[data-message-id]").evaluateAll((items) => items.map((item) => item.getAttribute("data-message-id")))).filter((id) => ours.has(String(id)));
  const olderPages: string[] = [];
  page.on("request", (request) => {
    if (/\/messages\?(.*&)?before=/u.test(request.url())) olderPages.push(request.url());
  });

  await openShell(page, "", HOME_OF());
  await shell.chatRow(page, made.title).click();
  await expect(shell.chat(page).getByText("Line 230", { exact: true })).toBeVisible();
  await expect.poll(shown).toEqual(written.slice(-100));
  expect(olderPages, "opening reads no older page").toEqual([]);

  // Scrolled up with the wheel over the messages, as a person scrolls, until every older page is in.
  await shell.chat(page).getByText("Line 230", { exact: true }).hover();
  await expect.poll(async () => {
    await page.mouse.wheel(0, -100_000);
    return (await shown()).length;
  }).toBe(written.length);
  expect(await shown(), "every message once, in order, across the page boundaries").toEqual(written);
});

// Find in chat on a long chat: the server counts the matches in the pages not loaded yet, so opening find
// reads no older page, and the pages come down to a match only when the person goes to it. Of 230 messages, lines 5,
// 120 and 200 hold the word; the chat opens on lines 131 to 230.
test("find in chat counts the whole chat and brings older pages down only to the match it goes to", async ({ page }) => {
  const otto = await botNamed(page, "Otto", HOME_OF());
  const made = await makeChat(page, { title: `Find chat ${Date.now().toString(36)}`, bots: [String(otto.id)] }, HOME_OF());
  const word = `zq${Date.now().toString(36)}`;
  const holding = new Set([5, 120, 200]);
  const knex = connectTestDb();
  cleanup.after(async () => {
    await knex.destroy();
    await deleteChat(page, String(made.id));
  });
  await seedLines(knex, { chatId: String(made.id), userId: String(made.madeBy), botId: String(otto.id), count: 230, text: (line) => (holding.has(line) ? `Line ${line} ${word}` : `Line ${line}`) });
  const olderPages: string[] = [];
  page.on("request", (request) => {
    if (/\/messages\?(.*&)?before=/u.test(request.url())) olderPages.push(request.url());
  });

  await openShell(page, "", HOME_OF());
  await shell.chatRow(page, made.title).click();
  await expect(shell.chat(page).getByText("Line 230", { exact: true })).toBeVisible();
  await page.keyboard.press("Control+f");
  const find = shell.chat(page).getByRole("search");
  const field = find.getByRole("searchbox", { name: "Find in chat" });
  // Where it is among the matches, as "2/3".
  const counter = find.getByText(/^\d+\/\d+$/u);
  await field.fill(word);
  await expect(counter, "typing jumps to the last match, counting the whole chat").toHaveText("3/3");
  expect(olderPages, "finding reads no older page").toEqual([]);

  await field.press("Shift+Enter");
  await expect(counter).toHaveText("2/3");
  await expect(shell.chat(page).getByText(`Line 120 ${word}`)).toBeInViewport();
  await field.press("Enter");
  await expect(counter).toHaveText("3/3");
  await expect(shell.chat(page).getByText(`Line 200 ${word}`)).toBeInViewport();
  await field.press("Enter");
  await expect(counter, "next wraps round to the first match").toHaveText("1/3");
  await expect(shell.chat(page).getByText(`Line 5 ${word}`)).toBeInViewport();
  await field.press("Shift+Enter");
  await expect(counter, "and previous wraps round to the last").toHaveText("3/3");
  await expect(shell.chat(page).getByText(`Line 200 ${word}`)).toBeInViewport();
});

// Signing in from a bot's connect card: its button opens the explainer, which ends in the same Add account step as
// Connect accounts (D-110), saying a Google window opens and who will use the account (D-111); its button makes the account,
// the home's, opens the app's sign-in for it, and tells the server, which marks the card so the bot finishes its task
// once the app is connected; a card whose app was connected shows Connected instead of its button. The sign-in window
// is the app's own page, so it's only recorded here. The cards are Otto's, in a chat made for the test.
test("signing in from a connect card marks it for the bot to carry on, and a connected card says so", async ({ page }) => {
  await page.addInitScript(() => {
    const opened: string[] = [];
    Object.assign(window, { openedSignIns: opened });
    window.open = ((url?: string | URL) => {
      opened.push(String(url));
      return null;
    }) as typeof window.open;
  });
  const api = await homeApi(page, HOME_OF());
  const { plugins } = await api.get("/plugins");
  const wasInstalled = Boolean(plugins.find((plugin: { id: string, installed?: boolean }) => plugin.id === "google-drive")?.installed);
  const otto = await botNamed(page, "Otto", HOME_OF());
  const made = await makeChat(page, { title: `Connect card ${Date.now().toString(36)}`, bots: [String(otto.id)] }, HOME_OF());
  const knex = connectTestDb();
  let added = "";
  cleanup.after(async () => {
    if (added) await knex("plugin_accounts").where({ id: added }).del();
    await knex.destroy();
    await page.goto("about:blank");
    await api.del(`/chats/${made.id}`);
    if (!wasInstalled) await api.answer("DELETE", "/plugins/google-drive");
  });
  const homeId = await homeOf(knex, String(made.id));
  const homeName = String((await knex("workspaces").where({ id: homeId }).first()).name);
  // A reply's card is for the person whose message started the work (botReplies.js), who alone answers it.
  const madeBy = String((await knex("conversations").where({ id: made.id }).first()).made_by);
  const person = { id: madeBy, name: String((await knex("users").where({ id: madeBy }).first()).display_name) };
  const card = (status: string, task: string) => seedMessage(knex, {
    homeId,
    chatId: String(made.id),
    kind: "connect",
    botId: String(otto.id),
    body: {
      app: "Google Drive",
      plugin: { id: "google-drive", logo: "googledrive", color: "#4285F4", icon: "folder" },
      subtitle: "Let your bot use Google Drive for you",
      footnote: "Your bot asks before anything it can't undo, as Settings → Permissions says. You can remove the account in Connect accounts at any time.",
      button: "Authorize",
      status,
      task,
      for: person
    }
  });
  await card("connected", "save the notes");
  const waiting = await card("waiting", "save the list");

  await openShell(page, "", HOME_OF());
  await shell.chatRow(page, made.title).click();
  // Each card a region named for the app it connects.
  const cards = shell.chat(page).getByRole("region", { name: "Connect Google Drive", exact: true });
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0).getByText("Connected")).toBeVisible();
  await expect(cards.nth(0).getByRole("button")).toHaveCount(0);
  await cards.nth(1).getByRole("button", { name: "Authorize" }).click();
  const step = page.getByRole("dialog", { name: "Connect Google Drive to Mercbot" });
  await expect(step).toContainText("A Google window opens so you can pick the account.");
  // A Drive says its bots reach the whole Drive, not just Mercbot's folder (D-111, 2b810be3).
  await expect(step).toContainText(
    `Everyone in ${homeName}, and their bots, can find, read and change files anywhere in this Drive, not just Mercbot's folder. Keep a private Drive in a home of your own.`
  );
  await expect(step.getByRole("radio")).toHaveCount(0);
  await expect(step.getByRole("button", { name: "Sign in with Google" })).toBeEnabled();
  await step.getByRole("textbox", { name: "Label for the new account (optional)" }).fill("Card");
  await step.getByRole("button", { name: "Sign in with Google" }).click();
  await expect.poll(async () => (await knex("messages").where({ id: waiting }).first()).body.status).toBe("connecting");
  // The account made, the home's, labelled as asked; its sign-in opens in a window of its own, at Connect's page for
  // it in this home (pluginsApi.js openSignIn).
  const account = await knex("plugin_accounts").where({ workspace_id: homeId, plugin_id: "google-drive", name: "Card" }).first();
  added = String(account.id);
  const opened = await page.evaluate(() => (window as unknown as { openedSignIns: string[] }).openedSignIns);
  expect(opened).toEqual([`/account/connect?${new URLSearchParams({ plugin: "google-drive", home: own!.slug, account: added })}`]);
});
