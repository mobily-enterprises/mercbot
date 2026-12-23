import { cleanupAfterEach, connectTestDb, deleteBot, expect, HOME, homeApi, keepShot, keepsShots, makeBot, makeChat, openShell, say, shell, shotPath, test, textContrast, type MadeBot, type Page } from "./harness";

// What a bot knows (D-107): the Knowledge section of its card's Details tab (beside its direct chat,
// D-112), under its Instructions. Each test makes its own bot in the owner's fixture home, its direct chat with no
// introduction to sit through, and deletes it. The target's AI is the stand-in model (tools/standInModel.mjs), which,
// asked "What do you know about …?", answers with the first line of its knowledge naming it and where that's from: its
// system prompt's in-mind pieces, or the parts the current state's search found. Run with:
// vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/knowledge.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

const section = (page: Page, bot: MadeBot) => shell.botCard(page, bot.name).getByRole("region", { name: "Knowledge" });
/** A piece of what the bot knows: its row in the list, by its title. */
const piece = (page: Page, bot: MadeBot, title: string) =>
  section(page, bot).getByRole("list", { name: "What it knows" }).getByRole("listitem").filter({ has: page.getByText(title, { exact: true }) });
/** Knowledge's editor, named by what it edits: a new piece's "Add text to <bot>'s knowledge", else the piece's title. */
const editor = (page: Page, bot: MadeBot, title = `Add text to ${bot.name}'s knowledge`) => page.getByRole("dialog", { name: title, exact: true });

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
  if (!(await shell.botCard(page, bot.name).isVisible())) await shell.chatChip(page, bot.name).click();
  await shell.botCard(page, bot.name).getByRole("tab", { name: "Details" }).click();
  // Loaded: Add text shows once what it knows is read, as a sentence while it knows nothing or the list (dfc16f7).
  await expect(section(page, bot).getByRole("button", { name: "Add text" })).toBeVisible();
  await section(page, bot).scrollIntoViewIfNeeded();
}

/** Pastes a piece of text in the editor and adds it. */
async function addText(page: Page, bot: MadeBot, title: string, text: string) {
  await section(page, bot).getByRole("button", { name: "Add text" }).click();
  const dialog = editor(page, bot);
  await expect(dialog.getByRole("textbox", { name: "Name" })).toBeFocused();
  await dialog.getByRole("textbox", { name: "Name" }).fill(title);
  await dialog.getByRole("textbox", { name: "Text" }).fill(text);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
}

// What's kept in mind and what's searched first are two tests, each with its own bot (test pass, 2026-12-12: the two in
// one test took 17 s beside eight other specs, and 33 s in a busier run).
test("Knowledge: a short text is always in mind, opens to its whole text, and the bot answers from it saying where from", async ({ page }) => {
  const bot = await makeBot(page, `Sage ${Date.now().toString(36)}`);
  cleanup.after(() => deleteBot(page, bot.id));
  await openKnowledge(page, bot);
  const known = section(page, bot);
  const nothing = known.getByText("Nothing yet. Add a price list, a manual or a book.", { exact: true });
  await expect(nothing).toBeVisible();
  // Under it, its rooms memory (D-113): nothing yet for a new bot, then a link to the home's common knowledge.
  const memory = shell.botCard(page, bot.name).getByRole("region", { name: "Rooms memory" });
  await expect(memory.getByText("Nothing yet. It remembers public rooms only, never private chats.", { exact: true })).toBeVisible();
  await expect(memory).toContainText(`${bot.name} also knows the home's common knowledge`);

  await addText(page, bot, "Opening hours", "We open at 9am on Saturdays.\nWe close at noon on Sundays.");
  await expect(nothing, "no sentence once it knows something").toHaveCount(0);
  await expect(piece(page, bot, "Opening hours").getByText("57 characters · Always in mind", { exact: true })).toBeVisible();
  await expect(known.getByText("Always in mind: 57 characters, read with every message.", { exact: true })).toBeVisible();
  // Mercbot keeps no price list (D-272): what Knowledge adds to a message isn't known, never a guess.
  await expect(known.getByText("What it adds to each message isn't known here.", { exact: true }), "its cost isn't known").toBeVisible();

  // Opened, a piece shows its whole text, to change.
  await piece(page, bot, "Opening hours").getByRole("button", { name: /^Opening hours/u }).click();
  const opened = editor(page, bot, "Opening hours");
  await expect(opened.getByRole("textbox", { name: "Text" })).toHaveValue("We open at 9am on Saturdays.\nWe close at noon on Sundays.");
  await opened.getByRole("button", { name: "Cancel" }).click();

  await say(page, bot, "What do you know about Saturdays?");
  await expect(shell.chat(page).getByText("We open at 9am on Saturdays. (from «Opening hours»)"), "in mind: from its instructions").toBeVisible();
});

test("Knowledge: a long guide is searched first, the bot answers from the part its search found, and once removed it's no longer known", async ({ page }) => {
  const bot = await makeBot(page, `Sage ${Date.now().toString(36)}`);
  cleanup.after(() => deleteBot(page, bot.id));
  await openKnowledge(page, bot);
  const known = section(page, bot);
  await addText(page, bot, "Shop guide", GUIDE);
  const guideSize = GUIDE.length.toLocaleString("en");
  await expect(piece(page, bot, "Shop guide").getByText(`${guideSize} characters · Searched first`, { exact: true }), "got ready in the background, then searched").toBeVisible();
  await expect(known.getByText(`Searched first: ${guideSize} characters. Each message reads only the parts that match.`, { exact: true })).toBeVisible();
  await expect(known.getByText("What it adds to each message isn't known here.", { exact: true }), "a search's parts go with each message, at a cost not known").toBeVisible();

  await say(page, bot, "What do you know about Fremantle?");
  // The guide splits into 31 parts (botKnowledge.js splitIntoParts): an aisle a part, Deliveries the last.
  await expect(shell.chat(page).getByText("Delivery to Fremantle costs $12 and takes two days. (from «Shop guide», part 31 (Deliveries))", { exact: true }),
    "searched first: from the part the turn's search found, with where it's from").toBeVisible();

  // Removed, it's no longer known.
  await piece(page, bot, "Shop guide").getByRole("button", { name: "Remove Shop guide" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(piece(page, bot, "Shop guide")).toHaveCount(0);
  await say(page, bot, "What do you know about Fremantle?");
  await expect(shell.chat(page).getByText("My knowledge doesn't say anything about Fremantle.")).toBeVisible();
});

test("Rooms memory: a bot's card shows what it remembers of its public rooms and links to the home's common knowledge, whose entry's author removes it", async ({ page }) => {
  const bot = await makeBot(page, `Sage ${Date.now().toString(36)}`);
  cleanup.after(() => deleteBot(page, bot.id));
  const stamp = Date.now().toString(36);
  const said = `The tomatoes go in on the fourteenth (${stamp}).`;
  const knex = connectTestDb();
  cleanup.after(() => knex.destroy());
  const api = await homeApi(page);
  const garden = await makeChat(page, { title: `Garden ${stamp}`, bots: [bot.id] });
  cleanup.after(async () => (await homeApi(page)).del(`/chats/${garden.id}`));
  await api.post(`/chats/${garden.id}/messages`, { text: said });
  // Another public chat of the bot's, deleted: it forgets it at once and its memory is made again from its other
  // chats, by the serving server straight away (D-113), the target's stand-in model writing it.
  const shed = await makeChat(page, { title: `Shed ${stamp}`, bots: [bot.id] });
  await api.post(`/chats/${shed.id}/messages`, { text: `The mower's blade is blunt (${stamp}).` });
  await api.del(`/chats/${shed.id}`);
  await expect.poll(async () => (await api.get(`/bots/${bot.id}/rooms-memory`)).roomsMemory?.text || "").toContain(said);
  const { roomsMemory } = await api.get(`/bots/${bot.id}/rooms-memory`);
  expect(roomsMemory.text, "the deleted chat is forgotten").not.toContain("blade");
  // Common knowledge, as a yes on its card writes it: asked for by the bot's maker, through the bot. The test made the
  // bot as the copy's one person, the fixtures' home's owner.
  const made = await knex("bots").where({ id: bot.id }).first();
  const owner = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first("id", "owner_user_id");
  expect([String(made.made_by), String(made.workspace_id)], "the bot's maker, in the fixtures' home").toEqual([String(owner.owner_user_id), String(owner.id)]);
  const text = `Bins go out on Tuesdays ${stamp}`;
  const [entry] = await knex("common_knowledge")
    .insert({ workspace_id: made.workspace_id, text, by_user_id: made.made_by, via_bot_id: bot.id, from_conversation_id: garden.id })
    .returning("id");
  const entryId = String(entry.id);
  cleanup.after(() => knex("common_knowledge").where({ id: entryId }).del());

  await openKnowledge(page, bot);
  const memory = shell.botCard(page, bot.name).getByRole("region", { name: "Rooms memory" });
  // When it was made, as the page writes a moment in its language (useRoomsMemory.js madeLine).
  const madeAt = await page.evaluate((at) => new Intl.DateTimeFormat(navigator.language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(at)), roomsMemory.madeAt);
  await expect(memory.getByText(`From its public rooms, made ${madeAt}. Never private chats.`, { exact: true })).toBeVisible();
  // What it remembers, as the server keeps it, formatted as a reply is (26625d0c): the room's heading, then what was said.
  const [room, remembered, ...more] = roomsMemory.text.split("\n");
  expect([room, remembered.endsWith(said), more], "the server's memory: the room it's from, then what was said there").toEqual([`## Garden ${stamp}`, true, []]);
  await expect(memory.getByRole("heading", { name: `Garden ${stamp}`, level: 2, exact: true })).toBeAttached();
  await expect(memory.getByText(remembered, { exact: true }), "what it remembers, as the server keeps it").toBeAttached();
  // The card's link opens Settings at the home's common knowledge.
  await memory.getByRole("button", { name: `${bot.name} also knows the home's common knowledge` }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Bots' common knowledge" })).toBeVisible();
  const listed = settings.getByRole("list", { name: "Common knowledge" }).getByRole("listitem").filter({ has: page.getByText(text, { exact: true }) });
  await expect(listed).toContainText(`via ${bot.name}`);

  await listed.getByRole("button", { name: `Remove from common knowledge: ${text}` }).click();
  const dialog = shell.question(page, "Remove from common knowledge?");
  await expect(dialog).toContainText(`Every bot stops reading it from its next reply: “${text}”`);
  await dialog.getByRole("button", { name: "Remove" }).click();
  await expect(listed).toHaveCount(0);
  const kept = await knex("common_knowledge").where({ id: entryId }).first();
  expect(kept.removed_at, "kept, as removed").toBeInstanceOf(Date);
  expect(String(kept.removed_by), "by its author").toBe(String(made.made_by));
});

test("Knowledge: a file is added from the computer and read; one that can't be says what to do and offers Try again", async ({ page }) => {
  const bot = await makeBot(page, `Sage ${Date.now().toString(36)}`);
  cleanup.after(() => deleteBot(page, bot.id));
  await openKnowledge(page, bot);
  await section(page, bot).getByLabel("Add file").setInputFiles([
    { name: "Price list.txt", mimeType: "text/plain", buffer: Buffer.from("Bread: $5\nMilk: $2\n") },
    { name: "Backup.zip", mimeType: "application/zip", buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0x08, 0, 1, 2, 3]) }
  ]);
  await expect(piece(page, bot, "Price list.txt").getByText("18 characters · Always in mind", { exact: true })).toBeVisible();
  await expect(piece(page, bot, "Backup.zip").getByText("Mercbot can't read text from this kind of file. Add a document, PDF, spreadsheet, presentation or text file, or paste the text.", { exact: true })).toBeVisible();
  await expect(piece(page, bot, "Backup.zip").getByRole("button", { name: "Try again" })).toBeVisible();
  await say(page, bot, "What do you know about milk?");
  await expect(shell.chat(page).getByText("Milk: $2 (from «Price list.txt»)")).toBeVisible();
  // Both files are in the bot's own files for everyone (no chat's), in Knowledge, the one that couldn't be read too, to
  // try again.
  const listed = await (await homeApi(page)).get(`/files?folder=${encodeURIComponent("/files/bot/Knowledge")}&bot=${bot.id}`);
  expect([listed.path, listed.entries.map((entry: { path: string, size: number }) => [entry.path, entry.size]).sort()]).toEqual([
    "/files/bot/Knowledge", [["/files/bot/Knowledge/Backup.zip", 13], ["/files/bot/Knowledge/Price list.txt", 19]]
  ]);
});

// The section and its editor beside the card's other sections, at desktop and phone width, light and dark: pictures for
// a person to look at (keepShot), and what each width and scheme checks. The summary's contrast is read in each scheme;
// the section's fit and its editor once at each width, the editor pictured in each scheme in place (test pass,
// 2026-12-12: the editor opened again for each scheme took half the test's 12 s).
test("at a desktop's and a phone's width, light and dark, Knowledge's summary reads clearly, the section fits, and Escape in its editor asks before discarding", async ({ page }, info) => {
  const bot = await makeBot(page, `Sage ${Date.now().toString(36)}`);
  cleanup.after(() => deleteBot(page, bot.id));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "light" });
  await openKnowledge(page, bot);
  await keepShot(page, shotPath(info, "knowledge-empty-desktop-light.png"));
  const api = await homeApi(page);
  for (const data of [{ title: "Opening hours", text: "We open at 9am on Saturdays." }, { title: "Shop guide", text: GUIDE }]) {
    await api.post(`/bots/${bot.id}/knowledge`, data);
  }
  // Read again once, with what was added; each width and scheme is then the same page, resized and repainted in place.
  await openKnowledge(page, bot);
  for (const [width, height, device] of [[1440, 900, "desktop"], [390, 844, "phone"]] as const) {
    await page.setViewportSize({ width, height });
    await showKnowledge(page, bot);
    await expect(piece(page, bot, "Shop guide").getByText(`${GUIDE.length.toLocaleString("en")} characters · Searched first`, { exact: true })).toBeVisible();
    const box = await section(page, bot).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= width + 1, `the section fits the ${device}'s width`).toBe(true);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator(".v-application")).toHaveClass(new RegExp(`\\bv-theme--(workspace-)?${scheme}\\b`, "u"));
      // The section's summary reads clearly in each scheme (WCAG's 4.5:1 for body text): its first line.
      const summary = section(page, bot).getByText("Always in mind: 28 characters, read with every message.", { exact: true });
      await expect(summary).toBeVisible();
      expect(await textContrast(summary), `the summary reads clearly (${device}, ${scheme})`).toBeGreaterThanOrEqual(4.5);
      await keepShot(page, shotPath(info, `knowledge-${device}-${scheme}.png`));
    }
    await page.emulateMedia({ colorScheme: "light" });
    await section(page, bot).getByRole("button", { name: "Add text" }).click();
    await editor(page, bot).getByRole("textbox", { name: "Text" }).fill("Our returns policy: 30 days with a receipt.");
    // The editor where it settles, its opening transition (the dialog's and its scrim's) over: the animations of
    // Vuetify's overlay, which is the dialog itself (named on <v-dialog>), as the transition is the overlay's own.
    const opening = editor(page, bot);
    await expect.poll(() => opening.evaluate((overlay) => overlay.getAnimations({ subtree: true }).filter((one) => one.playState === "running").length)).toBe(0);
    if (keepsShots()) {
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await expect(page.locator(".v-application")).toHaveClass(new RegExp(`\\bv-theme--(workspace-)?${scheme}\\b`, "u"));
        await keepShot(page, shotPath(info, `knowledge-editor-${device}-${scheme}.png`));
      }
      await page.emulateMedia({ colorScheme: "light" });
    }
    // Escape doesn't lose what was typed: it asks first, and only Discard lets it go.
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Discard this text?" }).getByRole("button", { name: "Discard", exact: true }).click();
    await expect(editor(page, bot)).toBeHidden();
  }
});
