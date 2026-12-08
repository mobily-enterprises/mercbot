import assert from "node:assert/strict";
import test from "node:test";
import { loadCatalogue } from "../../packages/integrations/src/server/catalogue.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { createConnector } from "../../packages/integrations/src/server/connector.js";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { separateHome } from "./testHome.js";

// What a person waits for when Connect apps opens, and after each change there (every one answers the list again): each
// of the list's reads is a wait on the database (they start together, handleReadsTogether.integration.test.js), so it
// sends one statement a read. Reading the
// home's accounts names only the fields it uses: a hidden one (their home's id, which the read is scoped to anyway)
// would cost JSKIT a second statement on every accounts read, the bots' calls to their apps included.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("Connect apps' list of a busy home sends one statement for each of its 7 reads", async (context) => {
  const knex = await connectTestDatabase();
  const pat = String((await knex("users").first()).id);
  const homeId = await separateHome(knex, pat);
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const people = (await knex("users").insert(Array.from({ length: 20 }, (_, index) => ({
    auth_provider: "test", auth_provider_user_sid: `wait-${stamp}-${index}`, email: `wait-${stamp}-${index}@example.com`,
    username: `wait${stamp.replace("-", "")}${index}`, display_name: `Person ${index}`
  }))).returning("id")).map((row) => String(row.id));
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").whereIn("id", people).del();
    await knex.destroy();
  });
  await knex("workspace_memberships").insert(people.map((userId) => ({ workspace_id: homeId, user_id: userId, role_sid: "member", status: "active" })));
  const catalogue = await loadCatalogue();
  // A busy home: 20 people with 3 connected accounts each, 5 apps on its list, 2 actions off, and Pat's 30 skills and 5 wishes.
  await knex("home_plugins").insert(["gmail", "outlook", "github", "google-calendar", "google-drive"].map((pluginId) => ({ workspace_id: homeId, plugin_id: pluginId, user_id: pat })));
  await knex("plugin_accounts").insert(people.flatMap((userId) => ["gmail", "outlook", "github"].map((pluginId) => ({
    user_id: userId, workspace_id: homeId, plugin_id: pluginId, name: "", label: `${pluginId}-${userId}@example.com`, status: "connected"
  }))));
  await knex("plugin_actions_off").insert([{ workspace_id: homeId, plugin_id: "gmail", action_id: "send_email" }, { workspace_id: homeId, plugin_id: "github", action_id: "create_issue" }]);
  await knex("user_skills").insert(Array.from({ length: 30 }, (_, index) => ({
    workspace_id: homeId, user_id: pat, name: `Skill ${index}`, description: "A taught task", instructions: "Do it this way. ".repeat(100)
  })));
  await knex("app_interest").insert(catalogue.filter((entry) => entry.soon).slice(0, 5).map((entry) => ({ user_id: pat, plugin_id: entry.id })));

  const { profiles, features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const connector = createConnector({ connectorApps: resources.connectorApps, env: {}, sealed: (value) => value, opened: (value) => value, catalogue });
  const connections = { lacksAccess: () => false, keyKindOf: () => null, github: { shown: () => null }, storedConnectorActions: connector.storedTools };
  const integrations = createIntegrationsService({ resources, accounts, catalogue, connections, profiles, systemContext });
  const owner = requestContextOptions({
    user: { id: pat }, workspace: { id: homeId }, membership: { roleSid: "owner" }, permissions: ["workspace.settings.update"]
  });

  const { answer: listed, queries: statements } = await queriesAndAnswer(knex, () => integrations.list(owner));
  assert.equal(listed.plugins.reduce((sum, plugin) => sum + plugin.accounts.length, 0), 60);
  assert.equal(listed.skills.length, 30);
  assert.deepEqual(listed.plugins.filter((plugin) => plugin.installed).map((plugin) => plugin.id).sort(), ["github", "gmail", "google-calendar", "google-drive", "outlook"]);
  assert.equal(listed.plugins.filter((plugin) => plugin.wanted).length, 5);
  assert.equal(statements, 7);

  // The composer's @ and the search palette ask for the installed apps alone (SP-2): without the person's skills and
  // wishes, which neither shows, two reads fewer.
  const { answer: installed, queries: installedStatements } = await queriesAndAnswer(knex, () => integrations.list(owner, { installed: true }));
  assert.deepEqual(installed.plugins.map((plugin) => plugin.id).sort(), ["github", "gmail", "google-calendar", "google-drive", "outlook"]);
  assert.equal(installed.plugins.reduce((sum, plugin) => sum + plugin.accounts.length, 0), 60);
  assert.equal(installedStatements, 5);
});
