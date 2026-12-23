import assert from "node:assert/strict";
import test, { after } from "node:test";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { auditEventResource } from "../../packages/apps/src/server/tableResources.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { createDepartures } from "../../packages/integrations/src/server/departures.js";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesAndAnswer, queriesDuring } from "../support/queryCount.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { separateHome } from "../support/homes.mjs";

// What Connect apps costs as a home's accounts grow (D-111), against the disposable test database: its list, Remove from
// this home, and the accounts someone leaving a home takes with them send as many statements for a home of a few accounts
// as for one of tens, and their picks of who they are at an app go with them. Each account's sign-in is still withdrawn
// on its own, at its app: that is one call an account.

const CATALOGUE = Object.freeze([
  { id: "gmail", name: "Gmail", oauth: { provider: "google", scopes: [] } },
  { id: "outlook", name: "Outlook", oauth: { provider: "microsoft", scopes: [] } },
  { id: "github", name: "GitHub", oauth: { provider: "github", scopes: [] } }
]);

/** A person's call in the home, as Connect apps' routes make it; owners and admins manage the home. */
function inHome(userId, homeId) {
  return requestContextOptions({
    user: { id: userId },
    workspace: { id: homeId },
    membership: { roleSid: "owner" },
    permissions: ["workspace.settings.update"]
  });
}

// One connection and the features' handles for the file, stopped after every test's own cleanup has run: each test has
// its own home, people and accounts, and its own services on them, noting its own withdrawals.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const pat = String((await knex("users").orderBy("id").first()).id);
const { profiles, memberships, features } = await ownedHandles(knex, fileCleanup, { "mercbot.integrations": INTEGRATIONS_OWNS, "mercbot.apps": [auditEventResource] });
const { resources, systemContext } = features["mercbot.integrations"];
const { auditEvents } = features["mercbot.apps"].resources;

/**
 * Pat's home of the test's own, the integrations service and departures on it as IntegrationsFeature builds them (with
 * the apps' Activity trail), each withdrawal noted in `withdrawn`; `people(n)` adds n members, `accounts(rows)` their
 * accounts.
 */
async function setup(context) {
  const homeId = await separateHome(knex, pat);
  const made = [];
  context.after(async () => {
    await knex("plugin_accounts").where({ workspace_id: homeId }).del();
    await knex("audit_events").where({ workspace_id: homeId }).del();
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").whereIn("id", made).del();
  });
  const withdrawn = [];
  const connections = { lacksAccess: () => false, keyKindOf: () => null, github: { shown: () => null }, withdraw: async (account) => { withdrawn.push(account.id); } };
  // Accounts going together (a departure, Remove from this home) are withdrawn together, as each alone is.
  connections.withdrawAll = async (accounts) => {
    for (const account of accounts) await connections.withdraw(account);
  };
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const integrations = createIntegrationsService({ resources, accounts, catalogue: CATALOGUE, connections, profiles, systemContext });
  const departures = createDepartures({
    accounts,
    connections,
    links: resources.pluginAccountPeople,
    feeds: resources.pluginAccountFeeds,
    activeMemberIds: (id, options) => memberships.activeMemberIds(id, passedOn(options)),
    namesOf: integrations.namesOf,
    appName: integrations.appName,
    recordActivities: (entries, options) => auditEvents.createMany(entries, { ...passedOn(options), returning: "none" }),
    systemContext
  });
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  async function people(count) {
    const rows = Array.from({ length: count }, (_, index) => ({
      auth_provider: "test", auth_provider_user_sid: `counts-${stamp}-${made.length + index}`, email: `counts-${stamp}-${made.length + index}@example.com`,
      username: `counts${stamp.replace("-", "")}${made.length + index}`, display_name: `Person ${made.length + index}`
    }));
    const ids = (await knex("users").insert(rows).returning("id")).map((row) => String(row.id));
    made.push(...ids);
    await knex("workspace_memberships").insert(ids.map((userId) => ({ workspace_id: homeId, user_id: userId, role_sid: "member", status: "active" })));
    return ids;
  }
  /** Each of `userIds` connects one account of each of `pluginIds`. */
  async function connect(userIds, pluginIds) {
    const rows = userIds.flatMap((userId) => pluginIds.map((pluginId) => ({
      user_id: userId, workspace_id: homeId, plugin_id: pluginId, name: "", label: `${pluginId}-${userId}@example.com`, status: "connected"
    })));
    return (await knex("plugin_accounts").insert(rows).returning("id")).map((row) => String(row.id));
  }
  /** Each of `userIds` picked, on `accountId`, the app's user "u<their id>" as themselves (appPeople.js), confirmed. */
  async function pick(accountId, userIds) {
    await knex("plugin_account_people").insert(userIds.map((userId) => ({
      workspace_id: homeId, account_id: accountId, user_id: userId, org: "acme", app_user_id: `u${userId}`, app_user_name: `User ${userId}`, status: "confirmed"
    })));
  }
  return { knex, pat, homeId, accounts, integrations, departures, withdrawn, people, connect, pick, owner: inHome(pat, homeId) };
}

test("Connect accounts' list sends the same statements for 2 accounts of 1 person as for 59 of 20 people", async (context) => {
  const { knex, integrations, people, connect, owner } = await setup(context);
  const count = () => queriesDuring(knex, () => integrations.list(owner));
  await connect(await people(1), ["gmail", "outlook"]);
  const few = await count();
  await connect(await people(19), ["gmail", "outlook", "github"]);
  const many = await count();
  assert.equal((await integrations.list(owner)).plugins.reduce((sum, plugin) => sum + plugin.accounts.length, 0), 59);
  assert.equal(many, few);
});

test("the accounts a person added, for whoever runs the copy, are read in the same statements for 2 as for 30", async (context) => {
  const { knex, homeId, accounts, people } = await setup(context);
  const [person] = await people(1);
  /** `count` more accounts the person added, each labelled, of the catalogue's apps in turn. */
  const add = (from, count) => knex("plugin_accounts").insert(Array.from({ length: count }, (_, index) => ({
    user_id: person, workspace_id: homeId, plugin_id: CATALOGUE[(from + index) % CATALOGUE.length].id,
    name: `Account ${from + index}`, label: `account${from + index}@example.com`, status: "connected", connected_at: new Date()
  })));
  const read = async () => {
    const { answer: listed, queries: sent } = await queriesAndAnswer(knex, () => accounts.addedBy(person));
    return { sent, listed: listed.length };
  };
  await add(0, 2);
  const few = await read();
  await add(2, 28);
  const many = await read();
  assert.deepEqual([few.listed, many.listed], [2, 30]);
  assert.equal(many.sent, few.sent);
});

test("Remove from this home sends the same statements for an app of 2 accounts as of 30, and withdraws each of them", async (context) => {
  const { knex, homeId, pat, integrations, withdrawn, people, connect, owner } = await setup(context);
  const install = () => knex("home_plugins").insert({ workspace_id: homeId, plugin_id: "gmail", user_id: pat });
  await connect(await people(4), ["outlook"]);
  await install();
  const two = await connect(await people(2), ["gmail"]);
  const few = await queriesDuring(knex, () => integrations.uninstall("gmail", owner));
  assert.deepEqual(withdrawn.sort(), two.sort());

  withdrawn.length = 0;
  await install();
  const thirty = await connect(await people(30), ["gmail"]);
  const many = await queriesDuring(knex, () => integrations.uninstall("gmail", owner));
  assert.deepEqual(withdrawn.sort(), thirty.sort(), "one withdrawal an account, at its app");
  assert.equal(await knex("plugin_accounts").where({ workspace_id: homeId, plugin_id: "gmail" }).count().first().then((row) => Number(row.count)), 0);
  assert.equal(await knex("plugin_accounts").where({ workspace_id: homeId, plugin_id: "outlook" }).count().first().then((row) => Number(row.count)), 4, "another app's stay");
  assert.equal(many, few);
});

test("the accounts of people who left go in the same statements for 1 person's 2 as for 10 people's 30, each in the home's Activity", async (context) => {
  const { knex, homeId, departures, withdrawn, people, connect, pick } = await setup(context);
  const stayers = await people(5);
  const staying = await connect(stayers, ["gmail", "outlook"]);
  const sedna = staying[0];
  const picked = () => knex("plugin_account_people").where({ workspace_id: homeId }).orderBy("user_id").pluck("user_id").then((ids) => ids.map(String));
  const leave = (userIds) => knex("workspace_memberships").where({ workspace_id: homeId }).whereIn("user_id", userIds).del();
  const departed = () => knex("audit_events").where({ workspace_id: homeId, action: "settings" }).count().first().then((row) => Number(row.count));

  const one = await people(1);
  const two = await connect(one, ["gmail", "github"]);
  await pick(sedna, [...stayers, ...one]);
  await leave(one);
  const few = await queriesDuring(knex, () => departures.withdrawDeparted(homeId));
  assert.deepEqual(withdrawn.sort(), two.sort());
  assert.equal(await departed(), 2);

  withdrawn.length = 0;
  const ten = await people(10);
  const thirty = await connect(ten, ["gmail", "outlook", "github"]);
  await pick(sedna, ten);
  await leave(ten);
  const many = await queriesDuring(knex, () => departures.withdrawDeparted(homeId));
  assert.deepEqual(withdrawn.sort(), thirty.sort(), "one withdrawal an account, at its app");
  assert.equal(await departed(), 32);
  assert.deepEqual((await knex("plugin_accounts").where({ workspace_id: homeId }).select("id")).map((row) => String(row.id)).sort(), staying.sort());
  assert.deepEqual(await picked(), stayers, "who the 11 who left were at an app is forgotten with them; the 5 who stay keep theirs");
  assert.equal(many, few);
});

test("someone who leaves a home with no account of their own still has their pick of who they are at an app forgotten", async (context) => {
  const { knex, homeId, departures, withdrawn, people, connect, pick } = await setup(context);
  const [ada, ben] = await people(2);
  // Ada connected Sedna for the home; Ben confirmed as user "u<Ben>" there, with no account of his own.
  const [sedna] = await connect([ada], ["sedna"]);
  await pick(sedna, [ada, ben]);
  // Each has a place in Sedna's feed for their recent mail (D-225), which goes with them too.
  await knex("plugin_account_feeds").insert([ada, ben].map((userId) => ({
    workspace_id: homeId, account_id: sedna, user_id: userId, position: JSON.stringify({ cursor: `c${userId}`, seen: [] }), read_at: new Date()
  })));
  await knex("workspace_memberships").where({ workspace_id: homeId, user_id: ben }).del();
  assert.deepEqual(await departures.withdrawDeparted(homeId), [], "Ben had no account to take with him");
  assert.deepEqual(withdrawn, []);
  assert.deepEqual(await knex("plugin_account_people").where({ workspace_id: homeId }).pluck("app_user_id"), [`u${ada}`], "his pick is forgotten, Ada's stays");
  assert.deepEqual((await knex("plugin_account_feeds").where({ workspace_id: homeId }).pluck("user_id")).map(String), [String(ada)], "his place in the feed too");
});
