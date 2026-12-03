import assert from "node:assert/strict";
import test from "node:test";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { loadCatalogue } from "../../packages/integrations/src/server/catalogue.js";
import { createConnector } from "../../packages/integrations/src/server/connector.js";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { separateHome } from "./testHome.js";

// Reads a request starts together (Promise.all) go to the database together: each of JSKIT's resource handles takes a
// connection of its own from the server's pool (DB_POOL_MAX, 10 by default), and nothing in a request's call options
// (no transaction) holds them to one. Shown without a clock: one read waits on a table another connection has locked,
// and the other read, of another table, answers while the first still waits. Read one after another, the second
// would wait behind the first until the lock went.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("two reads a request starts together are in flight at once: one answers while the other waits on a lock", async (context) => {
  const knex = await connectTestDatabase();
  const pat = String((await knex("users").first()).id);
  const homeId = await separateHome(knex, pat);
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex.destroy();
  });
  await knex("home_plugins").insert({ workspace_id: homeId, plugin_id: "gmail", user_id: pat });
  await knex("user_skills").insert({ workspace_id: homeId, user_id: pat, name: "Skill", description: "A taught task", instructions: "Do it." });
  const { features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { homePlugins, userSkills } = features["mercbot.integrations"].resources;
  const owner = requestContextOptions({ user: { id: pat }, workspace: { id: homeId }, membership: { roleSid: "owner" } });

  const blocker = await knex.transaction();
  await blocker.raw("lock table home_plugins in access exclusive mode");
  const order = [];
  const unlock = () => {
    if (!order.includes("lock released")) order.push("lock released");
    return blocker.commit().catch(() => {});
  };
  // Only a safety release, should the reads go one after another: the skills read would then answer only after it.
  const release = setTimeout(unlock, 30_000);
  release.unref();
  const locked = homePlugins.queryAll({ fields: ["pluginId"] }, owner).then((rows) => {
    order.push("home_plugins");
    return rows;
  });
  const skills = await userSkills.queryAll({ fields: ["name"] }, owner);
  order.push("user_skills");
  clearTimeout(release);
  await unlock();
  const plugins = await locked;

  assert.deepEqual(order, ["user_skills", "lock released", "home_plugins"]);
  assert.deepEqual(skills.map((record) => record.name), ["Skill"]);
  assert.deepEqual(plugins.map((record) => record.pluginId), ["gmail"]);
});

test("Connect apps' list starts its six reads together: the other five, and the names they need, answer while the home's apps wait on a lock", async (context) => {
  const knex = await connectTestDatabase();
  const pat = String((await knex("users").first()).id);
  const homeId = await separateHome(knex, pat);
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex.destroy();
  });
  await knex("home_plugins").insert({ workspace_id: homeId, plugin_id: "gmail", user_id: pat });
  await knex("plugin_accounts").insert({ user_id: pat, workspace_id: homeId, plugin_id: "gmail", name: "", label: "pat@example.com", status: "connected" });
  await knex("user_skills").insert({ workspace_id: homeId, user_id: pat, name: "Skill", description: "A taught task", instructions: "Do it." });
  const { profiles, features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const connector = createConnector({ connectorApps: resources.connectorApps, env: {}, sealed: (value) => value, opened: (value) => value });
  const connections = { lacksAccess: () => false, github: { shown: () => null }, storedConnectorActions: connector.storedTools };
  const integrations = createIntegrationsService({ resources, accounts, catalogue: await loadCatalogue(), connections, profiles, systemContext });
  const owner = requestContextOptions({
    user: { id: pat }, workspace: { id: homeId }, membership: { roleSid: "owner" }, permissions: ["workspace.settings.update"]
  });

  const blocker = await knex.transaction();
  await blocker.raw("lock table home_plugins in access exclusive mode");
  // Each table the list's statements read, in the order they answer, and when the lock went.
  const order = [];
  const unlock = () => {
    if (!order.includes("lock released")) order.push("lock released");
    return blocker.commit().catch(() => {});
  };
  // Only a safety release, should the reads go one after another: the others would then start only after it.
  const release = setTimeout(unlock, 30_000);
  release.unref();
  const OTHERS = ["app_interest", "connector_apps", "plugin_accounts", "plugin_actions_off", "user_skills", "users"];
  const answered = (_response, query) => {
    const table = /\bfrom "(\w+)"/u.exec(String(query?.sql || ""))?.[1];
    if (!table || order.includes("lock released") && table !== "home_plugins") return;
    order.push(table);
    if (OTHERS.every((name) => order.includes(name))) {
      clearTimeout(release);
      unlock();
    }
  };
  knex.on("query-response", answered);
  context.after(() => knex.removeListener("query-response", answered));
  const listed = await integrations.list(owner);

  assert.deepEqual(order.slice(0, OTHERS.length).sort(), OTHERS);
  assert.deepEqual(order.slice(OTHERS.length), ["lock released", "home_plugins"]);
  assert.deepEqual(listed.plugins.filter((plugin) => plugin.installed).map((plugin) => plugin.id), ["gmail"]);
  assert.deepEqual(listed.plugins.find((plugin) => plugin.id === "gmail").accounts.map((account) => account.label), ["pat@example.com"]);
  assert.deepEqual(listed.skills.map((skill) => skill.name), ["Skill"]);
});
