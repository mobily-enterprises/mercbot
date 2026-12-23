import { HOME, cleanupAfterEach, connectTestDb, expect, homeApi, openShell, seedMessage, test } from "./harness";

// A bot's connect card in an app's chat (D-147) works as in the shell's chats (D-110): its button opens the explainer,
// which ends in the same Add account step as Connect accounts; its button makes the account, the home's, opens the app's
// sign-in for it, and tells the server, which marks the card so the bot finishes its task once the app is connected.
// On the Test Preview target, in its fixture home's published Contacts app, whose bot is the home's main bot, Mercbot:
// the card is seeded in the person's own chat with it, for the person. The sign-in window is the app's own page, so it's
// only recorded here. The test deletes the card, the account it made and Google Drive, when it wasn't installed before.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/app-chat-connect.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

test("signing in from a connect card in an app's chat marks it for the bot to carry on", async ({ page }) => {
  await page.addInitScript(() => {
    const opened: string[] = [];
    Object.assign(window, { openedSignIns: opened });
    window.open = ((url?: string | URL) => {
      opened.push(String(url));
      return null;
    }) as typeof window.open;
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await openShell(page);
  const api = await homeApi(page);
  const { plugins } = await api.get("/plugins");
  const wasInstalled = Boolean(plugins.find((plugin: { id: string, installed?: boolean }) => plugin.id === "google-drive")?.installed);
  // The person's chat with the app's bot, as Ask opens it (made the first time).
  const { chat, bot } = await api.post("/apps/contacts/bot-chat");
  const knex = connectTestDb();
  let card = "";
  let homeId = "";
  cleanup.after(async () => {
    await page.goto("about:blank");
    if (card) await knex("messages").where({ id: card }).del();
    // The account the card's step makes, by its label, so it goes even when the test fails before reading it.
    if (homeId) await knex("plugin_accounts").where({ workspace_id: homeId, plugin_id: "google-drive", name: "App card" }).del();
    await knex.destroy();
    if (!wasInstalled) await api.answer("DELETE", "/plugins/google-drive");
  });
  const { workspace_id: chatHome, made_by: madeBy } = await knex("conversations").where({ id: chat.id }).first("workspace_id", "made_by");
  homeId = String(chatHome);
  const person = { id: String(madeBy), name: String((await knex("users").where({ id: madeBy }).first()).display_name) };
  card = await seedMessage(knex, {
    homeId,
    chatId: String(chat.id),
    kind: "connect",
    botId: String(bot.id),
    body: {
      app: "Google Drive",
      plugin: { id: "google-drive", logo: "googledrive", color: "#4285F4", icon: "folder" },
      subtitle: "Let your bot use Google Drive for you",
      footnote: "Your bot asks before anything it can't undo, as Settings → Permissions says. You can remove the account in Connect accounts at any time.",
      button: "Authorize",
      status: "waiting",
      task: "save the contacts",
      for: person
    }
  });

  await page.goto(`${HOME}/apps/contacts?chat=1`);
  const appChat = page.getByRole("region", { name: `Chat with ${bot.name}` });
  const connect = appChat.getByRole("region", { name: "Connect Google Drive", exact: true });
  await connect.getByRole("button", { name: "Authorize" }).click();
  const step = page.getByRole("dialog", { name: "Connect Google Drive to Mercbot" });
  await expect(step).toContainText("A Google window opens so you can pick the account.");
  await step.getByRole("textbox", { name: "Label for the new account (optional)" }).fill("App card");
  await step.getByRole("button", { name: "Sign in with Google" }).click();
  await expect.poll(async () => (await knex("messages").where({ id: card }).first()).body.status).toBe("connecting");
  // The account made, the home's, labelled as asked; its sign-in opens in a window of its own, at Connect's page for it
  // in this home (pluginsApi.js openSignIn).
  const account = await knex("plugin_accounts").where({ workspace_id: homeId, plugin_id: "google-drive", name: "App card" }).first();
  const added = String(account.id);
  const opened = await page.evaluate(() => (window as unknown as { openedSignIns: string[] }).openedSignIns);
  expect(opened).toEqual([`/account/connect?${new URLSearchParams({ plugin: "google-drive", home: HOME.slice("/w/".length), account: added })}`]);
});
