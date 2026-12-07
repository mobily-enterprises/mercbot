import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { startFakeKeyMcp } from "../support/fakeKeyMcp.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { publicFetch } from "../../packages/account/src/server/publicAddress.js";
import { unseal } from "../../packages/account/src/server/vaultCrypto.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { createConnections } from "../../packages/integrations/src/server/connections.js";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";

// An app that hosts its own connection point and signs in with a key (D-288), against the disposable test database and
// a stand-in like JSKIT's MCP endpoint (tests/support/fakeKeyMcp.mjs): a person pastes their key, which is tried with
// the app before it's kept, sealed; every action then runs as that person (Act-As-User, by the id the app answered);
// a key the app turns down later signs the account out; and nobody enters a key on another person's own account.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");
const VAULT = randomBytes(32).toString("base64");
const ENV = Object.freeze({ APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: VAULT });

/**
 * A home of the test's own whose owner is Pat (pat@example.com) and whose member is Sam (sam@example.com), Pat's account
 * of a stand-in app of the test's own, and the integrations service a server builds on them.
 */
async function setup(context, { mcp = { actAs: "email" }, keys } = {}) {
  const knex = await connectTestDatabase();
  const fake = await startFakeKeyMcp(context, { ...(keys ? { keys } : {}), actAs: mcp.actAs === "email" });
  const stamp = `${process.pid}${randomBytes(3).toString("hex")}`;
  const [pat, sam] = await knex("users").insert([
    { auth_provider: "test", auth_provider_user_sid: `kp-${stamp}`, email: `kp-${stamp}@example.com`, username: `kp${stamp}`, display_name: "Pat" },
    { auth_provider: "test", auth_provider_user_sid: `ks-${stamp}`, email: `ks-${stamp}@example.com`, username: `ks${stamp}`, display_name: "Sam" }
  ]).returning("id");
  const [patId, samId] = [String(pat.id), String(sam.id)];
  const [home] = await knex("workspaces").insert({ slug: `keys-${stamp}`, name: "Keys", owner_user_id: patId, is_personal: false }).returning("id");
  const homeId = String(home.id);
  await knex("workspace_memberships").insert([
    { workspace_id: homeId, user_id: patId, role_sid: "owner", status: "active" },
    { workspace_id: homeId, user_id: samId, role_sid: "member", status: "active" }
  ]);
  const pluginId = `projects-${stamp}`;
  const catalogue = [{
    id: pluginId,
    name: "Projects",
    personal: true,
    mcp: { url: fake.url, ...mcp },
    credentials: { kind: "mcp-key", home: false, fields: [{ id: "key", label: "Key", secret: true }] },
    limits: { requests: 6000, seconds: 60 }
  }];
  const [account] = await knex("plugin_accounts").insert({ user_id: patId, workspace_id: homeId, plugin_id: pluginId, name: "" }).returning("id");
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex("connector_apps").where({ plugin_id: pluginId }).del();
    await knex("users").whereIn("id", [patId, samId]).del();
    await knex.destroy();
  });
  const { profiles, features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS, "mercbot.account": ACCOUNT_OWNS });
  const accountService = createAccountService({ ...features["mercbot.account"], directory: { botOwner: async () => null }, profiles, env: ENV, copyRunners: null });
  const { resources, systemContext } = features["mercbot.integrations"];
  const emails = new Map([[patId, "pat@example.com"], [samId, "sam@example.com"]]);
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
    homePeople: async () => [],
    emailOf: async (userId) => emails.get(String(userId)) || "",
    memberWithEmail: async () => null
  });
  const integrations = createIntegrationsService({ resources, accounts, catalogue, connections, account: accountService, profiles, systemContext });
  const asPat = requestContextOptions({ user: { id: patId }, workspace: { id: homeId }, permissions: ["workspace.settings.update"] });
  const asSam = requestContextOptions({ user: { id: samId }, workspace: { id: homeId }, permissions: [] });
  const row = () => knex("plugin_accounts").where({ id: account.id }).first();
  return { knex, fake, pluginId, accountId: String(account.id), integrations, asPat, asSam, row };
}

test("a pasted key is tried with the app as the person who added the account, then kept sealed with the id the app answered", async (context) => {
  const { knex, fake, pluginId, accountId, integrations, asPat, row } = await setup(context);
  const saved = await integrations.connections.saveCredentials(accountId, { key: " Bearer key-good " }, asPat);
  assert.deepEqual(saved, { app: "Projects", label: "pat@example.com", matched: [], unmatched: [], more: false });
  assert.deepEqual(fake.state.requests.map((request) => [request.key, request.actAs, request.method]), [
    ["key-good", "pat@example.com", "initialize"],
    ["key-good", "pat@example.com", "notifications/initialized"],
    ["key-good", "pat@example.com", "tools/list"]
  ]);
  const stored = await row();
  assert.deepEqual([stored.status, stored.label], ["connected", "pat@example.com"]);
  assert.ok(!JSON.stringify(stored.tokens).includes("key-good"), "the key is sealed");
  assert.deepEqual(unseal(stored.tokens, Buffer.from(VAULT, "base64")), { values: { key: "key-good", actAs: "17" }, access: "key-good", expiresAt: null });
  // Its actions kept for the switches on its page, as a sign-in's are.
  const app = await knex("connector_apps").where({ plugin_id: pluginId }).first();
  assert.deepEqual(app.tools, [{ id: "projects.list", name: "List projects", reads: true }, { id: "projects.create", name: "Make a project", reads: false }]);
});

test("a key the app turns down is refused in words and nothing is kept", async (context) => {
  const { fake, accountId, integrations, asPat, row } = await setup(context);
  await assert.rejects(integrations.connections.saveCredentials(accountId, { key: "key-wrong" }, asPat), {
    statusCode: 400,
    code: "integrations_key_refused",
    message: "Projects turned that key down for pat@example.com: check it, and that it's for your own Projects account."
  });
  assert.deepEqual(fake.state.requests.map((request) => request.method), ["initialize"]);
  const stored = await row();
  assert.deepEqual([stored.status, stored.tokens, stored.label], ["needs-auth", null, null]);
});

test("a key with spaces in it is refused before the app is asked", async (context) => {
  const { fake, accountId, integrations, asPat } = await setup(context);
  await assert.rejects(integrations.connections.saveCredentials(accountId, { key: "key good" }, asPat), {
    statusCode: 400,
    code: "integrations_key_invalid",
    message: "Paste the key as it was given: one line, without spaces."
  });
  assert.equal(fake.state.requests.length, 0);
});

test("every action is listed and run as the person who added the account, by the id the app answered", async (context) => {
  const { fake, accountId, integrations, asPat } = await setup(context);
  await integrations.connections.saveCredentials(accountId, { key: "key-good" }, asPat);
  fake.state.requests.length = 0;
  const { tools } = await integrations.connectors.actions(accountId, asPat);
  assert.deepEqual(tools.map((tool) => tool.name), ["projects.list", "projects.create"]);
  assert.deepEqual(await integrations.connectors.use(accountId, "projects.create", { name: "Harbour" }, asPat), { text: "Pat made the project Harbour.", isError: false });
  assert.deepEqual(
    fake.state.requests.filter((request) => request.method === "tools/list" || request.method === "tools/call").map((request) => [request.actAs, request.method, request.tool]),
    [["17", "tools/list", null], ["17", "tools/call", "projects.create"]]
  );
});

test("a plain personal key is sent alone, naming nobody, and the account is labelled with the app's host", async (context) => {
  const { fake, accountId, integrations, asPat, row } = await setup(context, { mcp: {}, keys: { "key-pat": "17" } });
  const saved = await integrations.connections.saveCredentials(accountId, { key: "key-pat" }, asPat);
  assert.equal(saved.label, new URL(fake.url).host);
  assert.deepEqual(await integrations.connectors.use(accountId, "projects.list", {}, asPat), { text: "Pat's projects: Harbour, Bridge", isError: false });
  assert.deepEqual([...new Set(fake.state.requests.map((request) => request.actAs))], [""]);
  assert.deepEqual(unseal((await row()).tokens, Buffer.from(VAULT, "base64")).values, { key: "key-pat" });
});

test("a key the app turns down later signs the account out, for its person to enter it again", async (context) => {
  const { fake, accountId, integrations, asPat, row } = await setup(context);
  await integrations.connections.saveCredentials(accountId, { key: "key-good" }, asPat);
  fake.revoke("key-good");
  await assert.rejects(integrations.connectors.use(accountId, "projects.list", {}, asPat), {
    statusCode: 409,
    code: "integrations_connector_signed_out",
    message: "Projects isn't connected any more: it turned down the key. Enter a new key in Connect apps."
  });
  const stored = await row();
  assert.deepEqual([stored.status, stored.tokens], ["needs-auth", null]);
});

test("nobody enters a key on another person's own account, the home's owners included", async (context) => {
  const { knex, fake, pluginId, integrations, asPat, asSam } = await setup(context);
  const samsHome = asSam.context.workspace.id;
  const [samsAccount] = await knex("plugin_accounts").insert({ user_id: asSam.context.actor.id, workspace_id: samsHome, plugin_id: pluginId, name: "" }).returning("id");
  await assert.rejects(integrations.connections.saveCredentials(String(samsAccount.id), { key: "key-good" }, asPat), {
    statusCode: 403,
    code: "integrations_personal_account_forbidden",
    message: "Only the person who added this Projects account enters its key: it acts as them."
  });
  assert.equal(fake.state.requests.length, 0);
});
