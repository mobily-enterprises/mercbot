import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { startFakeKeyMcp } from "../support/fakeKeyMcp.mjs";
import { newHome, newPeople, newStamp } from "../support/homes.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { publicFetch } from "../../packages/account/src/server/publicAddress.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { createConnections } from "../../packages/integrations/src/server/connections.js";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";

// The home's key of an app whose keys follow docs/mcp-keys.md (D-290) names, on each call, the person it acts as by
// their sign-in address: a person with none is refused before anything reaches the app, both on their turn with the
// home's key and when they add the home's key themselves. Against the disposable test database and the stand-in app of
// tests/support/fakeKeyMcp.mjs; connectorKeys.integration.test.js has the people with an address.
const VAULT = randomBytes(32).toString("base64");
const ENV = Object.freeze({ APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: VAULT });
const KIND = Object.freeze({ id: "keyKind", label: "Whose key", choices: [{ value: "user", label: "My own key" }, { value: "home", label: "The home's key" }] });
const MANAGE = ["workspace.settings.update"];

/**
 * A home of the test's own whose owner is Pat (pat@example.com) and whose admin is Kim, who signs in with no address
 * Mercbot knows; an account of the stand-in app for each of them, and the integrations service a server builds on them.
 */
async function setup(context) {
  const knex = await connectTestDatabase();
  const fake = await startFakeKeyMcp(context);
  const stamp = newStamp();
  // Made without their own cleanup: the test's rows go in the order below.
  const [patId, kimId] = await newPeople({ knex }, ["Pat", "Kim"], { stamp });
  const { homeId } = await newHome({ knex }, patId, { members: [[kimId, "admin"]], name: "Keys", slug: "unknown", stamp });
  const pluginId = `projects-${stamp}`;
  const catalogue = [{
    id: pluginId,
    name: "Projects",
    personal: true,
    mcp: { url: fake.url, actAs: "email" },
    credentials: { kind: "mcp-key", home: false, fields: [{ id: "key", label: "Key", secret: true }, KIND] },
    limits: { requests: 6000, seconds: 60 }
  }];
  const accountRows = await knex("plugin_accounts").insert([patId, kimId].map((userId) => ({ user_id: userId, workspace_id: homeId, plugin_id: pluginId, name: "" }))).returning("id");
  const [patsAccount, kimsAccount] = accountRows.map((row) => String(row.id));
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex("connector_apps").where({ plugin_id: pluginId }).del();
    await knex("users").whereIn("id", [patId, kimId]).del();
    await knex.destroy();
  });
  const { profiles, features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS, "mercbot.account": ACCOUNT_OWNS });
  const accountService = createAccountService({
    ...features["mercbot.account"], directory: { botOwner: async () => null }, profiles, env: ENV, copyRunners: null,
    vaultKeys: createVaultKeys({ ...features["mercbot.account"], keeper: null, localKeeper: createLocalKeeper(ENV), env: ENV })
  });
  const { resources, systemContext } = features["mercbot.integrations"];
  // Each person's sign-in address, as their profile has it: Kim's has none.
  const emails = new Map([[patId, "pat@example.com"], [kimId, ""]]);
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const connections = createConnections({
    resources,
    accounts,
    systemContext,
    catalogue,
    env: ENV,
    // The stand-in is on this machine, which only tests may reach.
    fetch: publicFetch(true),
    isMember: async () => false,
    recordActivity: async () => {},
    bridgedSignIns: null,
    credentialKinds: {},
    firstPeople: async () => ({ people: [], total: 0 }),
    peopleAmong: async () => [],
    emailOf: async (userId) => emails.get(String(userId)) ?? "",
    memberWithEmail: async () => null
  });
  const integrations = createIntegrationsService({ resources, accounts, catalogue, connections, account: accountService, profiles, systemContext });
  const as = (userId, permissions = []) => requestContextOptions({ user: { id: userId }, workspace: { id: homeId }, permissions });
  const row = (id) => knex("plugin_accounts").where({ id }).first();
  return { fake, integrations, row, patsAccount, kimsAccount, asPat: as(patId, MANAGE), asKim: as(kimId), asKimManaging: as(kimId, MANAGE) };
}

test("the home's key on the turn of a person with no sign-in address is refused, nothing is sent, and the key stays", async (context) => {
  const { fake, integrations, row, patsAccount, asPat, asKim } = await setup(context);
  await integrations.connections.saveCredentials(patsAccount, { key: "key-super", keyKind: "home" }, asPat);
  fake.state.requests.length = 0;
  await assert.rejects(integrations.connectors.use(patsAccount, "projects.list", {}, asKim), {
    statusCode: 409,
    code: "integrations_key_person_unknown",
    message: "The home's Projects key acts as the person whose turn it is, by their sign-in address, and this turn's person has none. Connect your own Projects: enter your own key in Connect apps."
  });
  assert.deepEqual(fake.state.requests, [], "nothing reached the app");
  assert.equal((await row(patsAccount)).status, "connected");
});

test("the home's key added by a person with no sign-in address is refused before the app is asked, and nothing is kept", async (context) => {
  const { fake, integrations, row, kimsAccount, asKimManaging } = await setup(context);
  await assert.rejects(integrations.connections.saveCredentials(kimsAccount, { key: "key-super", keyKind: "home" }, asKimManaging), {
    statusCode: 409,
    code: "integrations_key_person_unknown",
    message: "Projects acts as each person by their sign-in address, and this account's person has none."
  });
  assert.deepEqual(fake.state.requests, [], "nothing reached the app");
  const stored = await row(kimsAccount);
  assert.deepEqual([stored.status, stored.tokens], ["needs-auth", null]);
});
