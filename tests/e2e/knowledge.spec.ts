import path from "node:path";
import type { TestInfo } from "@playwright/test";
import { connectTestDb, deleteBot, expect, homeApi, makeBot, makeChat, openShell, shell, test, textContrast, type MadeBot, type Page, keepShot } from "./harness";

// What a bot knows (D-107): the Knowledge section of its card's Details tab (beside its direct chat,
// D-112), under its Instructions. Each test makes its own bot in the owner's fixture home, its direct chat with no
// introduction to sit through, and deletes it. The target's AI is the stand-in model (tools/standInModel.mjs), which,
// asked "What do you know about …?", answers with the first line of its knowledge naming it and where that's from: its
// system prompt's in-mind pieces, or the parts the current state's search found. Run with:
// vibe64-helper playwright --target test-app test tests/e2e/knowledge.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const card = (page: Page, bot: MadeBot) => shell.details(page, `${bot.name}'s card`);
const section = (page: Page, bot: MadeBot) => card(page, bot).getByRole("region", { name: "Knowledge" });
const piece = (page: Page, bot: MadeBot, title: string) => section(page, bot).locator(`[data-knowledge="${title}"]`);
const editor = (page: Page) => page.getByRole("dialog").filter({ has: page.locator(".mb-kedit") });
/** Where a screenshot goes: SHOTS_DIR when a run collects them, else the test's own output folder. */
const shot = (info: TestInfo, name: string) => (process.env.SHOTS_DIR ? path.join(process.env.SHOTS_DIR, name) : info.outputPath(name));

// A long guide, past what's kept in mind (40,000 characters), with one line about Fremantle in its last section.
const GUIDE = [
  ...Array.from({ length: 30 }, (_, at) => `# Aisle ${at + 1}\n\n${"Shelves are stocked from the back, oldest dates in front, labels facing out. ".repeat(28)}`),
  "# Deliveries\n\nDelivery to Fremantle costs $12 and takes two days."
].join("\n\n");

/** The bot's direct chat, past the first-run introduction a new account sees once, with its card open at Knowledge. */
async function openKnowledge(page: Page, bot: MadeBot) {
  await openShell(page, `?chat=${bot.chatId}`);
  await showKnowledge(page, bot);
}

/** The card's Knowledge on the page as it is: the card opened from the chat's header when it isn't showing. */
async function showKnowledge(page: Page, bot: MadeBot) {
  if (!(await card(page, bot).isVisible())) await shell.chat(page).getByRole("button", { name: `${bot.name} details` }).click();
  await card(page, bot).getByRole("tab", { name: "Details" }).click();
  // Loaded: its sentence while it knows nothing, else the list of what it knows (dfc16f7).
  await expect(section(page, bot).locator(".mb-knowledge__sentence, .mb-knowledge__list")).toBeVisible();
  await section(page, bot).scrollIntoViewIfNeeded();
}

/** Sends `text` in the bot's direct chat and resolves once the bot's reply is in. */
async function say(page: Page, bot: MadeBot, text: string) {
  const composer = shell.chat(page).getByRole("textbox", { name: `Message ${bot.name}` });
  const replied = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith(`/chats/${bot.chatId}/reply`));
  await composer.fill(text);
  await composer.press("Enter");
  await replied;
}

/** Pastes a piece of text in the editor and adds it. */
async function addText(page: Page, bot: MadeBot, title: string, text: string) {
  await section(page, bot).getByRole("button", { name: "Add text" }).click();
  const dialog = editor(page);
  await expect(dialog.getByRole("textbox", { name: "Name" })).toBeFocused();
  await dialog.getByRole("textbox", { name: "Name" }).fill(title);
  await dialog.getByRole("textbox", { name: "Text" }).fill(text);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
}

test("Knowledge: short text is always in mind, a long guide is searched first, and the bot says where its answers came from", async ({ page }) => {
  const bot = await makeBot(page, `Sage ${Date.now().toString(36)}`);
  try {
    await openKnowledge(page, bot);
    const known = section(page, bot);
    await expect(known.locator(".mb-knowledge__sentence")).toHaveText("Nothing yet. Add a price list, a manual or a book.");
    // Under it, its rooms memory (D-113): nothing yet for a new bot, then a link to the home's common knowledge.
    const memory = card(page, bot).getByRole("region", { name: "Rooms memory" });
    await expect(memory.locator(".mb-memory__sentence").first()).toHaveText("Nothing yet. It remembers public rooms only, never private chats.");
    await expect(memory).toContainText(`${bot.name} also knows the home's common knowledge`);

    await addText(page, bot, "Opening hours", "We open at 9am on Saturdays.\nWe close at noon on Sundays.");
    await expect(known.locator(".mb-knowledge__sentence"), "no sentence once it knows something").toHaveCount(0);
    await expect(piece(page, bot, "Opening hours")).toContainText("57 characters · Always in mind");
    await expect(known.locator(".mb-knowledge__summary")).toContainText("Always in mind: 57 characters, read with every message.");
    await expect(known.locator(".mb-knowledge__summary"), "57 characters cost less than money shows").toContainText("Adds less than $0.0001 to each message.");

    await addText(page, bot, "Shop guide", GUIDE);
    await expect(piece(page, bot, "Shop guide"), "got ready in the background, then searched").toContainText(`${GUIDE.length.toLocaleString("en")} characters · Searched first`);
    await expect(known.locator(".mb-knowledge__summary")).toContainText("Each message reads only the parts that match.");
    const summary = (await known.locator(".mb-knowledge__summary").textContent()) || "";
    const [, full, cached] = summary.match(/Adds about (\$0\.\d+) to each message(?:, or about (\$0\.\d+) while it's still cached from a recent one)?\./u) || [];
    expect(full, "a search's parts go with each message").toBeTruthy();
    expect(cached, "the cached figure is said only when it reads differently").not.toBe(full);

    // Opened, a piece shows its whole text, to change.
    await piece(page, bot, "Opening hours").getByRole("button").first().click();
    await expect(editor(page).getByRole("textbox", { name: "Text" })).toHaveValue("We open at 9am on Saturdays.\nWe close at noon on Sundays.");
    await editor(page).getByRole("button", { name: "Cancel" }).click();

    await say(page, bot, "What do you know about Saturdays?");
    await expect(shell.chat(page).getByText("We open at 9am on Saturdays. (from «Opening hours»)"), "in mind: from its instructions").toBeVisible();
    await say(page, bot, "What do you know about Fremantle?");
    await expect(shell.chat(page).getByText(/^Delivery to Fremantle costs \$12 and takes two days\. \(from «Shop guide», part \d+ \(Deliveries\)\)$/u),
      "searched first: from the part the turn's search found, with where it's from").toBeVisible();

    // Removed, it's no longer known.
    await piece(page, bot, "Shop guide").getByRole("button", { name: "Remove Shop guide" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
    await expect(piece(page, bot, "Shop guide")).toHaveCount(0);
    await say(page, bot, "What do you know about Fremantle?");
    await expect(shell.chat(page).getByText("My knowledge doesn't say anything about Fremantle.")).toBeVisible();
  } finally {
    await deleteBot(page, bot.id);
  }
});

test("Rooms memory: a bot's card shows what it remembers of its public rooms and links to the home's common knowledge, whose entry's author removes it", async ({ page }) => {
  const bot = await makeBot(page, `Sage ${Date.now().toString(36)}`);
  const stamp = Date.now().toString(36);
  const said = `The tomatoes go in on the fourteenth (${stamp}).`;
  const knex = connectTestDb();
  let entryId: string | null = null;
  let gardenId: string | null = null;
  try {
    const api = await homeApi(page);
    const garden = await makeChat(page, { title: `Garden ${stamp}`, bots: [bot.id] });
    gardenId = String(garden.id);
    await api.post(`/chats/${garden.id}/messages`, { text: said });
    // Another public chat of the bot's, deleted: it forgets it at once and its memory is made again from its other
    // chats, by the serving server straight away (D-113), the target's stand-in model writing it.
    const shed = await makeChat(page, { title: `Shed ${stamp}`, bots: [bot.id] });
    await api.post(`/chats/${shed.id}/messages`, { text: `The mower's blade is blunt (${stamp}).` });
    await api.del(`/chats/${shed.id}`);
    await expect.poll(async () => (await api.get(`/bots/${bot.id}/rooms-memory`)).roomsMemory?.text || "").toContain(said);
    // Common knowledge, as a yes on its card writes it: asked for by the bot's maker, through the bot.
    const made = await knex("bots").where({ id: bot.id }).first();
    expect(made.made_by, "the bot's maker").toBeTruthy();
    const text = `Bins go out on Tuesdays ${stamp}`;
    const [entry] = await knex("common_knowledge")
      .insert({ workspace_id: made.workspace_id, text, by_user_id: made.made_by, via_bot_id: bot.id, from_conversation_id: garden.id })
      .returning("id");
    entryId = String(entry.id);

    await openKnowledge(page, bot);
    const memory = card(page, bot).getByRole("region", { name: "Rooms memory" });
    await expect(memory.locator(".mb-memory__sentence").first()).toContainText("From its public rooms, made ");
    await expect(memory.locator("[data-memory]")).toContainText(said);
    await expect(memory.locator("[data-memory]"), "the deleted chat is forgotten").not.toContainText("blade");
    // The card's link opens Settings at the home's common knowledge.
    await memory.locator("[data-common-knowledge]").click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await expect(settings.getByRole("heading", { name: "Bots' common knowledge" })).toBeVisible();
    const listed = settings.locator(`[data-entry="${text}"]`);
    await expect(listed).toContainText(`via ${bot.name}`);

    await listed.getByRole("button", { name: `Remove from common knowledge: ${text}` }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "Remove from common knowledge?" });
    await expect(dialog).toContainText(`Every bot stops reading it from its next reply: “${text}”`);
    await dialog.getByRole("button", { name: "Remove" }).click();
    await expect(listed).toHaveCount(0);
    const kept = await knex("common_knowledge").where({ id: entryId }).first();
    expect(kept.removed_at, "kept, as removed").toBeTruthy();
    expect(String(kept.removed_by), "by its author").toBe(String(made.made_by));
  } finally {
    if (entryId) await knex("common_knowledge").where({ id: entryId }).del();
    await knex.destroy();
    if (gardenId) await (await homeApi(page)).del(`/chats/${gardenId}`);
    await deleteBot(page, bot.id);
  }
});

test("Knowledge: a file is added from the computer and read; one that can't be says what to do and offers Try again", async ({ page }) => {
  const bot = await makeBot(page, `Sage ${Date.now().toString(36)}`);
  try {
    await openKnowledge(page, bot);
    await section(page, bot).getByLabel("Add file").setInputFiles([
      { name: "Price list.txt", mimeType: "text/plain", buffer: Buffer.from("Bread: $5\nMilk: $2\n") },
      { name: "Backup.zip", mimeType: "application/zip", buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0x08, 0, 1, 2, 3]) }
    ]);
    await expect(piece(page, bot, "Price list.txt")).toContainText("18 characters · Always in mind");
    await expect(piece(page, bot, "Backup.zip")).toContainText("Mercbot can't read text from this kind of file. Add a document, PDF, spreadsheet, presentation or text file, or paste the text.");
    await expect(piece(page, bot, "Backup.zip").getByRole("button", { name: "Try again" })).toBeVisible();
    await say(page, bot, "What do you know about milk?");
    await expect(shell.chat(page).getByText("Milk: $2 (from «Price list.txt»)")).toBeVisible();
    // It's in the bot's own files for everyone (no chat's), in Knowledge.
    const listed = await (await homeApi(page)).get(`/files?folder=${encodeURIComponent("/files/bot/Knowledge")}&bot=${bot.id}`);
    expect(JSON.stringify(listed)).toContain("Price list.txt");
  } finally {
    await deleteBot(page, bot.id);
  }
});

// The section and its editor beside the card's other sections, at desktop and phone width, light and dark.
test("Knowledge looks like the rest of the app, on a desktop and a phone, light and dark", async ({ page }, info) => {
  const bot = await makeBot(page, `Sage ${Date.now().toString(36)}`);
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await openKnowledge(page, bot);
    await keepShot(page, shot(info, "knowledge-empty-desktop-light.png"));
    const api = await homeApi(page);
    for (const data of [{ title: "Opening hours", text: "We open at 9am on Saturdays." }, { title: "Shop guide", text: GUIDE }]) {
      await api.post(`/bots/${bot.id}/knowledge`, data);
    }
    // Read again once, with what was added; each width and scheme is then the same page, resized and repainted in place.
    await openKnowledge(page, bot);
    for (const [width, height, device] of [[1440, 900, "desktop"], [390, 844, "phone"]] as const) {
      await page.setViewportSize({ width, height });
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await expect(page.locator(".v-application")).toHaveClass(new RegExp(`\\bv-theme--(workspace-)?${scheme}\\b`, "u"));
        await showKnowledge(page, bot);
        await expect(piece(page, bot, "Shop guide")).toContainText("Searched first");
        // The section's summary reads clearly in each scheme (WCAG's 4.5:1 for body text).
        const summary = section(page, bot).locator(".mb-knowledge__summary p").first();
        await expect(summary).toBeVisible();
        expect(await textContrast(summary), `the summary reads clearly (${device}, ${scheme})`).toBeGreaterThanOrEqual(4.5);
        const box = await section(page, bot).boundingBox();
        expect(box && box.x >= 0 && box.x + box.width <= width + 1, `the section fits the ${device}'s width`).toBe(true);
        await keepShot(page, shot(info, `knowledge-${device}-${scheme}.png`));
        await section(page, bot).getByRole("button", { name: "Add text" }).click();
        await editor(page).getByRole("textbox", { name: "Text" }).fill("Our returns policy: 30 days with a receipt.");
        // The shot is of the editor where it settles, its opening transition (the dialog's and its scrim's) over.
        const opening = page.locator(".v-overlay--active").filter({ has: page.locator(".mb-kedit") });
        await expect.poll(() => opening.evaluate((overlay) => overlay.getAnimations({ subtree: true }).filter((one) => one.playState === "running").length)).toBe(0);
        await keepShot(page, shot(info, `knowledge-editor-${device}-${scheme}.png`));
        // Escape doesn't lose what was typed: it asks first, and only Discard lets it go.
        await page.keyboard.press("Escape");
        await page.getByRole("dialog", { name: "Discard this text?" }).getByRole("button", { name: "Discard", exact: true }).click();
        await expect(editor(page)).toBeHidden();
      }
    }
  } finally {
    await deleteBot(page, bot.id);
  }
});
