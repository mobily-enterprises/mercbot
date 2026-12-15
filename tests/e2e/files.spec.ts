import { cleanupAfterEach, connectTestDb, expect, expectRefusal, homeApi, makeBot, newHome, openShell, removeHome, shell, test, type Page, keepShot } from "./harness";

// The file browser (D-47, D-112 R6), on the Test Preview target: in the direct chat with a bot of the test's own, its
// card's Files opens at the bot's own files, with the places as a picker (the card is narrow); a file uploaded into This
// chat is moved to Home files with Move to…, seen on the home's Files page with the places column beside it, renamed,
// copied to the bot's files with Copy to… (the original staying), dragged onto the bot (a move), and deleted. In a home
// of the test's own, so its places are this test's alone: in the fixtures' home, the bots other files leave there come
// before the test's bot in the places, which then lie out of the place picker's view (Vuetify draws only the options in
// view) and out of the window beside the files a file is dragged from. The home goes after the test, with whatever of
// the file is left in its Home files, however the test ends. Run with:
// vibe64-helper playwright --target test-app test tests/e2e/files.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

/** A file's row in the browser: the list item with its name. */
const row = (page: Page, name: string) => page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
/** The folder the browser is at: its crumb, the current location among the "<place> folders" crumbs. */
const crumbHere = (scope: Page | ReturnType<Page["locator"]>) => scope.getByRole("navigation", { name: / folders$/u }).locator("[aria-current='location']");
const place = (page: Page, label: string) => page.getByRole("navigation", { name: "Places" }).getByRole("button", { name: label, exact: true });

async function chooseFromMenu(page: Page, name: string, item: string) {
  await row(page, name).getByRole("button", { name: `More for ${name}` }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/**
 * The place picker ("Move <name> to…", "Copy <name> to…"): its place, then its button ("Copy here", "Move here"). Its
 * "Place" field opens from the keyboard (Enter), as Vuetify draws the field's choice over the combobox, which a pointer's
 * click lands on; the folder it's at is the current location among its crumbs.
 */
async function pick(page: Page, heading: string, placeLabel: string, action: string) {
  const dialog = page.getByRole("dialog", { name: heading });
  await dialog.getByRole("combobox", { name: "Place" }).press("Enter");
  await page.getByRole("option", { name: placeLabel, exact: true }).click();
  await expect(dialog.getByRole("navigation", { name: "Folders" }).locator("[aria-current='location']")).toHaveText(placeLabel);
  await dialog.getByRole("button", { name: action }).click();
}

test("a file moves from a chat's folder to Home files, is renamed, copied, dragged to a bot's files and deleted", async ({ page }, info) => {
  const knex = connectTestDb();
  const home = await newHome(page, `Files ${Date.now().toString(36)}`);
  const homeId = String((await knex("workspaces").where({ slug: home.slug }).first("id")).id);
  const name = `notes-${Date.now()}.txt`;
  const renamed = `renamed-${name}`;
  let botId = "";
  cleanup.after(async () => {
    // Whatever of the file a failed test left in Home files goes, and the bot with its files and chats; one that's gone
    // already is refused, which is no matter here. Then the home.
    if (!page.isClosed()) {
      if (page.url() !== "about:blank") await page.goto("about:blank");
      const api = await homeApi(page, home.path);
      for (const left of [name, renamed]) await api.answer("DELETE", `/files?path=${encodeURIComponent(`/files/shared/${left}`)}`);
      if (botId) await api.answer("DELETE", `/bots/${botId}`);
    }
    await removeHome(knex, homeId, { page });
    await knex.destroy();
  });
  const bot = await makeBot(page, `Filer ${Date.now().toString(36)}`, { home: home.path });
  botId = bot.id;
  const own = `${bot.name}'s files`;
  // In a direct chat Details is the bot's card: its Files opens at the bot's own files, the places a picker above them.
  // A page of the test's own has the details closed (the person's preference, until they open them): its chip opens them.
  await openShell(page, `?chat=${bot.chatId}`, home.path);
  await shell.chatChip(page, bot.name).click();
  const card = shell.botCard(page, bot.name);
  await expect(card).toBeVisible();
  await card.getByRole("tab", { name: "Files" }).click();
  // A bot's files are "<Name>'s files" in a picker and its folders' first crumb (905ca08, feaed2c); "<Name>" in the column.
  await expect(crumbHere(card)).toHaveText(own);
  // The place picker, opened from the keyboard as pick() opens its own.
  await card.getByRole("combobox", { name: "Place" }).press("Enter");
  for (const label of ["This chat", "Home files", own]) await expect(page.getByRole("option", { name: label, exact: true })).toBeVisible();
  await page.getByRole("option", { name: "This chat", exact: true }).click();
  await expect(crumbHere(card)).toHaveText("This chat");
  await expect(card).not.toContainText(new RegExp(`Just me|Everyone using ${bot.name}`, "u"));

  // Upload into This chat.
  const chooser = page.waitForEvent("filechooser");
  await card.getByRole("button", { name: "Upload to This chat" }).click();
  await (await chooser).setFiles({ name, mimeType: "text/plain", buffer: Buffer.from("hello from the test") });
  await expect(row(page, name)).toBeVisible();
  await keepShot(page, info.outputPath("chat-files.png"));

  // Move it to Home files: the place picker, then Move here. Out of a private chat it asks first (D-120, 905ca08): the
  // server's 409 until Move, the question's yes, sends it again, confirmed.
  expectRefusal(`409 POST /api${home.path}/files/transfer`);
  await chooseFromMenu(page, name, "Move to…");
  await pick(page, `Move ${name} to…`, "Home files", "Move here");
  const question = shell.question(page, "Let more people see it?");
  await expect(question).toBeVisible();
  await expect(question.getByText("Everyone who can open Home files will see this file.", { exact: true })).toBeVisible();
  await question.getByRole("button", { name: "Move", exact: true }).click();
  await expect(row(page, name)).toHaveCount(0);

  // The home's Files page, from the sidebar's Home files: the places column, at Home files, with the file there.
  await shell.sidebar(page).getByRole("button", { name: "Home files", exact: true }).click();
  // The place open is in its address, so a reload comes back to it.
  await expect(page).toHaveURL(new RegExp(`${home.path}/files\\?place=home$`, "u"));
  await expect(place(page, "Home files")).toHaveAttribute("aria-current", "true");
  await expect(place(page, bot.name)).toBeVisible();
  await expect(row(page, name)).toBeVisible();
  await keepShot(page, info.outputPath("home-files.png"));
  await chooseFromMenu(page, name, "Rename");
  const renaming = page.getByRole("dialog", { name: "Rename" });
  await renaming.getByRole("textbox", { name: "Name" }).fill(renamed);
  await renaming.getByRole("button", { name: "Rename" }).click();
  await expect(row(page, renamed)).toBeVisible();

  // Copy to… the bot's files: the original stays.
  await chooseFromMenu(page, renamed, "Copy to…");
  await pick(page, `Copy ${renamed} to…`, own, "Copy here");
  await expect(row(page, renamed)).toBeVisible();
  await place(page, bot.name).click();
  await expect(crumbHere(page)).toHaveText(own);
  await expect(row(page, renamed)).toBeVisible();
  await chooseFromMenu(page, renamed, "Delete");
  await page.getByRole("button", { name: /^Delete$/u }).click();
  await expect(row(page, renamed)).toHaveCount(0);

  // Dragged onto the bot, without a key held: a move.
  await place(page, "Home files").click();
  await expect(row(page, renamed)).toBeVisible();
  await row(page, renamed).dragTo(place(page, bot.name));
  await expect(row(page, renamed)).toHaveCount(0);
  await place(page, bot.name).click();
  await expect(row(page, renamed)).toBeVisible();
  await chooseFromMenu(page, renamed, "Delete");
  await page.getByRole("button", { name: /^Delete$/u }).click();
  await expect(row(page, renamed)).toHaveCount(0);

  // The same page on a phone: the places are a picker at the top.
  const desk = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("combobox", { name: "Place" })).toBeVisible();
  await keepShot(page, info.outputPath("home-files-phone.png"));
  if (desk) await page.setViewportSize(desk);
});
