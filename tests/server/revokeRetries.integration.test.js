import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { startTestFeatures } from "@jskit-ai/resource-runtime/test";
import { UsersExtensionsProvider } from "@jskit-ai/users-core/server/UsersExtensionsProvider";
import { UsersIdentityProvider } from "@jskit-ai/users-core/server/UsersIdentityProvider";
import { WorkspaceRecordsFeature } from "@jskit-ai/workspaces-core/test/WorkspaceRecordsFeature";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testFeatureEnv } from "../support/testEnv.mjs";
import { seal, unseal } from "../../packages/account/src/server/vaultCrypto.js";
import { BotRecordsFeature } from "../../packages/bots/src/server/records/BotRecordsFeature.js";
import { createAccountDeletingWithdrawal } from "../../packages/integrations/src/server/accountDeleting.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { connectionsWith, sealedValuesFor } from "../support/sealedValues.mjs";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { PROVIDERS } from "../../packages/integrations/src/server/oauth.js";
import { GIVE_UP_DAYS, ROUND_MOST, createRevocations } from "../../packages/integrations/src/server/revocations.js";

// A key Google refused or didn't answer withdrawing is tried again, never only logged (D-315), on the disposable test
// database: kept sealed in plugin_revocations, tried by the hourly round when due, waiting longer after each failure,
// and given up a week after it was kept, said once in the log. A stand-in answers as Google's revocation endpoint does:
// it takes a key, says one is no good any more (400 invalid_token), or doesn't answer.

const VAULT = randomBytes(32).toString("base64");
const KEY = Buffer.from(VAULT, "base64");
const CATALOGUE = Object.freeze([
  { id: "gmail", name: "Gmail", oauth: { provider: "google", scopes: [] } },
  { id: "google-calendar", name: "Google Calendar", oauth: { provider: "google", scopes: [] } }
]);

/**
 * Google's revocation endpoint as the oauth client reaches it: every key it's sent, in order; a key in `unanswered`
 * gets no answer, one in `gone` is no good any more there.
 */
function standInGoogle() {
  const google = { sent: [], unanswered: new Set(), gone: new Set() };
  google.client = {
    async revoke(provider, token) {
      assert.equal(provider, PROVIDERS.google, "asked of Google");
      google.sent.push(token);
      if (google.unanswered.has(token)) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
      if (google.gone.has(token)) throw Object.assign(new Error("server responded with an error in the response body"), { status: 400, error: "invalid_token" });
    }
  };
  return google;
}

/** The plugin_revocations handle and the integrations' system context on the test database, with JSKIT's homes. */
async function setup(context) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const { capabilities, resources: runtime, stop } = await startTestFeatures({
    knex,
    features: [UsersIdentityProvider, UsersExtensionsProvider, WorkspaceRecordsFeature, BotRecordsFeature],
    requires: { workspaces: "workspaces", records: "mercbot.bots.records" },
    inputs: { "runtime.env": testFeatureEnv }
  });
  cleanup.after(stop);
  const resources = await runtime.own("mercbot.integrations", INTEGRATIONS_OWNS, { requires: { records: capabilities.records } });
  const systemContext = runtime.declareSystemScope("mercbot.integrations", "the revocation tests' own");
  cleanup.after(() => knex("plugin_revocations").del());
  const google = standInGoogle();
  const { seal: sealed, open: opened } = sealedValuesFor({ MERCBOT_VAULT_KEY: VAULT });
  // No account signs in as a kept key's address here (signedInAs), unless a test makes one (withAccounts).
  const revocations = createRevocations({
    kept: resources.pluginRevocations, providers: PROVIDERS, oauthClient: google.client, sealed, opened, systemContext, catalogue: CATALOGUE, signedInAs: async () => []
  });
  /** Kept keys, as a failed withdrawal keeps them: `due` minutes ago (negative: still to come), kept `keptDays` ago. */
  async function keep(tokens, { attempts = 1, due = 1, keptDays = 0 } = {}) {
    await knex("plugin_revocations").insert(tokens.map((token) => ({
      provider: "google",
      token: seal({ token }, KEY),
      attempts,
      next_try_at: knex.raw("now() - make_interval(mins => ?)", [due]),
      created_at: knex.raw("now() - make_interval(days => ?)", [keptDays])
    })));
  }
  /** The kept keys, opened, with their tries and their wait from now in whole hours, in id order. */
  async function kept() {
    const rows = await knex("plugin_revocations").select("*", knex.raw("round(extract(epoch from next_try_at - now()) / 3600)::integer as wait_hours")).orderBy("id");
    const keys = await Promise.all(rows.map((row) => opened(row.token, "plugin_revocations:token", String(row.id))));
    return rows.map((row, n) => ({ token: keys[n].token, attempts: row.attempts, waitHours: row.wait_hours }));
  }
  return { knex, cleanup, capabilities, resources, systemContext, google, revocations, keep, kept };
}

test("a key Google didn't answer withdrawing is kept sealed, to be tried again in an hour", async (context) => {
  const { knex, google, revocations } = await setup(context);
  google.unanswered.add("refresh-1");
  assert.equal(await revocations.revoke("google", "refresh-1"), false);
  const rows = await knex("plugin_revocations").select("id", "provider", "token", "attempts", knex.raw("extract(epoch from next_try_at - created_at)::integer as wait"));
  const { open } = sealedValuesFor({ MERCBOT_VAULT_KEY: VAULT });
  const keys = await Promise.all(rows.map((row) => open(row.token, "plugin_revocations:token", String(row.id))));
  assert.deepEqual(rows.map((row, n) => [row.provider, keys[n], row.attempts, row.wait]), [["google", { token: "refresh-1" }, 1, 3600]]);
  assert.equal(JSON.stringify(rows).includes("refresh-1"), false, "never kept in plain");
});

test("Google saying a key is no good any more counts as withdrawn: nothing is kept", async (context) => {
  const { google, revocations, kept } = await setup(context);
  google.gone.add("refresh-1");
  assert.equal(await revocations.revoke("google", "refresh-1"), true);
  assert.deepEqual(await kept(), []);
});

test("a due kept key Google now takes is withdrawn there and goes", async (context) => {
  const { google, revocations, keep, kept } = await setup(context);
  await keep(["refresh-1"]);
  assert.deepEqual(await revocations.retryDue(), { withdrawn: 1, kept: 0, givenUp: 0 });
  assert.deepEqual(google.sent, ["refresh-1"]);
  assert.deepEqual(await kept(), []);
});

test("a due kept key Google says is no good any more goes", async (context) => {
  const { google, revocations, keep, kept } = await setup(context);
  await keep(["refresh-1"]);
  google.gone.add("refresh-1");
  assert.deepEqual(await revocations.retryDue(), { withdrawn: 1, kept: 0, givenUp: 0 });
  assert.deepEqual(await kept(), []);
});

test("a due kept key Google still doesn't answer waits twice as long as before, and a day at most", async (context) => {
  const { google, revocations, keep, kept } = await setup(context);
  await keep(["refresh-1"], { attempts: 1 });
  await keep(["refresh-2"], { attempts: 6 });
  google.unanswered.add("refresh-1").add("refresh-2");
  assert.deepEqual(await revocations.retryDue(), { withdrawn: 0, kept: 2, givenUp: 0 });
  assert.deepEqual(await kept(), [{ token: "refresh-1", attempts: 2, waitHours: 2 }, { token: "refresh-2", attempts: 7, waitHours: 24 }]);
});

test("a kept key whose next try hasn't come isn't tried", async (context) => {
  const { google, revocations, keep, kept } = await setup(context);
  await keep(["refresh-1"], { due: -120 });
  assert.deepEqual(await revocations.retryDue(), { withdrawn: 0, kept: 0, givenUp: 0 });
  assert.deepEqual(google.sent, []);
  assert.deepEqual(await kept(), [{ token: "refresh-1", attempts: 1, waitHours: 2 }]);
});

test("a kept key Google still doesn't answer a week after it was kept is given up, said once in the log", async (context) => {
  const { google, revocations, keep, kept } = await setup(context);
  const warned = context.mock.method(console, "warn", () => {});
  await keep(["refresh-1"], { attempts: 9, keptDays: GIVE_UP_DAYS });
  google.unanswered.add("refresh-1");
  assert.deepEqual(await revocations.retryDue(), { withdrawn: 0, kept: 0, givenUp: 1 });
  assert.deepEqual(await kept(), []);
  const givenUp = warned.mock.calls.map((call) => String(call.arguments[0])).filter((line) => line.includes("given up"));
  assert.deepEqual(givenUp, ["Withdrawing a Google sign-in failed for 7 days, so it was given up; the person can take the access back in their account there."]);
});

test("a kept key the vault key can't open any more is given up, said once in the log, and Google isn't asked", async (context) => {
  const { knex, google, revocations, kept } = await setup(context);
  const warned = context.mock.method(console, "warn", () => {});
  await knex("plugin_revocations").insert({ provider: "google", token: seal({ token: "refresh-1" }, randomBytes(32)), attempts: 1, next_try_at: knex.raw("now()") });
  assert.deepEqual(await revocations.retryDue(), { withdrawn: 0, kept: 0, givenUp: 1 });
  assert.deepEqual(google.sent, []);
  assert.deepEqual(await kept(), []);
  assert.deepEqual(warned.mock.calls.map((call) => String(call.arguments[0])), ["A kept Google sign-in to withdraw can't be read or tried any more, so it was given up."]);
});

test("a kept key one server's round holds isn't tried by another server's round meanwhile", async (context) => {
  const { resources, systemContext, keep, kept } = await setup(context);
  await keep(["refresh-1", "refresh-2"]);
  // Google has both of the first round's keys, and answers them only once the second round has run.
  const sent = { first: [], second: [] };
  let bothAsked = () => {};
  const asked = new Promise((resolve) => {
    bothAsked = resolve;
  });
  let answer = () => {};
  const answered = new Promise((resolve) => {
    answer = resolve;
  });
  const round = (name, waitFor) => createRevocations({
    kept: resources.pluginRevocations,
    providers: PROVIDERS,
    oauthClient: {
      async revoke(_provider, token) {
        sent[name].push(token);
        if (sent[name].length === 2) bothAsked();
        await waitFor;
      }
    },
    sealed: sealedValuesFor({ MERCBOT_VAULT_KEY: VAULT }).seal,
    opened: sealedValuesFor({ MERCBOT_VAULT_KEY: VAULT }).open,
    systemContext,
    catalogue: CATALOGUE,
    signedInAs: async () => []
  }).retryDue();
  const first = round("first", answered);
  await asked;
  assert.deepEqual(await round("second", null), { withdrawn: 0, kept: 0, givenUp: 0 });
  answer();
  assert.deepEqual(await first, { withdrawn: 2, kept: 0, givenUp: 0 });
  assert.deepEqual(sent, { first: ["refresh-1", "refresh-2"], second: [] });
  assert.deepEqual(await kept(), []);
});

test("a round sends as many statements for 300 due keys as for 3, and reads only the due ones", async (context) => {
  const { knex, revocations, keep, kept } = await setup(context);
  await keep(["later-1", "later-2"], { due: -120 });
  await keep(["refresh-1", "refresh-2", "refresh-3"]);
  const few = await queriesDuring(knex, () => revocations.retryDue());
  await keep(Array.from({ length: 300 }, (_, index) => `refresh-many-${index}`));
  const many = await queriesDuring(knex, () => revocations.retryDue());
  assert.equal(many, few);
  assert.deepEqual((await kept()).map((row) => row.token), ["later-1", "later-2"], "the keys not due yet stay as they were");
});

test("a round tries at most 500 due keys, the longest due first; the next is left due for the next round", async (context) => {
  const { google, revocations, keep, kept } = await setup(context);
  await keep(Array.from({ length: ROUND_MOST }, (_, index) => `refresh-due-${index}`), { due: 2 });
  await keep(["refresh-next"], { due: 1 });
  assert.equal(ROUND_MOST, 500);
  assert.deepEqual(await revocations.retryDue(), { withdrawn: 500, kept: 0, givenUp: 0 });
  assert.deepEqual([google.sent.length, google.sent.includes("refresh-next")], [500, false]);
  assert.deepEqual(await kept(), [{ token: "refresh-next", attempts: 1, waitHours: 0 }], "still due");
});

test("deleting an account keeps the keys Google didn't answer: of the accounts its person added in any home, and of every account of the homes they owned", async (context) => {
  const { knex, cleanup, capabilities, resources, systemContext, google, kept } = await setup(context);
  const [pat, sam] = await newPeople({ knex, cleanup }, ["Pat", "Sam"]);
  const { homeId: patsHome } = await newHome({ knex, cleanup }, pat, { members: [sam], slug: "pats" });
  const { homeId: samsHome } = await newHome({ knex, cleanup }, sam, { members: [pat], slug: "sams" });
  const account = (userId, homeId, token) => ({
    user_id: userId, workspace_id: homeId, plugin_id: "gmail", name: "", status: "connected", tokens: seal({ access: `access-${token}`, refresh: token }, KEY)
  });
  await knex("plugin_accounts").insert([
    account(pat, patsHome, "pats-own"), account(sam, patsHome, "sams-in-pats-home"), account(pat, samsHome, "pats-in-sams-home"), account(sam, samsHome, "sams-own")
  ]);
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const connections = connectionsWith({
    resources, accounts, catalogue: CATALOGUE, systemContext, oauthClient: google.client, providers: PROVIDERS,
    env: { APP_PUBLIC_URL: "https://copy.test", MERCBOT_VAULT_KEY: VAULT }
  });
  const listener = createAccountDeletingWithdrawal({
    accounts, connections, workspaces: capabilities.workspaces, options: { context: systemContext("withdraw a deleted account's accounts") }
  });
  for (const token of ["pats-own", "sams-in-pats-home", "pats-in-sams-home", "sams-own"]) google.unanswered.add(token);
  context.mock.method(console, "warn", () => {});
  await listener.handle({ type: "account.deleting", userId: pat, email: "pat@example.com" });
  // Withdrawn several at once: sent and kept in no set order.
  assert.deepEqual(google.sent.toSorted(), ["pats-in-sams-home", "pats-own", "sams-in-pats-home"]);
  assert.deepEqual((await kept()).map((row) => [row.token, row.attempts, row.waitHours]).toSorted(), [["pats-in-sams-home", 1, 1], ["pats-own", 1, 1], ["sams-in-pats-home", 1, 1]]);
});

/**
 * Pat's and Sam's homes, each a member of the other's, with the accounts `rows` names (`{ user, home, pluginId, label,
 * token }`, user and home "pat" or "sam"), and the connections and the deletion listener as IntegrationsFeature wires
 * them, with Google stood in. `add(rows)` adds more; `ids` the accounts' ids by their token.
 */
async function withAccounts(context, rows) {
  const parts = await setup(context);
  const { knex, cleanup, capabilities, resources, systemContext, google } = parts;
  const [pat, sam] = await newPeople({ knex, cleanup }, ["Pat", "Sam"]);
  const { homeId: patsHome } = await newHome({ knex, cleanup }, pat, { members: [sam], slug: "pats" });
  const { homeId: samsHome } = await newHome({ knex, cleanup }, sam, { members: [pat], slug: "sams" });
  const people = { pat, sam };
  const homes = { pat: patsHome, sam: samsHome };
  const ids = {};
  async function add(more) {
    const made = await knex("plugin_accounts").insert(more.map(({ user, home, pluginId, label, token }) => ({
      user_id: people[user], workspace_id: homes[home], plugin_id: pluginId, name: "", label, status: "connected",
      tokens: seal({ access: `access-${token}`, refresh: token }, KEY)
    }))).returning("id");
    more.forEach((row, index) => {
      ids[row.token] = String(made[index].id);
    });
  }
  await add(rows);
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const connections = connectionsWith({
    resources, accounts, catalogue: CATALOGUE, systemContext, oauthClient: google.client, providers: PROVIDERS,
    env: { APP_PUBLIC_URL: "https://copy.test", MERCBOT_VAULT_KEY: VAULT },
    // No home's calendars or address books here to forget when an account goes (D-315).
    forgetSynced: async () => {}
  });
  const listener = createAccountDeletingWithdrawal({
    accounts, connections, workspaces: capabilities.workspaces, options: { context: systemContext("withdraw a deleted account's accounts") }
  });
  return { ...parts, pat, accounts, connections, listener, ids, add };
}

test("removing one of two accounts signed in as the same Google address asks Google nothing, and the other keeps its key", async (context) => {
  const { knex, google, accounts, connections, ids, kept } = await withAccounts(context, [
    { user: "pat", home: "pat", pluginId: "gmail", label: "pat@example.com", token: "pats-gmail" },
    { user: "pat", home: "sam", pluginId: "google-calendar", label: "Pat@Example.com", token: "pats-calendar" }
  ]);
  await connections.withdraw(await accounts.anyAccount(ids["pats-gmail"]), {});
  assert.deepEqual(google.sent, []);
  assert.deepEqual(await kept(), []);
  const other = await knex("plugin_accounts").where({ id: ids["pats-calendar"] }).first();
  assert.deepEqual(unseal(other.tokens, KEY), { access: "access-pats-calendar", refresh: "pats-calendar" });
});

test("removing the last account signed in as a Google address withdraws it at Google", async (context) => {
  const { google, accounts, connections, ids } = await withAccounts(context, [
    { user: "pat", home: "pat", pluginId: "gmail", label: "pat@example.com", token: "pats-gmail" },
    { user: "pat", home: "sam", pluginId: "google-calendar", label: "other@example.com", token: "pats-other-calendar" }
  ]);
  await connections.withdraw(await accounts.anyAccount(ids["pats-gmail"]), {});
  assert.deepEqual(google.sent, ["pats-gmail"]);
});

test("deleting an account with two accounts signed in as the same Google address withdraws it at Google once", async (context) => {
  const { google, listener, pat } = await withAccounts(context, [
    { user: "pat", home: "pat", pluginId: "gmail", label: "pat@example.com", token: "pats-gmail" },
    { user: "pat", home: "sam", pluginId: "google-calendar", label: "pat@example.com", token: "pats-calendar" }
  ]);
  await listener.handle({ type: "account.deleting", userId: pat, email: "pat@example.com" });
  assert.deepEqual(google.sent, ["pats-gmail"]);
});

test("deleting an account asks Google nothing for an address an account that stays still signs in as", async (context) => {
  const { google, listener, pat } = await withAccounts(context, [
    { user: "pat", home: "pat", pluginId: "gmail", label: "pat@example.com", token: "pats-gmail" },
    { user: "sam", home: "sam", pluginId: "google-calendar", label: "pat@example.com", token: "sams-calendar-as-pat" }
  ]);
  await listener.handle({ type: "account.deleting", userId: pat, email: "pat@example.com" });
  assert.deepEqual(google.sent, []);
});

test("a deletion sends as many statements for 30 accounts as for 3, the shared-address check one of them", async (context) => {
  const row = (index) => ({ user: "pat", home: index % 2 ? "sam" : "pat", pluginId: "gmail", label: `pat${index % 4}@example.com`, token: `pats-${index}` });
  const { knex, google, listener, pat, add } = await withAccounts(context, Array.from({ length: 3 }, (_, index) => row(index)));
  const few = await queriesDuring(knex, () => listener.handle({ type: "account.deleting", userId: pat, email: "pat@example.com" }));
  await add(Array.from({ length: 27 }, (_, index) => row(index + 3)));
  const many = await queriesDuring(knex, () => listener.handle({ type: "account.deleting", userId: pat, email: "pat@example.com" }));
  assert.equal(many, few);
  assert.equal(google.sent.length, 3 + 4, "once an address each time: three, then four");
});

test("a kept key whose Google address an account signs in as again is dropped untried", async (context) => {
  const { knex, google, connections, kept } = await withAccounts(context, [
    { user: "pat", home: "pat", pluginId: "gmail", label: "pat@example.com", token: "pats-new-gmail" }
  ]);
  await knex("plugin_revocations").insert({ provider: "google", token: seal({ token: "pats-old-gmail", address: "pat@example.com" }, KEY), attempts: 1, next_try_at: knex.raw("now()") });
  assert.deepEqual(await connections.retryRevocations(), { withdrawn: 0, kept: 0, givenUp: 0 });
  assert.deepEqual(google.sent, []);
  assert.deepEqual(await kept(), []);
});
