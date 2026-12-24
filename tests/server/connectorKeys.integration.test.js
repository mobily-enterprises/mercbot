import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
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
import { connectionsWith, sealedValuesFor } from "../support/sealedValues.mjs";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";
import { createConnectorWatches } from "../../packages/integrations/src/server/connectorWatches.js";

// An app that hosts its own connection point and signs in with a key (D-288, D-290), against the disposable test
// database and a stand-in that answers as docs/mcp-keys.md says (tests/support/fakeKeyMcp.mjs). A person adds their own
// user key, which acts only as them and names nobody; an owner or admin adds the home's super key, which names, on each
// call, the person whose turn it is by their sign-in address. Each key is tried with the app as the kind it was added as
// before it's kept, sealed; nobody's call uses another person's own key; a person the app has no user for is told to
// connect their own; and a key the app turns down later signs the account out.
const VAULT = randomBytes(32).toString("base64");
const ENV = Object.freeze({ APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: VAULT });
const KIND = Object.freeze({ id: "keyKind", label: "Whose key", choices: [{ value: "user", label: "My own key" }, { value: "home", label: "The home's key" }] });

// One connection and the integrations' and account's handles for the file, stopped after every test's own cleanup has
// run; each test has its own people, home, stand-in app and accounts.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const { profiles, features } = await ownedHandles(knex, fileCleanup, { "mercbot.integrations": INTEGRATIONS_OWNS, "mercbot.account": ACCOUNT_OWNS });

/**
 * A home of the test's own whose owner is Pat (pat@example.com) and whose members are Sam (sam@example.com) and Lee
 * (lee@example.com, whom the app doesn't have), an account of a stand-in app of the test's own for each of them, and the
 * integrations service a server builds on them.
 */
async function setup(context, { mcp = { actAs: "email" } } = {}) {
  const fake = await startFakeKeyMcp(context);
  const stamp = newStamp();
  // Made without their own cleanup: the test's rows go in the order below.
  const [patId, samId, leeId] = await newPeople({ knex }, ["Pat", "Sam", "Lee"], { stamp });
  const { homeId } = await newHome({ knex }, patId, { members: [samId, leeId], name: "Keys", slug: "keys", stamp });
  const pluginId = `projects-${stamp}`;
  const catalogue = [{
    id: pluginId,
    name: "Projects",
    personal: true,
    mcp: { url: fake.url, ...mcp },
    credentials: { kind: "mcp-key", home: false, fields: [{ id: "key", label: "Key", secret: true }, ...(mcp.actAs ? [KIND] : [])] },
    limits: { requests: 6000, seconds: 60 }
  }];
  const accountRows = await knex("plugin_accounts").insert([patId, samId, leeId].map((userId) => ({ user_id: userId, workspace_id: homeId, plugin_id: pluginId, name: "" }))).returning("id");
  const [patsAccount, samsAccount, leesAccount] = accountRows.map((row) => String(row.id));
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex("connector_apps").where({ plugin_id: pluginId }).del();
    await knex("users").whereIn("id", [patId, samId, leeId]).del();
  });
  const accountService = createAccountService({
    ...features["mercbot.account"], directory: { botOwner: async () => null }, profiles, env: ENV, copyRunners: null,
    vaultKeys: createVaultKeys({ ...features["mercbot.account"], keeper: null, localKeeper: createLocalKeeper(ENV), env: ENV })
  });
  const { resources, systemContext } = features["mercbot.integrations"];
  const emails = new Map([[patId, "pat@example.com"], [samId, "sam@example.com"], [leeId, "lee@example.com"]]);
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const connections = connectionsWith({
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
    emailOf: async (userId) => emails.get(String(userId)) || "",
    memberWithEmail: async () => null
  });
  // What people asked an app's event stream to watch (D-265), kept as a server keeps them; no server holds a stream here.
  const watches = createConnectorWatches({ watches: resources.connectorWatches, notices: { publish: async () => {} }, systemContext, accounts });
  const integrations = createIntegrationsService({ resources, accounts, catalogue, connections, account: accountService, profiles, systemContext, watches });
  const as = (userId, permissions = []) => requestContextOptions({ user: { id: userId }, workspace: { id: homeId }, permissions });
  const row = (id = patsAccount) => knex("plugin_accounts").where({ id }).first();
  return {
    knex, fake, pluginId, integrations, row,
    accountId: patsAccount, samsAccount, leesAccount,
    asPat: as(patId, ["workspace.settings.update"]), asSam: as(samId), asLee: as(leeId)
  };
}

/** The requests the stand-in was sent, as [key, Act-As-User, method]. */
const sent = (fake) => fake.state.requests.map((request) => [request.key, request.actAs, request.method]);
const opened = (stored) => sealedValuesFor(ENV).open(stored.tokens, "plugin_accounts:tokens", String(stored.id));

// ---- A person's own user key ----

test("a person's own key is tried naming them, then naming nobody, and kept sealed as their own", async (context) => {
  const { knex, fake, pluginId, accountId, integrations, asPat, row } = await setup(context);
  const saved = await integrations.connections.saveCredentials(accountId, { key: " Bearer key-pat ", keyKind: "user" }, asPat);
  assert.deepEqual(saved, { app: "Projects", label: "pat@example.com", matched: [], unmatched: [], more: false });
  assert.deepEqual(sent(fake), [
    ["key-pat", "pat@example.com", "initialize"],
    ["key-pat", "pat@example.com", "notifications/initialized"],
    ["key-pat", "pat@example.com", "tools/list"],
    ["key-pat", "", "initialize"],
    ["key-pat", "", "notifications/initialized"],
    ["key-pat", "", "tools/list"]
  ]);
  const stored = await row();
  assert.deepEqual([stored.status, stored.label], ["connected", "pat@example.com"]);
  assert.ok(!JSON.stringify(stored.tokens).includes("key-pat"), "the key is sealed");
  assert.deepEqual(await opened(stored), { values: { key: "key-pat", keyKind: "user" }, access: "key-pat", expiresAt: null });
  // Its actions kept for the switches on its page, as a sign-in's are.
  const app = await knex("connector_apps").where({ plugin_id: pluginId }).first();
  assert.deepEqual(app.tools, [{ id: "projects.list", name: "List projects", reads: true }, { id: "projects.create", name: "Make a project", reads: false }]);
});

test("a person's own key's every action names nobody, and runs as the key's maker", async (context) => {
  const { fake, accountId, integrations, asPat } = await setup(context);
  await integrations.connections.saveCredentials(accountId, { key: "key-pat", keyKind: "user" }, asPat);
  fake.state.requests.length = 0;
  const { tools } = await integrations.connectors.actions(accountId, asPat);
  assert.deepEqual(tools.map((tool) => tool.name), ["projects.list", "projects.create"]);
  assert.deepEqual(await integrations.connectors.use(accountId, "projects.create", { name: "Harbour" }, asPat), { text: "Pat made the project Harbour.", isError: false });
  assert.deepEqual([...new Set(fake.state.requests.map((request) => request.actAs))], [""]);
});

test("someone else's user key is refused as not theirs, and nothing is kept", async (context) => {
  const { fake, accountId, integrations, asPat, row } = await setup(context);
  await assert.rejects(integrations.connections.saveCredentials(accountId, { key: "key-sam", keyKind: "user" }, asPat), {
    statusCode: 400,
    code: "integrations_key_not_yours",
    message: "Projects won't act as pat@example.com with that key: it's someone else's. Enter a key you made in Projects yourself."
  });
  assert.deepEqual(sent(fake), [["key-sam", "pat@example.com", "initialize"]]);
  const stored = await row();
  assert.deepEqual([stored.status, stored.tokens], ["needs-auth", null]);
});

test("a super key added as someone's own is refused as the home's kind of key, and nothing is kept", async (context) => {
  const { accountId, integrations, asPat, row } = await setup(context);
  await assert.rejects(integrations.connections.saveCredentials(accountId, { key: "key-super", keyKind: "user" }, asPat), {
    statusCode: 400,
    code: "integrations_key_acts_for_anyone",
    message: "That Projects key acts for anyone it names, so it's a key for the whole home: add it as the home's key, or enter a key you made in Projects yourself."
  });
  assert.equal((await row()).tokens, null);
});

test("a key the app turns down is refused in words and nothing is kept", async (context) => {
  const { fake, accountId, integrations, asPat, row } = await setup(context);
  await assert.rejects(integrations.connections.saveCredentials(accountId, { key: "key-wrong", keyKind: "user" }, asPat), {
    statusCode: 400,
    code: "integrations_key_refused",
    message: "Projects turned that key down: check it, and that it's a Projects key."
  });
  assert.deepEqual(fake.state.requests.map((request) => request.method), ["initialize"]);
  const stored = await row();
  assert.deepEqual([stored.status, stored.tokens, stored.label], ["needs-auth", null, null]);
});

test("a key with spaces in it is refused before the app is asked", async (context) => {
  const { fake, accountId, integrations, asPat } = await setup(context);
  await assert.rejects(integrations.connections.saveCredentials(accountId, { key: "key good", keyKind: "user" }, asPat), {
    statusCode: 400,
    code: "integrations_key_invalid",
    message: "Paste the key as it was given: one line, without spaces."
  });
  assert.equal(fake.state.requests.length, 0);
});

test("a key whose kind isn't one of the form's choices is refused before the app is asked", async (context) => {
  const { fake, accountId, integrations, asPat } = await setup(context);
  await assert.rejects(integrations.connections.saveCredentials(accountId, { key: "key-pat", keyKind: "everyone" }, asPat), {
    statusCode: 400,
    code: "integrations_credentials_field_choice",
    message: "Choose one of Whose key's choices."
  });
  assert.equal(fake.state.requests.length, 0);
});

test("nobody's call uses another person's own key: Sam's turn on Pat's account is refused and nothing is sent", async (context) => {
  const { fake, accountId, integrations, asPat, asSam } = await setup(context);
  await integrations.connections.saveCredentials(accountId, { key: "key-pat", keyKind: "user" }, asPat);
  fake.state.requests.length = 0;
  for (const work of [() => integrations.connectors.use(accountId, "projects.list", {}, asSam), () => integrations.connectors.actions(accountId, asSam)]) {
    await assert.rejects(work(), {
      statusCode: 403,
      code: "integrations_key_not_theirs",
      message: "This Projects account is another person's own: it acts only as them, so only their turns use it."
    });
  }
  assert.equal(fake.state.requests.length, 0);
});

// An app that tells of events on a stream keeps its watches in Mercbot (D-265), answered before the app is called: a
// person's own key's watches are theirs alone too, so another member's turn can't watch with it, end its watches or
// read them.
test("nobody watches, ends or lists the watches of another person's own key: Sam's turn on Pat's account is refused", async (context) => {
  const stream = { watch: "projects.watch", unwatch: "projects.unwatch", list: "projects.watches" };
  const { knex, fake, accountId, integrations, asPat, asSam } = await setup(context, { mcp: { actAs: "email", stream } });
  await integrations.connections.saveCredentials(accountId, { key: "key-pat", keyKind: "user" }, asPat);
  const kept = JSON.parse((await integrations.connectors.use(accountId, "projects.watch", { project: "harbour" }, asPat)).text).watch;
  fake.state.requests.length = 0;
  const answers = [];
  for (const [name, input] of [["projects.watch", { project: "secret" }], ["projects.unwatch", { watchId: kept.watchId }], ["projects.watches", {}]]) {
    answers.push(await integrations.connectors.use(accountId, name, input, asSam).then((answer) => answer.text, (error) => [error.statusCode, error.code]));
  }
  assert.deepEqual(answers, [[403, "integrations_key_not_theirs"], [403, "integrations_key_not_theirs"], [403, "integrations_key_not_theirs"]]);
  const left = await knex("connector_watches").where({ account_id: accountId }).select("input");
  assert.deepEqual([left.map((row) => row.input), fake.state.requests.length], [[{ project: "harbour" }], 0]);
});

test("a plain key of an app that names nobody is sent alone, and the account is labelled with the app's host", async (context) => {
  const { fake, accountId, integrations, asPat, row } = await setup(context, { mcp: {} });
  const saved = await integrations.connections.saveCredentials(accountId, { key: "key-pat" }, asPat);
  assert.equal(saved.label, new URL(fake.url).host);
  assert.deepEqual(await integrations.connectors.use(accountId, "projects.list", {}, asPat), { text: "Pat's projects: Harbour, Bridge", isError: false });
  assert.deepEqual([...new Set(fake.state.requests.map((request) => request.actAs))], [""]);
  assert.deepEqual((await opened(await row())).values, { key: "key-pat" });
});

test("a key the app turns down later signs the account out, for its person to enter it again", async (context) => {
  const { fake, accountId, integrations, asPat, row } = await setup(context);
  await integrations.connections.saveCredentials(accountId, { key: "key-pat", keyKind: "user" }, asPat);
  fake.revoke("key-pat");
  await assert.rejects(integrations.connectors.use(accountId, "projects.list", {}, asPat), {
    statusCode: 409,
    code: "integrations_connector_signed_out",
    message: "Projects isn't connected any more: it turned down the key. Enter a new key in Connect accounts."
  });
  const stored = await row();
  assert.deepEqual([stored.status, stored.tokens], ["needs-auth", null]);
});

test("nobody enters a key on another person's own account, the home's owners included", async (context) => {
  const { fake, samsAccount, integrations, asPat } = await setup(context);
  await assert.rejects(integrations.connections.saveCredentials(samsAccount, { key: "key-pat", keyKind: "user" }, asPat), {
    statusCode: 403,
    code: "integrations_personal_account_forbidden",
    message: "Only the person who added this Projects account enters its key: it acts as them."
  });
  assert.equal(fake.state.requests.length, 0);
});

// ---- The home's super key ----

test("the home's key is tried as the owner adding it, then naming nobody, and kept sealed as the home's", async (context) => {
  const { fake, accountId, integrations, asPat, row } = await setup(context);
  const saved = await integrations.connections.saveCredentials(accountId, { key: "key-super", keyKind: "home" }, asPat);
  assert.deepEqual(saved, { app: "Projects", label: new URL(fake.url).host, matched: [], unmatched: [], more: false });
  assert.deepEqual(sent(fake), [
    ["key-super", "pat@example.com", "initialize"],
    ["key-super", "pat@example.com", "notifications/initialized"],
    ["key-super", "pat@example.com", "tools/list"],
    ["key-super", "", "initialize"]
  ]);
  const stored = await row();
  assert.deepEqual([stored.status, stored.label], ["connected", new URL(fake.url).host]);
  assert.deepEqual(await opened(stored), { values: { key: "key-super", keyKind: "home" }, access: "key-super", expiresAt: null });
});

test("a member who doesn't manage the home can't add the home's key, and nothing is sent", async (context) => {
  const { fake, samsAccount, integrations, asSam, row } = await setup(context);
  await assert.rejects(integrations.connections.saveCredentials(samsAccount, { key: "key-super", keyKind: "home" }, asSam), {
    statusCode: 403,
    code: "integrations_home_key_forbidden",
    message: "Only the home's owners and admins add Projects's key for the whole home. Add your own key instead."
  });
  assert.equal(fake.state.requests.length, 0);
  assert.equal((await row(samsAccount)).tokens, null);
});

test("a member who doesn't manage the home can't replace the home's key", async (context) => {
  const { fake, accountId, integrations, asPat, asSam } = await setup(context);
  await integrations.connections.saveCredentials(accountId, { key: "key-super", keyKind: "home" }, asPat);
  fake.state.requests.length = 0;
  await assert.rejects(integrations.connections.saveCredentials(accountId, { key: "key-sam", keyKind: "user" }, asSam), {
    statusCode: 403,
    code: "integrations_account_manage_forbidden"
  });
  assert.equal(fake.state.requests.length, 0);
});

test("a user key added as the home's is refused as only its maker's, and nothing is kept", async (context) => {
  const { accountId, integrations, asPat, row } = await setup(context);
  await assert.rejects(integrations.connections.saveCredentials(accountId, { key: "key-pat", keyKind: "home" }, asPat), {
    statusCode: 400,
    code: "integrations_key_acts_as_maker",
    message: "That Projects key acts only as the person who made it: add it as your own key. The home's key is one that acts for anyone it names, made by an admin of Projects."
  });
  assert.equal((await row()).tokens, null);
});

test("the home's key acts, on each call, as the person whose turn it is, by their sign-in address", async (context) => {
  const { fake, accountId, integrations, asPat, asSam } = await setup(context);
  await integrations.connections.saveCredentials(accountId, { key: "key-super", keyKind: "home" }, asPat);
  fake.state.requests.length = 0;
  assert.deepEqual(await integrations.connectors.use(accountId, "projects.create", { name: "Harbour" }, asSam), { text: "Sam made the project Harbour.", isError: false });
  assert.deepEqual(await integrations.connectors.use(accountId, "projects.list", {}, asPat), { text: "Pat's projects: Harbour, Bridge", isError: false });
  assert.deepEqual(
    fake.state.requests.filter((request) => request.method === "tools/call").map((request) => [request.actAs, request.tool]),
    [["sam@example.com", "projects.create"], ["pat@example.com", "projects.list"]]
  );
  assert.deepEqual([...new Set(fake.state.requests.map((request) => request.actAs))], ["sam@example.com", "pat@example.com"]);
});

test("the home's key on the turn of a person the app has no user for: connect your own, and the home's key stays", async (context) => {
  const { fake, accountId, integrations, asPat, asLee, row } = await setup(context);
  await integrations.connections.saveCredentials(accountId, { key: "key-super", keyKind: "home" }, asPat);
  fake.state.requests.length = 0;
  await assert.rejects(integrations.connectors.use(accountId, "projects.list", {}, asLee), {
    statusCode: 409,
    code: "integrations_key_person_unmatched",
    message: "Projects has no user with your sign-in address (lee@example.com), so the home's Projects key can't act for you. Connect your own Projects: enter your own key in Connect accounts."
  });
  assert.deepEqual(sent(fake), [["key-super", "lee@example.com", "initialize"]]);
  assert.equal((await row()).status, "connected");
});

test("the home's key adder the app has no user for is refused, and nothing is kept", async (context) => {
  const { leesAccount, knex, integrations, row } = await setup(context);
  const lee = await knex("plugin_accounts").where({ id: leesAccount }).first();
  const asLeeManaging = requestContextOptions({ user: { id: String(lee.user_id) }, workspace: { id: String(lee.workspace_id) }, permissions: ["workspace.settings.update"] });
  await assert.rejects(integrations.connections.saveCredentials(leesAccount, { key: "key-super", keyKind: "home" }, asLeeManaging), {
    statusCode: 400,
    code: "integrations_key_person_unmatched",
    message: "Projects has no user with your sign-in address (lee@example.com): the home's key acts as each person by theirs."
  });
  assert.equal((await row(leesAccount)).tokens, null);
});

test("the accounts a call reaches say whose key each is: a person's own, or the home's", async (context) => {
  const { accountId, samsAccount, integrations, asPat, asSam } = await setup(context);
  await integrations.connections.saveCredentials(accountId, { key: "key-super", keyKind: "home" }, asPat);
  await integrations.connections.saveCredentials(samsAccount, { key: "key-sam", keyKind: "user" }, asSam);
  const reached = await integrations.reachableAccounts(asSam, { status: "connected" });
  assert.deepEqual(reached.map((account) => [account.id, account.keyKind]), [[accountId, "home"], [samsAccount, "user"]]);
  assert.ok(reached.every((account) => !("tokens" in account)), "no key leaves integrations");
});
