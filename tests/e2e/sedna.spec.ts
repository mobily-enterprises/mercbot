import type { Knex } from "knex";
import { HOME, answered, cleanupAfterEach, connectTestDb, deleteBot, expect, expectRefusal, homeApi, makeBot, openShell, seedMessage, shell, test, type Page } from "./harness";

// Sedna connected with the home's API credentials (D-93), on the Test Preview target, whose Sedna is a local stand-in
// (tests/support/fakeSedna.mjs, the `acme` organisation): the owner enters the credentials in Connect accounts, a wrong
// secret is refused in the form, the right ones connect it, and the owner, whom no Sedna user knows by this copy's
// address, picks their own Sedna user; its Request pace (D-96), its bin (D-110) and Add account again are tests of their
// own. Bots reading Sedna, and members' picks waiting for an owner or admin, are proven
// in the server tests (sednaTools.test.js, sednaCredentials.integration.test.js). A Sedna draft card's Send in a bot's direct
// chat (D-112), which a test copy only logs (D-94), is the last test; Sedna's other writes are in sednaWrites.test.js
// and sednaWrites.integration.test.js. Run with: vibe64-helper playwright --target test-app test tests/e2e/sedna.spec.ts
// Any refused API call from the page, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

/** Sedna gone from the test database's homes: every Sedna account, and Sedna added to a home. */
async function clearSedna(knex: Knex) {
  await knex("plugin_accounts").where({ plugin_id: "sedna" }).del();
  await knex("home_plugins").where({ plugin_id: "sedna" }).del();
}

/** Connect accounts (Ctrl+Shift+M), on Sedna's page, found by its search: the dialog, named by the page it shows. */
async function sednaPage(page: Page) {
  await openShell(page);
  await page.keyboard.press("Control+Shift+m");
  const modal = page.getByRole("dialog", { name: /^(Connect accounts|Sedna)$/u });
  await modal.getByRole("textbox", { name: "Search accounts and skills" }).fill("Sedna");
  await modal.getByRole("group", { name: "Search results" }).getByRole("button", { name: "Sedna", exact: true }).click();
  await expect(modal.getByRole("heading", { level: 2 })).toContainText("Sedna");
  return modal;
}

/** Sedna added to the fixtures' home through its API and connected with the stand-in's credentials: its account's id. */
async function connectedSedna(page: Page, knex: Knex) {
  const api = await homeApi(page);
  await api.post("/plugins/sedna/install", {});
  const accountId = String((await knex("plugin_accounts").where({ plugin_id: "sedna" }).first()).id);
  await api.post(`/plugin-accounts/${accountId}/credentials`, { tenant: "acme", clientId: "acme-client", clientSecret: "acme-secret" });
  return accountId;
}

test("the owner enters Sedna's API credentials in Connect accounts, a wrong secret refused, then picks who they are in Sedna", async ({ page }) => {
  const knex = connectTestDb();
  cleanup.after(async () => {
    await clearSedna(knex);
    await knex.destroy();
  });
  await clearSedna(knex);
  const modal = await sednaPage(page);
  await modal.getByRole("button", { name: "Add to this home", exact: true }).click();

  // No sign-in tab: the form for the credentials, with where to make them.
  const form = modal.getByRole("form", { name: "Sedna API credentials" });
  await expect(form).toBeVisible();
  await expect(form).toContainText("API Credential Management");
  await form.getByRole("textbox", { name: "Sedna address" }).fill("acme");
  await expect(form.getByRole("link", { name: "Open Sedna's API Credential Management page" }))
    .toHaveAttribute("href", "https://acme.sednanetwork.com/platform/settings/api-credential-management");
  await form.getByRole("textbox", { name: "Client ID" }).fill("acme-client");
  await form.getByLabel("Client secret").fill("not-the-secret");
  const accountId = String((await knex("plugin_accounts").where({ plugin_id: "sedna" }).first()).id);
  // Asked as Connect accounts asks every change that answers its list: with the home's state (pluginsApi.js).
  expectRefusal(`400 POST /api${HOME}/plugin-accounts/${accountId}/credentials?state=1`);
  await form.getByRole("button", { name: "Save" }).click();
  // The form's own alert, by its words: its fields' message areas are alerts too.
  const refusal = "Sedna didn't accept that client ID and secret for acme.sednanetwork.com. Check them in Sedna's API credential management.";
  await expect(form.getByRole("alert").filter({ hasText: refusal })).toHaveText(refusal);
  expect((await knex("plugin_accounts").where({ id: accountId }).first()).status).toBe("needs-auth");

  await form.getByLabel("Client secret").fill("acme-secret");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(modal.getByRole("status").filter({ hasText: "Sedna is connected" })).toHaveText("Sedna is connected as Acme Shipping. 0 people found by email address. 1 not found by email: they pick themselves on this page.");
  await expect(form).toBeHidden();
  await expect(modal.getByTestId("account-line").filter({ hasText: "Acme Shipping" })).toContainText("Connected");

  // This copy's person is no one in Sedna by address: as the owner, their own pick is confirmed at once.
  const people = modal.getByRole("region", { name: "People in Sedna" });
  await expect(people).toContainText("No Sedna user has your email address");
  await people.getByRole("textbox", { name: "Find yourself in Sedna" }).fill("Sam");
  await people.getByRole("button", { name: "Find" }).click();
  await people.getByRole("listitem").filter({ hasText: "Sam Poe" }).getByRole("button", { name: "This is me" }).click();
  await expect(people).toContainText("Sam Poe, picked and confirmed. Your bots read only your Sedna teams: Chartering, Operations.");
});

test("Sedna's Request pace is Normal until the owner chooses another (D-96)", async ({ page }) => {
  const knex = connectTestDb();
  cleanup.after(async () => {
    await clearSedna(knex);
    await knex.destroy();
  });
  await clearSedna(knex);
  const accountId = await connectedSedna(page, knex);
  const modal = await sednaPage(page);
  const pace = modal.getByRole("region", { name: "Request pace for Sedna" });
  await expect(pace.getByRole("radio", { name: "Normal" })).toBeChecked();
  // The choice is saved once the server has answered its PUT, which may come after the radio shows it checked.
  const saved = answered(page, "PUT", new RegExp(`/plugin-accounts/${accountId}/pace$`, "u"));
  await pace.getByRole("radio", { name: "Gentle" }).click();
  await expect(pace.getByRole("radio", { name: "Gentle" })).toBeChecked();
  expect((await saved).ok()).toBe(true);
  expect((await knex("plugin_accounts").where({ id: accountId }).first()).pace).toBe("gentle");
});

test("Sedna's bin, after one more question in its line, forgets the credentials and who each person is in Sedna (D-110)", async ({ page }) => {
  const knex = connectTestDb();
  cleanup.after(async () => {
    await clearSedna(knex);
    await knex.destroy();
  });
  await clearSedna(knex);
  const homeName = String((await knex("workspaces").where({ slug: HOME.split("/").pop() }).first()).name);
  const accountId = await connectedSedna(page, knex);
  await (await homeApi(page)).put(`/plugin-accounts/${accountId}/people/me`, { appUserId: "203" });
  const modal = await sednaPage(page);
  const people = modal.getByRole("region", { name: "People in Sedna" });
  await expect(people).toBeVisible();
  const row = modal.getByTestId("account-line").filter({ hasText: "Acme Shipping" });
  await expect(row).toContainText(`Everyone in ${homeName}, and their bots, can use Acme Shipping. Added by you.`);
  await expect(row.getByRole("button", { name: "Change credentials" })).toBeVisible();
  await row.getByRole("button", { name: "Remove Acme Shipping" }).click();
  await expect(row).toContainText(`Remove it for everyone in ${homeName}? Their bots stop using it.`);
  await row.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(modal.getByTestId("account-line")).toHaveCount(0);
  expect(await knex("plugin_accounts").where({ id: accountId }).first()).toBeUndefined();
  expect(Number((await knex("plugin_account_people").where({ account_id: accountId }).count({ n: "*" }))[0].n)).toBe(0);
  await expect(people).toBeHidden();
});

test("Sedna added again with Add account is the home's, and its credentials come next", async ({ page }) => {
  const knex = connectTestDb();
  cleanup.after(async () => {
    await clearSedna(knex);
    await knex.destroy();
  });
  await clearSedna(knex);
  const homeName = String((await knex("workspaces").where({ slug: HOME.split("/").pop() }).first()).name);
  // Sedna in the home with its one account removed, as its bin leaves it.
  const accountId = await connectedSedna(page, knex);
  await (await homeApi(page)).del(`/plugin-accounts/${accountId}`);
  const modal = await sednaPage(page);
  await expect(modal.getByTestId("account-line")).toHaveCount(0);
  await modal.getByRole("button", { name: "+ Add account" }).click();
  const step = modal.locator("form").filter({ hasText: "You enter Sedna's API credentials next." });
  await expect(step).toContainText(`Everyone in ${homeName}, and their bots, can use the account you connect.`);
  await expect(step).not.toContainText("Who can use it");
  await expect(step.getByRole("radio")).toHaveCount(0);
  await step.getByRole("button", { name: "Add", exact: true }).click();
  await expect(modal.getByRole("form", { name: "Sedna API credentials" })).toBeVisible();
  await expect(modal.getByTestId("account-line")).toHaveCount(1);
});

test("a Sedna draft card says its team and that a reply may land outside the thread; Send in a test copy only logs it", async ({ page }) => {
  const knex = connectTestDb();
  const api = await homeApi(page);
  let botId = "";
  cleanup.after(async () => {
    if (botId) await deleteBot(page, botId);
    await clearSedna(knex);
    await knex.destroy();
  });
  await clearSedna(knex);
  // Sedna connected and the owner picked as Sam Poe, as the first test does on screen.
  await api.post("/plugins/sedna/install", {});
  const accountId = String((await knex("plugin_accounts").where({ plugin_id: "sedna" }).first()).id);
  await api.post(`/plugin-accounts/${accountId}/credentials`, { tenant: "acme", clientId: "acme-client", clientSecret: "acme-secret" });
  await api.put(`/plugin-accounts/${accountId}/people/me`, { appUserId: "203" });

  // The draft a bot leaves in the person's direct chat with it, past its greeting.
  const name = `Sedna card ${Date.now().toString(36)}`;
  const bot = await makeBot(page, name);
  botId = bot.id;
  const { chat } = bot;
  const { workspace_id: homeId } = await knex("conversations").where({ id: chat.id }).first();
  await seedMessage(knex, {
    homeId, chatId: chat.id, kind: "draft", botId,
    body: {
      from: "Sam Poe · Chartering (Sedna)", to: "Kim Broker <kim@brokers.example>", subject: "Re: Fixture recap VOY-101", text: "Kim, laycan works.", status: "pending",
      inReplyTo: { from: "Kim Broker", subject: "Fixture recap VOY-101" }, sedna: { team: { id: "11", name: "Chartering" }, replyTo: "1001" }
    }
  });

  await openShell(page);
  await shell.chatRow(page, name).click();
  const card = shell.chat(page).getByRole("region", { name: "Draft to Kim Broker <kim@brokers.example>" });
  await expect(card.getByText("Sedna", { exact: true })).toBeVisible();
  await expect(card).toContainText("Sam Poe · Chartering (Sedna)");
  await expect(card).toContainText("Goes out as a new message with theirs quoted below: Sedna may show it outside that conversation's thread.");
  await card.getByRole("textbox", { name: "Message" }).fill("Kim, laycan 3-5 Dec works for owners.");
  await card.getByRole("button", { name: "Send" }).click();
  await expect(card.getByRole("button", { expanded: false }).getByText("Logged, not sent (test copy) · Kim Broker <kim@brokers.example>", { exact: true })).toBeVisible();
  await expect(shell.chat(page)).toContainText("Sent from Sedna: Re: Fixture recap VOY-101");
  const saved = await knex("messages").where({ conversation_id: chat.id, kind: "draft" }).first();
  expect([saved.body.status, saved.body.simulated, saved.body.text]).toEqual(["sent", true, "Kim, laycan 3-5 Dec works for owners."]);
});
