import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { HOME, cleanupAfterEach, connectTestDb, expect, keepShot, openShell, shotPath, test, type Page } from "./harness";

// Connect accounts' reads of its list (D-34), which never undo what was done while one was on its way, and unlinking this
// copy from Settings (D-31), on the Test Preview target's fixtures. Signing in to the apps themselves needs a real
// account (the owner's five-minute test, docs/apps.md); the server tests prove the sign-in against a stand-in app
// (tests/server/connector.integration.test.js).
// Connect accounts' read of its list: the home's state (`?state=1`, put together with the catalogue on the page, pluginsApi.js),
// not the installed apps alone the composer and the search palette read (`?installed=1`).
const listRead = (url: URL) => url.pathname === `/api${HOME}/plugins` && url.searchParams.get("installed") !== "1";

/**
 * Connect accounts' window: named by the page it shows (Connect accounts, an app's, Your accounts and skills, a skill's), the last
 * dialog open, as Vuetify's own dialog around it has no name.
 */
const connectApps = (page: Page) => page.getByRole("dialog").last();

/**
 * The vault key this worker's Test Preview seals with: the run's own, which the prepare module gives each worker's server
 * and the worker itself (tests/support/browserTestServers.mjs). Read only when this worker's environment is that
 * module's (it alone names MERCBOT_TEST_TEMPLATE_RESULTS), never a key the host's environment holds, such as a development
 * copy's real one.
 */
function testPreviewVaultKey() {
  if (!process.env.MERCBOT_TEST_TEMPLATE_RESULTS || !process.env.MERCBOT_VAULT_KEY) {
    throw new Error("This worker's environment isn't the Test Preview's (tests/support/browserTestServers.mjs), so its vault key isn't known: run the suite on its test target.");
  }
  const key = Buffer.from(process.env.MERCBOT_VAULT_KEY, "base64");
  if (key.length !== 32) throw new Error(`The Test Preview's vault key is ${key.length} bytes, not 32.`);
  return key;
}

test.describe.configure({ mode: "serial" });
// Any refused API call from the page, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

// Calendly, Notion and Todoist offered in beta, no longer coming soon, is the catalogue's (catalogueBetaApps.test.js), drawn
// as a badge (appsLoading.vitest.js) and an app's facts as terms and their definitions (connectAndSpendingNames.vitest.js).

// Reopening Connect accounts reads the list again while the screen still shows the one it had, so a person can use it at
// once. An answer that comes meanwhile (here Request's; when trying the connector, Connect's, whose account then
// vanished behind "Tasks is connected") is newer than that read, and stays when the read lands. The read is held back
// here until after Request has answered; a private skill added to it shows, under Your accounts and skills, when it has
// landed.
test("a read of Connect accounts that lands late never undoes what was done meanwhile", async ({ page }) => {
  const knex = connectTestDb();
  cleanup.after(async () => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await knex("app_interest").where({ plugin_id: "dropbox" }).del();
    await knex.destroy();
  });
  await knex("app_interest").where({ plugin_id: "dropbox" }).del();
  await openShell(page);
  const modal = connectApps(page);
  const search = modal.getByRole("textbox", { name: "Search accounts and skills" });
  await page.keyboard.press("Control+Shift+m");
  await search.fill("Dropbox");
  await expect(modal.getByRole("group", { name: "Search results" }).getByRole("button", { name: "Dropbox", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();

  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  // The apps the home has added, as the held read lists them: Your accounts and skills counts them.
  let added = -1;
  await page.route(listRead, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const json = await response.json();
    added = json.plugins.filter((plugin: { installed?: boolean }) => plugin.installed).length;
    json.skills = [...(json.skills || []), { id: "late-read", name: "late-read", description: "the late read has landed" }];
    await held;
    await route.fulfill({ response, json });
  });
  await page.keyboard.press("Control+Shift+m");
  await search.fill("Dropbox");
  await modal.getByRole("group", { name: "Search results" }).getByRole("button", { name: "Dropbox", exact: true }).click();
  await modal.getByRole("button", { name: "Ask for it", exact: true }).click();
  await expect(modal.getByRole("button", { name: "Asked for", exact: true })).toBeVisible();

  release();
  await modal.getByRole("button", { name: "Connect accounts", exact: true }).click();
  expect(added, "the held read answered").toBeGreaterThanOrEqual(0);
  await modal.getByRole("button", { name: `Your accounts and skills: ${added} connected`, exact: true }).click();
  await expect(modal.getByRole("heading", { name: "Your accounts and skills", level: 2 })).toBeVisible();
  await expect(modal.getByRole("button", { name: /late-read/u })).toBeVisible();
  await modal.getByRole("button", { name: "Connect accounts", exact: true }).click();
  await search.fill("Dropbox");
  await modal.getByRole("group", { name: "Search results" }).getByRole("button", { name: "Dropbox", exact: true }).click();
  await expect(modal.getByRole("button", { name: "Asked for", exact: true })).toBeVisible();
});

// The same for a private skill: one deleted while that read is on its way stays deleted when the read lands, though the
// read was taken before the delete and still lists it. Calendly, marked added in the held read, shows when it has landed.
test("a private skill deleted while a read of Connect accounts is on its way stays deleted when the read lands", async ({ page }) => {
  const knex = connectTestDb();
  const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
  const [made] = await knex("user_skills")
    .insert({ workspace_id: home.id, user_id: home.owner_user_id, name: "Gone meanwhile", description: "deleted while a read was on its way", instructions: "Gone." })
    .returning("id");
  cleanup.after(async () => {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await knex("user_skills").where({ id: made.id }).del();
    await knex.destroy();
  });
  await openShell(page);
  const modal = connectApps(page);
  const gone = modal.getByRole("button", { name: /Gone meanwhile/u });
  // Skills opens Your accounts and skills at Private skills.
  await page.keyboard.press("Control+Alt+w");
  await expect(gone).toBeVisible();
  await modal.getByRole("button", { name: "Close", exact: true }).click();
  await expect(modal).toBeHidden();

  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(listRead, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const json = await response.json();
    // The home's state lists only its own apps: Calendly joins them, added.
    json.plugins = [
      ...json.plugins.filter((plugin: { id: string }) => plugin.id !== "calendly"),
      { id: "calendly", installed: true, canRemove: true, accounts: [] }
    ];
    await held;
    await route.fulfill({ response, json });
  });
  await page.keyboard.press("Control+Alt+w");
  await gone.click();
  const remove = modal.getByRole("button", { name: "Delete skill", exact: true });
  await remove.click();
  await modal.getByRole("button", { name: "Delete for good?", exact: true }).click();
  await expect(modal.getByRole("heading", { name: "Your accounts and skills", level: 2 })).toBeVisible();
  await expect(gone).toHaveCount(0);

  release();
  await expect(modal.getByRole("button", { name: /^Calendly\b/u })).toBeVisible();
  await expect(gone).toHaveCount(0);
});

// A calendar feed's link is a web address, not a secret (item 11): its Add account step leads to a form whose Calendar
// link field shows what is typed (type url) and whose button says Save link. Adding the feed and its account write the
// home's rows, taken away again when the test ends; nothing is saved, so the link is never fetched.
test("a calendar feed's Add account form shows its link as a visible web address, with Save link", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const clearFeeds = async () => {
    await knex("plugin_accounts").where({ plugin_id: "ics-feed" }).del();
    await knex("home_plugins").where({ plugin_id: "ics-feed" }).del();
  };
  cleanup.after(async () => {
    await clearFeeds();
    await knex.destroy();
  });
  await clearFeeds();
  await openShell(page);
  await page.keyboard.press("Control+Shift+m");
  const modal = page.getByRole("dialog", { name: /^(Connect accounts|Calendar feed)$/u });
  await modal.getByRole("textbox", { name: "Search accounts and skills" }).fill("Calendar feed");
  await modal.getByRole("group", { name: "Search results" }).getByRole("button", { name: "Calendar feed", exact: true }).click();
  await modal.getByRole("button", { name: "Add to this home", exact: true }).click();
  await modal.getByRole("button", { name: "+ Add account" }).click();
  await modal.getByRole("form", { name: "Add account" }).getByRole("button", { name: "Add", exact: true }).click();

  const form = modal.getByRole("form", { name: "Calendar feed API credentials" });
  const link = form.getByRole("textbox", { name: "Calendar link" });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("type", "url");
  await link.fill("https://school.example/calendar.ics");
  await expect(link).toHaveValue("https://school.example/calendar.ics");
  await expect(form.getByRole("button", { name: "Save link", exact: true })).toBeVisible();
  await expect(form.getByRole("button", { name: "Save credentials", exact: true })).toHaveCount(0);
  await keepShot(page, shotPath(testInfo, "calendar-feed-link.png"));
});

// The person who linked this copy has left (their account is gone), so the home's owner may unlink it, after saying so
// in the row itself; the home's Activity trail records who did. The hub's address answers nothing, as unlinking allows.
test("a home's owner unlinks this copy from Settings, and Activity says who did", async ({ page }) => {
  const knex = connectTestDb();
  // The copy's link as the test found it (none, from the fixtures), put back after it; and the Activity entries of
  // unlinking already there, which the test leaves.
  const kept = await knex("bridge_link");
  const unlinkings = () => knex("audit_events").whereRaw("changes \\? 'unlinkedCopy'");
  const before = (await unlinkings().pluck("id")).map(String);
  cleanup.after(async () => {
    await knex("bridge_link").del();
    if (kept.length) await knex("bridge_link").insert(kept.map((row) => ({ ...row, token: row.token === null ? null : JSON.stringify(row.token), pending: row.pending === null ? null : JSON.stringify(row.pending) })));
    await unlinkings().whereNotIn("id", before).del();
    await knex.destroy();
  });
  await knex("bridge_link").del();
  await knex("bridge_link").insert({ hub_url: "http://127.0.0.1:9", name: "Lee's laptop", linked_by: null, token: seal("e2e-install-token", testPreviewVaultKey()) });
  await openShell(page);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Mercbot account");
  await page.keyboard.press("Enter");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByText("Linked to 127.0.0.1:9 as “Lee's laptop”", { exact: true })).toBeVisible();
  const asking = settings.getByText("Sign out every account connected through 127.0.0.1:9?", { exact: true });
  await settings.getByRole("button", { name: "Unlink" }).click();
  await expect(asking).toBeVisible();
  await settings.getByRole("button", { name: "Keep" }).click();
  await expect(asking).toHaveCount(0);
  await expect(settings.getByRole("button", { name: "Keep" })).toHaveCount(0);
  await settings.getByRole("button", { name: "Unlink" }).click();
  await settings.getByRole("button", { name: "Unlink" }).click();
  await expect(settings.getByText("Not linked", { exact: true })).toBeVisible();
  expect(await knex("bridge_link")).toHaveLength(0);

  await page.goto(`${HOME}/apps?tab=activity`);
  // The entry: an item of Activity's list of changes.
  const entry = page.getByRole("list", { name: "Changes" }).getByRole("listitem").filter({ hasText: "unlinked this copy of Mercbot" });
  await expect(entry).toContainText("unlinked this copy of Mercbot (“Lee's laptop”) from 127.0.0.1:9");
  await expect(entry).toContainText(/Settings ·/u);
});
