import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import net from "node:net";
import test, { after } from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { startFakeMcp } from "../support/fakeMcpServer.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { separateHome } from "../support/homes.mjs";
import { withinOrFail } from "../support/within.mjs";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { publicFetch } from "../../packages/account/src/server/publicAddress.js";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { connectionsWith, sealedValuesFor } from "../support/sealedValues.mjs";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createIntegrationsService } from "../../packages/integrations/src/server/integrationsService.js";
import { createOAuth } from "../../packages/integrations/src/server/oauth.js";

// The general connector (D-34), against the disposable test database and a stand-in app that hosts its own connection
// point (tests/support/fakeMcpServer.mjs): the app is found from what it says about itself, this copy registers there
// once and every server reuses that, people sign in with PKCE for the app's own address, its actions are listed and
// run over Streamable HTTP, keys are renewed, a withdrawn sign-in signs the account out, and disconnecting withdraws
// it at the app too.
const VAULT = randomBytes(32).toString("base64");
const VAULT_KEY = Buffer.from(VAULT, "base64");
// The app sending the browser back: no one is signed in to that call.
const NO_ONE = requestContextOptions({});
const ENV = Object.freeze({ APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: VAULT });
const CALLBACK = "http://localhost:4000/api/connections/callback";

/**
 * How the servers reach the stand-in app (publicFetch(true)), watched: `ends(count)` resolves once the app has answered
 * that many sessions' ends, and while `renewals.held` is a promise, each key renewal waits for it before it is sent.
 */
function watchedReach() {
  const reach = publicFetch(true);
  const sessions = { ended: 0, waiting: new Set() };
  const renewals = { held: null };
  const fetch = async (url, init) => {
    if (renewals.held && init?.body instanceof URLSearchParams && init.body.get("grant_type") === "refresh_token") await renewals.held;
    const response = await reach(url, init);
    if (init?.method === "DELETE") {
      sessions.ended += 1;
      for (const check of sessions.waiting) check();
    }
    return response;
  };
  const ends = (count) => withinOrFail(new Promise((resolve) => {
    const check = () => {
      if (sessions.ended < count) return;
      sessions.waiting.delete(check);
      resolve();
    };
    sessions.waiting.add(check);
    check();
  }), `${count} sessions' ends`);
  return { fetch, ends, renewals };
}

/**
 * The test database's first person with one account of a stand-in app of the test's own (its plugin id is unique to
 * the test) in a home of the test's own, and `serve(env)`: the integrations service and its sign-ins as a fresh
 * server builds them.
 */
// One connection and the integrations' and account's handles for the file, stopped after every test's own cleanup has
// run; each test has its own stand-in app, home, account and servers.
const fileCleanup = cleanupStack({ after });
const knex = await connectTestDatabase();
fileCleanup.after(() => knex.destroy());
const { profiles, features } = await ownedHandles(knex, fileCleanup, { "mercbot.integrations": INTEGRATIONS_OWNS, "mercbot.account": ACCOUNT_OWNS });

async function setup(context, { mcp = {} } = {}) {
  const fake = await startFakeMcp(context);
  const userId = String((await knex("users").orderBy("id").first()).id);
  const pluginId = `tasks-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`;
  // Its limit as plugin.json declares one (D-96): plenty, so these tests never wait their turns.
  const catalogue = [{ id: pluginId, name: "Tasks", mcp: { url: fake.url, whoami: "whoami", sends: ["add-comment"], ...mcp }, limits: { requests: 6000, seconds: 60 } }];
  const homeId = await separateHome(knex, userId);
  const [account] = await knex("plugin_accounts").insert({ user_id: userId, workspace_id: homeId, plugin_id: pluginId, name: "default" }).returning("*");
  context.after(async () => {
    await knex("plugin_actions_off").where({ plugin_id: pluginId }).del();
    await knex("workspaces").where({ id: homeId }).del();
    await knex("connector_apps").where({ plugin_id: pluginId }).del();
  });
  const accountService = createAccountService({
    ...features["mercbot.account"], directory: { botOwner: async () => null }, profiles, env: ENV, copyRunners: null,
    vaultKeys: createVaultKeys({ ...features["mercbot.account"], keeper: null, localKeeper: createLocalKeeper(ENV), env: ENV })
  });
  const { resources, systemContext } = features["mercbot.integrations"];
  const reach = watchedReach();
  // What a test hears of the servers' own writes: `locked()` as a server asks for an account's row lock, `forgotten()`
  // once a registration's delete has finished. The resources are frozen, so each server is given ones that tell.
  const hooks = { locked: () => {}, forgotten: () => {} };
  const pluginAccounts = Object.create(resources.pluginAccounts, {
    lock: { value: (...args) => {
      hooks.locked();
      return resources.pluginAccounts.lock(...args);
    } }
  });
  const connectorApps = Object.create(resources.connectorApps, {
    deleteWhere: { value: async (...args) => {
      const answer = await resources.connectorApps.deleteWhere(...args);
      hooks.forgotten();
      return answer;
    } }
  });
  const serve = (env = ENV) => {
    const accounts = createAccounts({ pluginAccounts, systemContext });
    const connections = connectionsWith({
      resources: { ...resources, pluginAccounts, connectorApps },
      accounts,
      // No home's calendars or address books here to forget when an account goes (D-315).
      forgetSynced: async () => {},
      systemContext,
      catalogue,
      env,
      oauthClient: createOAuth({ env, insecure: true }),
      // The stand-in is on this machine, which only tests may reach.
      fetch: reach.fetch,
      // No home is unlinked from in these tests.
      isMember: async () => false,
      recordActivity: async () => {},
      // This copy lends no sign-ins.
      bridgedSignIns: null
    });
    return createIntegrationsService({ resources, accounts, catalogue, connections, account: accountService, profiles, systemContext });
  };
  // The person owns the home, so they also switch its apps' actions on and off, as its owners and admins do (D-111).
  const as = requestContextOptions({ user: { id: userId }, workspace: { id: homeId }, permissions: ["workspace.settings.update"] });
  const row = () => knex("plugin_accounts").where({ id: account.id }).first();
  const app = () => knex("connector_apps").where({ plugin_id: pluginId }).first();
  return { knex, fake, catalogue, pluginId, accountId: String(account.id), serve, as, row, app, reach, hooks };
}

/** Connect, the person agreeing at the app, and the app sending the browser back: the callback's answer. */
async function signIn(integrations, fake, accountId, as) {
  const started = await integrations.connections.connect(accountId, as);
  const url = new URL(started.url);
  const back = await fake.consent(url);
  assert.equal(`${back.origin}${back.pathname}`, CALLBACK);
  return { url, result: await integrations.connections.callback(Object.fromEntries(back.searchParams), browserOf(started), NO_ONE) };
}

/** The cookies of the browser a sign-in started in, which its callback brings back (D-97). */
function browserOf(started) {
  return { [started.cookie.name]: started.cookie.value };
}

/** The key the account now holds, opened. */
async function keysOf(row) {
  const found = await row();
  return sealedValuesFor(ENV).open(found.tokens, "plugin_accounts:tokens", String(found.id));
}

// Discovery and registration: the app's 401 named its description, which named its sign-in server.
test("an app is found from what it says about itself and registered once, its registration kept sealed", async (context) => {
  const { fake, accountId, serve, as, app } = await setup(context);
  const { url } = await signIn(serve(), fake, accountId, as);
  assert.equal(`${url.origin}${url.pathname}`, `${fake.base}/auth/authorize`);
  assert.deepEqual(
    ["client_id", "redirect_uri", "response_type", "scope", "code_challenge_method", "resource"].map((name) => url.searchParams.get(name)),
    ["client-1", CALLBACK, "code", "tasks", "S256", fake.url]
  );
  assert.equal(fake.state.registrations, 1);
  const stored = await app();
  assert.equal(stored.redirect_uri, CALLBACK);
  assert.deepEqual([stored.server.issuer, stored.server.resource, stored.server.scopes], [`${fake.base}/auth`, fake.url, ["tasks"]]);
  assert.equal(JSON.stringify(stored.client).includes("client-1"), false, "nothing of it is stored in plain");
  assert.deepEqual(await sealedValuesFor(ENV).open(stored.client, "connector_apps:client", stored.plugin_id), { id: "client-1", secret: null, method: "none" });
});

test("a person signed in to an app is labelled with who the app says signed in, the keys kept sealed", async (context) => {
  const { fake, accountId, serve, as, row } = await setup(context);
  const now = Date.now();
  context.mock.timers.enable({ apis: ["Date"], now });
  const { result } = await signIn(serve(), fake, accountId, as);
  assert.deepEqual(result, { provider: "Tasks", label: "pat@example.com" });
  const signedIn = await row();
  assert.deepEqual([signedIn.status, signedIn.label, signedIn.sign_in_state], ["connected", "pat@example.com", null]);
  assert.equal(JSON.stringify(signedIn.tokens).includes("access-"), false, "nothing of them is stored in plain");
  assert.deepEqual(await keysOf(row), { access: "access-1", refresh: "refresh-1", expiresAt: now + 3_600_000, scope: null });
});

test("signing in to an app keeps its actions for the switches on its page", async (context) => {
  const { fake, pluginId, accountId, serve, as, app } = await setup(context);
  const integrations = serve();
  await signIn(integrations, fake, accountId, as);
  assert.deepEqual((await app()).tools.map((tool) => [tool.id, tool.reads]), [
    ["whoami", true], ["list-tasks", true], ["add-task", false], ["delete-task", false], ["add-comment", false], ["broken", true], ["refused", true]
  ]);
  const listed = (await integrations.list(as)).plugins.find((entry) => entry.id === pluginId);
  assert.deepEqual(listed.actions.slice(0, 3), [
    { id: "whoami", name: "Who am I", reads: true, enabled: true },
    { id: "list-tasks", name: "List tasks", reads: true, enabled: true },
    { id: "add-task", name: "Add a task", reads: false, enabled: true }
  ]);
});

// D-15: the registration is the copy's, kept in PostgreSQL for every server.
test("another server signing someone in uses the copy's registration", async (context) => {
  const { fake, accountId, serve, as } = await setup(context);
  await signIn(serve(), fake, accountId, as);
  await signIn(serve(), fake, accountId, as);
  assert.equal(fake.state.registrations, 1);
});

test("a copy whose address changed registers with the app again", async (context) => {
  const { fake, accountId, serve, as, app } = await setup(context);
  await signIn(serve(), fake, accountId, as);
  const moved = serve({ ...ENV, APP_PUBLIC_URL: "http://localhost:4100" });
  const movedUrl = new URL((await moved.connections.connect(accountId, as)).url);
  assert.deepEqual([movedUrl.searchParams.get("client_id"), fake.state.registrations], ["client-2", 2]);
  assert.equal((await app()).redirect_uri, "http://localhost:4100/api/connections/callback");
});

test("an app's actions are read over two pages and run, answering as JSON, as events, or with the app's own error", async (context) => {
  const { fake, accountId, serve, as } = await setup(context);
  const integrations = serve();
  await signIn(integrations, fake, accountId, as);
  const { tools, off } = await integrations.connectors.actions(accountId, as);
  assert.deepEqual([tools.length, off], [7, []]);
  assert.deepEqual(tools.find((tool) => tool.name === "add-task").inputSchema.required, ["content"]);
  assert.deepEqual(await integrations.connectors.use(accountId, "list-tasks", {}, as), { text: "Buy milk\nCall the vet", isError: false });
  assert.deepEqual(await integrations.connectors.use(accountId, "add-task", { content: "Buy a card" }, as), { text: 'Added "Buy a card".', isError: false });
  assert.deepEqual(await integrations.connectors.use(accountId, "broken", {}, as), { text: "No such project.", isError: true });
  await assert.rejects(integrations.connectors.use(accountId, "refused", {}, as), (error) => {
    assert.equal(error.code, "integrations_connector_refused");
    assert.equal(error.message, "Tasks refused that: Unknown project id");
    return true;
  });
  assert.deepEqual(fake.state.calls.slice(-4).map((call) => call.name), ["list-tasks", "add-task", "broken", "refused"]);
});

test("an app that always has another page of actions is read ten pages, never on and on", async (context) => {
  const { fake, accountId, serve, as } = await setup(context);
  const integrations = serve();
  await signIn(integrations, fake, accountId, as);
  // The app now answers 25 pages, each but the last naming the next.
  fake.settings.pages = 25;
  const before = fake.state.listings;
  const { tools } = await integrations.connectors.actions(accountId, as);
  assert.equal(fake.state.listings - before, 10, "ten tools/list requests");
  assert.deepEqual(tools.map((tool) => tool.name), Array.from({ length: 10 }, (_, page) => `page-${page + 1}`));
});

// D-96: the account's next turn is kept with it for every server, moved on by the pace's spacing for each request. Tasks
// allows 6000 requests a minute, so Normal, the pace of an account that never chose one (four tenths of it, half of that
// spread), spaces them 50 ms apart, from a clock the test stands still.
test("each listing page and action waits its turn in the account's Request pace", async (context) => {
  const { knex, fake, accountId, serve, as } = await setup(context);
  const now = Date.now();
  context.mock.timers.enable({ apis: ["Date"], now });
  const integrations = serve();
  await signIn(integrations, fake, accountId, as);
  const turn = () => knex("plugin_account_turns").where({ account_id: accountId }).first();
  assert.equal(await turn(), undefined, "signing in is the app's own, not a request of the account's");
  await integrations.connectors.actions(accountId, as);
  await integrations.connectors.use(accountId, "list-tasks", {}, as);
  await integrations.connectors.use(accountId, "add-task", { content: "Buy a card" }, as);
  assert.equal((await turn()).next_at.toISOString(), new Date(now + 4 * 50).toISOString(), "two listing pages and two actions, 50 ms apart");
});

test("an action switched off in Connect accounts isn't offered, and isn't run", async (context) => {
  const { fake, pluginId, accountId, serve, as } = await setup(context);
  const integrations = serve();
  await signIn(integrations, fake, accountId, as);
  await integrations.switchAction(pluginId, "delete-task", false, as);
  const switched = await integrations.connectors.actions(accountId, as);
  assert.deepEqual([switched.tools.some((tool) => tool.name === "delete-task"), switched.off], [false, ["Delete a task"]]);
  // The bot reads the action by the name its switch shows, and who can switch it on: the home's owners and admins
  // (D-112), not the person.
  await assert.rejects(integrations.connectors.use(accountId, "delete-task", { content: "Buy milk" }, as), {
    statusCode: 403,
    code: "integrations_connector_action_off",
    message: "The action \"Delete a task\" of Tasks is switched off for this home in Connect accounts, so it wasn't run. An owner or admin of the home can switch it on there."
  });
  assert.deepEqual(fake.state.tasks, ["Buy milk", "Call the vet"], "nothing was deleted");
});

test("switching off an action the app doesn't have is refused", async (context) => {
  const { pluginId, serve, as } = await setup(context);
  await assert.rejects(serve().switchAction(pluginId, "no-such-action", false, as), {
    statusCode: 404,
    code: "integrations_action_not_found",
    message: "That app has no such action."
  });
});

test("each conversation with the app ends its session there, once it's over", async (context) => {
  const { fake, accountId, serve, as, reach } = await setup(context);
  const integrations = serve();
  await signIn(integrations, fake, accountId, as);
  await integrations.connectors.actions(accountId, as);
  await integrations.connectors.use(accountId, "list-tasks", {}, as);
  // Three conversations: the sign-in's (its actions and who signed in), the listing's and the action's.
  await reach.ends(3);
  assert.equal(fake.state.ended, 3);
});

test("an app whose connection point moves is found and registered again at its new address", async (context) => {
  const { fake, catalogue, accountId, serve, as, app } = await setup(context);
  await signIn(serve(), fake, accountId, as);
  const moved = await startFakeMcp(context);
  catalogue[0].mcp.url = moved.url;
  const url = new URL((await serve().connections.connect(accountId, as)).url);
  assert.equal(`${url.origin}${url.pathname}`, `${moved.base}/auth/authorize`);
  assert.deepEqual([url.searchParams.get("client_id"), url.searchParams.get("resource"), moved.state.registrations], ["client-1", moved.url, 1]);
  const stored = (await app()).server;
  assert.deepEqual([stored.url, stored.issuer, stored.resource], [moved.url, `${moved.base}/auth`, moved.url]);
});
/** An account signed in to the stand-in app: its service, its first keys and its row. */
async function signedIn(context) {
  const f = await setup(context);
  const integrations = f.serve();
  await signIn(integrations, f.fake, f.accountId, f.as);
  return { ...f, integrations, first: await keysOf(f.row) };
}

test("a key about to run out is renewed first, and the app's new refresh key kept in place of the used one", async (context) => {
  const { knex, fake, accountId, as, row, integrations, first } = await signedIn(context);
  await knex("plugin_accounts").where({ id: accountId }).update({ tokens: seal({ ...first, expiresAt: Date.now() - 1000 }, VAULT_KEY) });
  assert.equal((await integrations.connectors.use(accountId, "list-tasks", {}, as)).isError, false);
  const renewed = await keysOf(row);
  assert.deepEqual([fake.state.refreshes, first.access, first.refresh, renewed.access, renewed.refresh], [1, "access-1", "refresh-1", "access-2", "refresh-2"]);
});

test("a key the app refuses before its time (401) is renewed once and the call tried again", async (context) => {
  const { fake, accountId, as, integrations } = await signedIn(context);
  fake.expireAccessKeys();
  assert.equal((await integrations.connectors.use(accountId, "list-tasks", {}, as)).isError, false);
  assert.equal(fake.state.refreshes, 1);
});

test("a sign-in withdrawn on the app's own site signs the account out, still named, and tells the bot plainly", async (context) => {
  const { fake, accountId, as, row, integrations } = await signedIn(context);
  fake.withdrawAll();
  await assert.rejects(integrations.connectors.use(accountId, "list-tasks", {}, as), {
    code: "integrations_connector_signed_out",
    message: "Tasks isn't connected any more: its sign-in was withdrawn or has run out. Sign in again from Connect accounts."
  });
  const signedOut = await row();
  assert.deepEqual([signedOut.status, signedOut.tokens, signedOut.label], ["needs-auth", null, "pat@example.com"]);
  await assert.rejects(integrations.connectors.actions(accountId, as), { code: "integrations_account_signed_out" });
});

test("an account signed out by a withdrawn sign-in connects again when signed in again", async (context) => {
  const { fake, accountId, as, row, integrations } = await signedIn(context);
  fake.withdrawAll();
  await assert.rejects(integrations.connectors.use(accountId, "list-tasks", {}, as), { code: "integrations_connector_signed_out" });
  await signIn(integrations, fake, accountId, as);
  assert.equal((await row()).status, "connected");
});

// Notion and Todoist take each refresh key once. Two servers renewing one account's key at the same moment: the second
// waits for the first and goes on with its new key, where it used to send the used refresh key, be refused and sign
// the account out (D-15). Each renewal is held until both servers have come to the account's lock, so both ask while the
// other's renewal is on its way.
test("two servers renewing one account's key at once renew it once, and both go on with the new key", async (context) => {
  const { knex, fake, accountId, serve, as, row, reach, hooks } = await setup(context);
  await signIn(serve(), fake, accountId, as);
  const first = await keysOf(row);
  let release = () => {};
  let locks = 0;
  hooks.locked = () => {
    locks += 1;
    if (locks === 2) release();
  };
  const both = () => {
    locks = 0;
    reach.renewals.held = withinOrFail(new Promise((resolve) => { release = resolve; }), "both servers coming to the account's lock");
    return Promise.all([serve(), serve()].map((server) => server.connectors.use(accountId, "list-tasks", {}, as)));
  };

  // About to run out on both.
  await knex("plugin_accounts").where({ id: accountId }).update({ tokens: seal({ ...first, expiresAt: Date.now() - 1000 }, VAULT_KEY) });
  assert.deepEqual((await both()).map((answer) => answer.isError), [false, false]);
  assert.equal(fake.state.refreshes, 1);
  assert.deepEqual([(await row()).status, (await keysOf(row)).refresh === first.refresh], ["connected", false]);

  // Refused by the app on both before its time (401).
  fake.expireAccessKeys();
  assert.deepEqual((await both()).map((answer) => answer.isError), [false, false]);
  assert.equal(fake.state.refreshes, 2);
  assert.equal((await row()).status, "connected");
});

test("removing an account withdraws its sign-in at the app first, as whoever runs the copy disconnecting it does", async (context) => {
  const { fake, accountId, serve, as, row } = await setup(context);
  const integrations = serve();
  // Whoever runs the copy disconnects it: withdrawn at the app, the account kept.
  await signIn(integrations, fake, accountId, as);
  const first = (await keysOf(row)).refresh;
  await integrations.connections.disconnectAnywhere(accountId);
  assert.deepEqual(fake.state.revoked, [first]);
  const kept = await row();
  assert.deepEqual([kept.status, kept.tokens, kept.label], ["needs-auth", null, null]);
  await assert.rejects(integrations.connectors.use(accountId, "list-tasks", {}, as), { code: "integrations_account_signed_out" });

  // Its person removes it (D-110): withdrawn at the app, then gone.
  await signIn(integrations, fake, accountId, as);
  const second = (await keysOf(row)).refresh;
  await integrations.removeAccount(accountId, as);
  assert.deepEqual(fake.state.revoked, [first, second]);
  assert.equal(await row(), undefined);
  await assert.rejects(integrations.connectors.use(accountId, "list-tasks", {}, as), { statusCode: 404, code: "integrations_account_not_found" });
});

test("an app whose sign-in can't be trusted or used gets a plain answer", async (context) => {
  const { fake, accountId, pluginId, serve, as, app, hooks } = await setup(context);
  const connect = () => serve().connections.connect(accountId, as);

  // A sign-in this copy would lend to another copy (startBridgedSignIn) is refused before the app is even looked at.
  const lent = [];
  const connectionFor = async (id) => lent.push(id);
  await assert.rejects(serve().connections.startBridgedSignIn(pluginId, { connectionFor, lentTo: "1" }, NO_ONE), { code: "integrations_hub_sign_in_unset" });
  assert.deepEqual(lent, [], "no bridge connection is made for it");
  assert.equal(fake.state.registrations, 0);
  const refusal = (code, message) => (error) => {
    assert.equal(error.code, code);
    assert.equal(error.message, message);
    return true;
  };

  // Describing another address: another app could be passing itself off as this one.
  fake.settings.resource = "https://elsewhere.example/mcp";
  await assert.rejects(connect(), refusal("integrations_connector_discovery_failed", "Couldn't reach Tasks's sign-in (it described another address). Try again in a few minutes."));
  fake.settings.resource = null;

  // A sign-in without PKCE isn't used.
  fake.settings.pkce = false;
  await assert.rejects(connect(), refusal("integrations_connector_discovery_failed", "Couldn't reach Tasks's sign-in (its sign-in doesn't offer PKCE). Try again in a few minutes."));
  fake.settings.pkce = true;

  // Registration refused, and an app that doesn't let Mercbot register with no app of this copy's own set up.
  fake.settings.refuseRegistration = true;
  await assert.rejects(connect(), refusal("integrations_connector_registration_refused", "Tasks didn't let Mercbot register for sign-in (invalid_client_metadata: redirect_uri must start with https in Production)."));
  fake.settings.refuseRegistration = false;
  fake.settings.registration = false;
  await assert.rejects(connect(), refusal("integrations_connector_unregistered", "Tasks doesn't let Mercbot register itself, and no Tasks app is set up on this copy."));
  assert.equal(await app(), undefined, "nothing is stored for a sign-in that can't work");
  fake.settings.registration = true;

  // An app that has forgotten this copy's registration: the sign-in fails plainly, and the next one registers again.
  const integrations = serve();
  const started = await integrations.connections.connect(accountId, as);
  const back = await fake.consent(new URL(started.url));
  fake.forgetClients();
  const logged = context.mock.method(console, "error", () => {});
  // The registration is dropped in the background, once the refusal is answered: the test waits for that delete.
  const drop = withinOrFail(new Promise((resolve) => { hooks.forgotten = resolve; }), "the forgotten registration's drop");
  await assert.rejects(integrations.connections.callback(Object.fromEntries(back.searchParams), browserOf(started), NO_ONE), {
    statusCode: 400, code: "integrations_sign_in_refused", message: "Tasks didn't accept the sign-in (invalid_client: Unknown client)."
  });
  assert.deepEqual(logged.mock.calls.map((call) => call.arguments), [["Tasks sign-in failed: invalid_client: Unknown client"]]);
  await drop;
  assert.equal(await app(), undefined, "the forgotten registration is dropped");
  await signIn(serve(), fake, accountId, as);
  assert.equal(fake.state.registrations, 2);
});

// The copy's own registered app (plugin.json "mcp": { "env" }) is for an app at the catalogue's own address: for an app
// each person reaches at their own (D-265), the sign-in server is one the person chose, which would be sent the app's
// secret at the first code exchange. Refused there, as an app with no registration is, and nothing is stored.
test("an app each person reaches at their own address never signs in with this copy's own registered app", async (context) => {
  const { knex, fake, accountId, serve, as, app } = await setup(context, { mcp: { env: "TASKS", address: { path: "/mcp" } } });
  await knex("plugin_accounts").where({ id: accountId }).update({ address: fake.url });
  fake.settings.registration = false;
  const own = serve({ ...ENV, TASKS_CLIENT_ID: "copy-client", TASKS_CLIENT_SECRET: "copy-secret" });
  const answer = await own.connections.connect(accountId, as).then(() => "started", (error) => [error.statusCode, error.code]);
  assert.deepEqual([answer, await app()], [[409, "integrations_connector_unregistered"], undefined]);
});

test("an app that can't be reached says so", async (context) => {
  // A port the system gave this test and took back, so nothing listens there.
  const closed = net.createServer();
  await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
  const { port } = closed.address();
  await new Promise((resolve) => closed.close(resolve));
  const { accountId, serve, as } = await setup(context, { mcp: { url: `http://127.0.0.1:${port}/mcp` } });
  await assert.rejects(serve().connections.connect(accountId, as), (error) => {
    assert.equal(error.code, "integrations_connector_discovery_failed");
    assert.equal(error.message, "Couldn't reach Tasks's sign-in (no answer). Try again in a few minutes.");
    return true;
  });
});
