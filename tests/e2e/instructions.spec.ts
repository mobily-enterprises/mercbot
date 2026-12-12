import { deleteBot, expect, expectRefusal, HOME, homeApi, keepShot, keepsShots, makeBot, openShell, say, shell, shotPath, test, type MadeBot, type Page } from "./harness";

// A bot's Instructions (D-98): in the Details of its card (beside its direct chat, D-112), the template it
// points at (read-only, with Change template) and its own additions, which the bot also changes on a card in a chat
// when asked. Each test makes its own bot in the owner's fixture home, its direct chat with no introduction to sit
// through, and deletes it. The target's AI is the stand-in model (tools/standInModel.mjs), which says a bot's additions
// as its system prompt has them when asked "What are your additions?", and calls change_additions when told "Change
// your additions to: …". Run with:
// vibe64-helper playwright --target test-app test tests/e2e/instructions.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const additions = (page: Page, bot: MadeBot) => shell.botCard(page, bot.name).getByRole("button", { name: "Edit additions" });
/** The card's Instructions: a region of its own. */
const instructions = (page: Page, bot: MadeBot) => shell.botCard(page, bot.name).getByRole("region", { name: "Instructions" });

/** The general template's instructions, as Details shows them (packages/bots/src/server/templates.js). */
const GENERAL = "You have no particular job: help with whatever the people you work for ask, in everyday life and at work alike.";
/** What Pantry, the meals template, says it does after its greeting's "Hi {firstName}, I'm {name}." (bot-templates/weekly-meal-planner.json). */
const PANTRY_DOES = "I plan the week's dinners and write the shopping list, grouped by aisle. Tell me what you need, for example \"plan dinners for this week\", \"what can I make with chicken and rice?\" or \"we're vegetarian on Mondays\".";

/** A change of additions a bot proposes, on its card in the chat: a region named by its question. */
const changeCard = (page: Page) => shell.chat(page).getByRole("region", { name: "Shall I change my additions to this?", exact: true });

/** The bot's card, from its direct chat's details, at its Details tab. */
async function showCard(page: Page, bot: MadeBot) {
  await shell.chatChip(page, bot.name).click();
  await shell.botCard(page, bot.name).getByRole("tab", { name: "Details" }).click();
  await expect(shell.botCard(page, bot.name).getByText("Instructions", { exact: true })).toBeVisible();
}

/** The bot's direct chat, past the first-run introduction a new account sees once, with its card open beside it. */
async function openDetails(page: Page, bot: MadeBot) {
  await openShell(page, `?chat=${bot.chatId}`);
  await showCard(page, bot);
}

// Editing the additions in Details and the bot reading and changing them in its chat are two tests, each with its own
// bot (test pass, 2026-12-12: the two in one test took 16 s beside eight other specs, and 40 s in a busier run).
test("Details shows the bot's template read-only and its additions, which Cancel leaves, a too long one is refused, and Save keeps", async ({ page }) => {
  const bot = await makeBot(page, `Quill ${Date.now().toString(36)}`);
  try {
    await openDetails(page, bot);
    const panel = shell.botCard(page, bot.name);
    const section = instructions(page, bot);
    // A bot made with nothing in mind is a general bot, from Mercbot's library, with nothing added.
    await expect(section.getByText("This bot is a general bot, with nothing added yet.", { exact: true })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Template general from Mercbot's library. Open its instructions" }), "its tag under its name").toBeVisible();
    await expect(section.getByText(/Mercbot's library( · Tested .+)?$/u)).toBeVisible();
    await expect(section.getByText(GENERAL, { exact: true })).toBeVisible();
    await expect(section.getByText("Read-only: the bot never changes it", { exact: true }), "the template is read-only").toBeAttached();
    await expect(additions(page, bot)).toHaveText("Nothing added. Tweaks here apply only to this bot.");
    await expect(section.getByRole("textbox"), "nothing to type in until Edit additions: the template has no box").toHaveCount(0);

    // Cancel leaves them as they were.
    await additions(page, bot).click();
    const box = panel.getByRole("textbox", { name: "Additions" });
    await expect(box).toBeFocused();
    await box.fill("Never mind.");
    await panel.getByRole("button", { name: "Cancel" }).click();
    await expect(additions(page, bot)).toHaveText("Nothing added. Tweaks here apply only to this bot.");

    // Too long: refused in the server's words, under the box, and nothing changes.
    await additions(page, bot).click();
    expectRefusal(`400 PATCH /api${HOME}/bots/${bot.id}`);
    await box.fill("x".repeat(20001));
    await panel.getByRole("button", { name: "Save" }).click();
    await expect(panel.getByRole("alert")).toHaveText("Additions can be up to 20,000 characters, and these are 20,001. Keep the rules it follows every time here, " +
      "and put long reference material in its Knowledge, where a long piece is searched when it's needed.");
    await expect(box, "still open to fix").toBeVisible();

    const rules = "Reply in British English.\nAlways ask before booking anything.";
    await box.fill(rules);
    const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && new URL(response.url()).pathname.endsWith(`/bots/${bot.id}`));
    await panel.getByRole("button", { name: "Save" }).click();
    expect((await saved).request().postDataJSON()).toEqual({ additions: rules });
    await expect(page.getByText("Additions saved")).toBeVisible();
    await expect(additions(page, bot)).toHaveText(rules);
    await expect(panel.getByRole("button", { name: "Template general from Mercbot's library, with additions. Open its instructions" }), "its tag gets its +").toBeVisible();
    await expect(section.getByText("This bot is a general bot, plus its own additions.", { exact: true })).toBeVisible();

    await page.reload();
    await showCard(page, bot);
    await expect(additions(page, bot)).toHaveText(rules);
  } finally {
    await deleteBot(page, bot.id);
  }
});

test("every reply reads the bot's additions, and asked in the chat it shows a change on a card, made only on the person's yes", async ({ page }) => {
  const bot = await makeBot(page, `Quill ${Date.now().toString(36)}`);
  const rules = "Reply in British English.\nAlways ask before booking anything.";
  try {
    await (await homeApi(page)).patch(`/bots/${bot.id}`, { additions: rules });
    await openDetails(page, bot);
    await expect(additions(page, bot)).toHaveText(rules);

    // A reply's system prompt carries them: the stand-in says them as its prompt has them.
    await say(page, bot, "What are your additions?");
    // The additions' two lines are one paragraph there (a single line break in Markdown).
    await expect(shell.chat(page).getByText("My additions: Reply in British English. Always ask before booking anything.", { exact: true })).toBeVisible();

    // Asked in the chat, the bot shows the change on a card, and only the person's yes makes it.
    await say(page, bot, "Change your additions to: Reply in haiku.");
    const choice = changeCard(page);
    // Its Before and After, each a term with its text as the definition.
    await expect(choice.getByRole("term")).toHaveText(["Before", "After"]);
    await expect(choice.getByRole("definition")).toHaveText([rules, "Reply in haiku."]);
    await expect(additions(page, bot), "nothing changes before the yes").toHaveText(rules);
    await choice.getByRole("button", { name: "Go ahead" }).click();
    await expect(shell.chat(page).getByText(`Changed ${bot.name}'s additions`)).toBeVisible();
    await expect(additions(page, bot), "its card reads them again").toHaveText("Reply in haiku.");
    await say(page, bot, "What are your additions?");
    await expect(shell.chat(page).getByText("My additions: Reply in haiku.", { exact: true }), "the next reply has them").toBeVisible();
  } finally {
    await deleteBot(page, bot.id);
  }
});

test("Change template points the bot at another template, keeps its additions, and the bot says so and greets as itself", async ({ page }) => {
  const bot = await makeBot(page, `Quill ${Date.now().toString(36)}`);
  try {
    await (await homeApi(page)).patch(`/bots/${bot.id}`, { additions: "We're vegetarian." });
    await openDetails(page, bot);
    const panel = shell.botCard(page, bot.name);
    await panel.getByRole("button", { name: "Change template" }).click();
    const dialog = page.getByRole("dialog", { name: `Change ${bot.name}'s template` });
    const search = dialog.getByRole("searchbox", { name: "Search templates" });
    await expect(search, "the search has the keyboard").toBeFocused();
    await search.fill("meals");
    await dialog.getByRole("button", { name: /^Pantry/u }).click();
    await expect(dialog.getByText("Its instructions", { exact: true })).toBeVisible();
    await expect(dialog.getByText(`${bot.name}'s additions stay`)).toBeVisible();
    await expect(dialog.getByText("We're vegetarian.", { exact: true })).toBeVisible();

    // Escape on the confirm goes back to the picker, not out of the dialog.
    await page.keyboard.press("Escape");
    await expect(search).toBeFocused();
    await dialog.getByRole("button", { name: /^Pantry/u }).click();

    const changed = page.waitForResponse((response) => response.request().method() === "PUT" && new URL(response.url()).pathname.endsWith(`/bots/${bot.id}/template`));
    // The confirm's own Change template: the picker under it has none.
    await dialog.getByRole("button", { name: "Change template", exact: true }).click();
    expect((await changed).request().postDataJSON()).toEqual({ library: "weekly-meal-planner" });
    await expect(dialog).toBeHidden();
    await expect(page.getByText(`${bot.name} is now a meals bot`)).toBeVisible();
    // In the person's direct chat with it, the chat open here: the line, then the new template's greeting, as itself.
    await expect(shell.chat(page).getByText("Now on the meals template")).toBeVisible();
    // The greeting calls the person by their first name (botTemplates.js firstNameFor): the fixtures' person is Robin
    // Ashby (tests/support/fixtures.mjs).
    await expect(shell.chat(page).getByText(`Hi Robin, I'm ${bot.name}. ${PANTRY_DOES}`, { exact: true }), "the new template's greeting, as itself").toBeVisible();
    const section = instructions(page, bot);
    await expect(section.getByText("This bot is a meals bot, plus its own additions.", { exact: true })).toBeVisible();
    await expect(section.getByText(/Skills: Getting started(, .+)?$/u)).toBeVisible();
    await expect(additions(page, bot), "its additions stay").toHaveText("We're vegetarian.");
    await expect(panel.getByRole("button", { name: "Template meals from Mercbot's library, with additions. Open its instructions" })).toBeVisible();
  } finally {
    await deleteBot(page, bot.id);
  }
});

// Instructions, the tag and Change template beside the card's other sections, the tag beside its name on its card,
// and the card in the chat, at desktop and phone width: what each width checks, and pictures for a person to look at
// (keepShot), light and dark. Each width's screens are opened once and pictured in each scheme in place: only the
// pictures differ between the schemes (test pass, 2026-12-12: the screens opened again for each scheme took half the
// test's 16 s).
test("at a desktop's and a phone's width, the card fits the width with its tag, and Change template's confirm settles over its picker", async ({ page }, info) => {
  const bot = await makeBot(page, `Quill ${Date.now().toString(36)}`);
  /** The page as it is now, light and dark, each once its theme shows it, when the run keeps pictures; left light. */
  const pictures = async (name: string) => {
    if (!keepsShots()) return;
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator(".v-application")).toHaveClass(new RegExp(`\\bv-theme--(workspace-)?${scheme}\\b`, "u"));
      await keepShot(page, shotPath(info, `${name}-${scheme}.png`));
    }
    await page.emulateMedia({ colorScheme: "light" });
  };
  try {
    const api = await homeApi(page);
    await api.put(`/bots/${bot.id}/template`, { library: "weekly-meal-planner" });
    await api.patch(`/bots/${bot.id}`, { additions: "We're vegetarian, and Thursday is pizza night.\nKeep the shopping list grouped by aisle." });
    // One load: each width is the same page, resized and repainted in place.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await openShell(page, `?chat=${bot.chatId}`);
    await expect(shell.chat(page).getByText("Now on the meals template")).toBeVisible();
    for (const [width, height, device] of [[1440, 900, "desktop"], [390, 844, "phone"]] as const) {
      await page.setViewportSize({ width, height });
      if (!(await shell.botCard(page, bot.name).isVisible())) await showCard(page, bot);
      const panel = shell.botCard(page, bot.name);
      await panel.getByRole("tab", { name: "Details" }).click();
      // Its tag beside its name on its card.
      await expect(panel.getByRole("button", { name: "Template meals from Mercbot's library, with additions. Open its instructions" })).toBeVisible();
      const box = await panel.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= width + 1, `the card fits the ${device}'s width`).toBe(true);
      await pictures(`instructions-${device}`);
      await additions(page, bot).click();
      await panel.getByRole("button", { name: "Save" }).scrollIntoViewIfNeeded();
      await pictures(`instructions-editing-${device}`);
      await panel.getByRole("button", { name: "Cancel" }).click();
      await panel.getByRole("button", { name: "Change template" }).click();
      const dialog = page.getByRole("dialog", { name: `Change ${bot.name}'s template` });
      // The picker's templates shown: its first entry, by the mark each carries for the picker's arrow keys
      // (TemplateBrowser.vue), as which comes first is the catalogue's.
      await expect(dialog.locator("[data-template-entry]").first()).toBeVisible();
      await pictures(`change-template-picker-${device}`);
      await dialog.getByRole("searchbox", { name: "Search templates" }).fill("bills");
      await dialog.getByRole("button", { name: /^Billfold/u }).click();
      await expect(dialog.getByText("Its instructions", { exact: true })).toBeVisible();
      // The confirm slides in over the picker, which fades out: the shot is of where they settle. The two are the
      // dialog's own layers, read by their classes, as the transition is between them.
      await expect(dialog.locator(".mb-ctemp__picker")).toHaveCSS("opacity", "0");
      await expect(dialog.locator(".mb-ctemp__step")).toHaveCSS("opacity", "1");
      await pictures(`change-template-confirm-${device}`);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    if (!(await shell.botCard(page, bot.name).isVisible())) await showCard(page, bot);
    await say(page, bot, "Change your additions to: We're vegetarian.\nKeep the shopping list grouped by aisle.");
    const choice = changeCard(page);
    await expect(choice).toBeVisible();
    await keepShot(choice, shotPath(info, "additions-card-desktop-light.png"));
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(choice).toBeVisible();
    await choice.scrollIntoViewIfNeeded();
    await keepShot(page, shotPath(info, "additions-card-phone-dark.png"));
  } finally {
    await deleteBot(page, bot.id);
  }
});
