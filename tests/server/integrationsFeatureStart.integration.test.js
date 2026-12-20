import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { startTestFeatures } from "@jskit-ai/resource-runtime/test";
import { UsersExtensionsProvider } from "@jskit-ai/users-core/server/UsersExtensionsProvider";
import { UsersIdentityProvider } from "@jskit-ai/users-core/server/UsersIdentityProvider";
import { WorkspaceRecordsFeature } from "@jskit-ai/workspaces-core/test/WorkspaceRecordsFeature";
import { BotRecordsFeature } from "../../packages/bots/src/server/records/BotRecordsFeature.js";
import { IntegrationsFeature } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { separateHome } from "../support/homes.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// The integrations feature as a server starts it (D-31, D-87, D-93, D-111), on the disposable test database: the Test
// Preview's stand-in Google and Sedna are reached only outside staging and production, whatever its settings say, and
// only a change of a home's people withdraws the accounts of someone no longer in it. Nothing here reaches Google or
// Sedna: a sign-in is only begun, and every request to Sedna is kept and refused.

const STAND_IN = "http://127.0.0.1:9";
/** A copy's settings: its Google app, its Vault key, and the Test Preview's stand-ins for Google and Sedna. */
const settings = (appEnv) => testServerEnv({
  APP_ENV: appEnv,
  APP_PUBLIC_URL: "https://mercbot.example",
  GOOGLE_CLIENT_ID: "mercbot-google-client",
  GOOGLE_CLIENT_SECRET: "secret",
  MERCBOT_VAULT_KEY: randomBytes(32).toString("base64"),
  MERCBOT_TEST_GOOGLE_DRIVE_URL: STAND_IN,
  MERCBOT_TEST_SEDNA_URL: STAND_IN
});

/** People of the test's own, named in lower case; their ids, in order. */
async function newPeople(knex, names) {
  const stamp = `${Date.now()}-${process.pid}-${randomBytes(3).toString("hex")}`;
  const rows = await knex("users").insert(names.map((name) => ({
    auth_provider: "test", auth_provider_user_sid: `${name}-${stamp}`, email: `${name}-${stamp}@example.com`, username: `${name}${stamp.replaceAll("-", "")}`, display_name: name
  }))).returning("id");
  return rows.map((row) => String(row.id));
}

/**
 * The feature started on `env`, as a server starts it, beside the owners of the tables it reads; its own routes
 * registered nowhere, the Activity entries it records kept in `activity`, and the sign-ins it lends for Google Drive. Pat owns a home of the test's own, Lee is in
 * it, and `as` is Pat's call there as its owner.
 */
async function started(context, env) {
  const knex = await connectTestDatabase();
  const made = { stop: async () => {}, homeId: null };
  context.after(async () => {
    await made.stop();
    if (made.homeId) await knex("workspaces").where({ id: made.homeId }).del();
    await knex.destroy();
  });
  const activity = [];
  const { capabilities, stop } = await startTestFeatures({
    knex,
    features: [UsersIdentityProvider, UsersExtensionsProvider, WorkspaceRecordsFeature, BotRecordsFeature, IntegrationsFeature],
    requires: { integrations: "mercbot.integrations", events: "runtime.events" },
    inputs: {
      "runtime.env": env,
      "runtime.http": { router: { register() {} } },
      // No server listens here, so the hourly round of kept withdrawals (D-315) never starts.
      "runtime.fastify": { addHook() {} },
      "mercbot.apps": {
        activity: { record: async (entry) => { activity.push(entry); }, recordEach: async (entries) => { activity.push(...entries); } },
        // No home here links a calendar or address book through an account that goes (D-315).
        layers: { forgetAccount: async () => ({ calendars: 0, books: 0, records: 0 }) }
      },
      "mercbot.notices": { publish: async () => {}, subscribeAll: () => () => {} },
      // The account's sealed values, as a server's account feature hands them over: Mercbot's own keeper on `env`.
      "mercbot.account": { sealed: sealedValuesFor(env) },
      // The feature that keeps the bridge connections this copy lends its sign-ins to: connection 41 is Google Drive's.
      "mercbot.integrations.bridged-sign-ins": { pluginOf: async () => "google-drive", signedIn: async () => assert.fail("nothing is signed in") }
    }
  });
  made.stop = stop;
  const [pat, lee] = await newPeople(knex, ["pat", "lee"]);
  const homeId = await separateHome(knex, pat, [lee]);
  made.homeId = homeId;
  const as = requestContextOptions({ user: { id: pat }, workspace: { id: homeId }, permissions: ["workspace.settings.update"] });
  return { knex, ...capabilities, activity, homeId, pat, lee, as };
}

/** Where a sign-in to Google Drive that Pat begins is sent: the consent screen's address, without its query. */
async function googleConsent({ integrations, pat, as }) {
  const { connections } = integrations;
  const lent = await connections.startBridgedSignIn("google-drive", { connectionFor: async () => "41", lentTo: pat }, requestContextOptions({}));
  const begun = await connections.beginLentSignIn(new URL(lent.url).searchParams.get("lent"), as);
  const url = new URL(begun.url);
  return `${url.origin}${url.pathname}`;
}

test("in production Google is always Google, whatever stand-in the settings name", async (context) => {
  assert.equal(await googleConsent(await started(context, settings("production"))), "https://accounts.google.com/o/oauth2/v2/auth");
});

test("a test copy signs in to Google at the stand-in its settings name", async (context) => {
  assert.equal(await googleConsent(await started(context, settings("test"))), `${STAND_IN}/authorize`);
});

/** Where Sedna's credentials, entered for a Sedna account Pat adds, are taken to be checked: every request is refused. */
async function sednaAsked(context, { knex, integrations, homeId, pat, as }) {
  const asked = [];
  context.mock.method(globalThis, "fetch", async (url) => {
    asked.push(String(url));
    throw new TypeError("fetch failed");
  });
  const [account] = await knex("plugin_accounts").insert({ user_id: pat, workspace_id: homeId, plugin_id: "sedna", name: "" }).returning("id");
  await assert.rejects(integrations.connections.saveCredentials(String(account.id), { tenant: "acme", clientId: "client", clientSecret: "secret" }, as), {
    statusCode: 502,
    code: "integrations_sedna_unreachable",
    message: "Couldn't reach acme.sednanetwork.com. Check the Sedna address and this server's internet connection."
  });
  return asked;
}

test("in production Sedna is always the organisation's own Sedna, whatever stand-in the settings name", async (context) => {
  assert.deepEqual(await sednaAsked(context, await started(context, settings("production"))), ["https://acme.sednanetwork.com/platform/oauth/token"]);
});

test("a test copy takes Sedna's credentials to the stand-in its settings name", async (context) => {
  assert.deepEqual(await sednaAsked(context, await started(context, settings("test"))), [`${STAND_IN}/acme/platform/oauth/token`]);
});

test("only a change of a home's people withdraws the accounts of someone no longer in it", async (context) => {
  const { knex, events, activity, homeId, pat, lee } = await started(context, settings("test"));
  const account = (userId, label) => ({ user_id: userId, workspace_id: homeId, plugin_id: "gmail", name: "", label, status: "connected" });
  await knex("plugin_accounts").insert([account(pat, "pat@example.com"), account(lee, "lee@example.com")]);
  // Lee is no longer in the home; the change that says so hasn't come yet.
  await knex("workspace_memberships").where({ workspace_id: homeId, user_id: lee }).del();
  const labels = async () => (await knex("plugin_accounts").where({ workspace_id: homeId }).orderBy("label").select("label")).map((row) => row.label);

  for (const other of [
    { type: "entity.changed", source: "workspace", entity: "settings", entityId: homeId },
    { type: "entity.changed", source: "users", entity: "member", entityId: homeId },
    { type: "entity.created", source: "workspace", entity: "member", entityId: homeId }
  ]) {
    await events.publish(other);
    assert.deepEqual(await labels(), ["lee@example.com", "pat@example.com"], JSON.stringify(other));
  }
  assert.deepEqual(activity, []);

  await events.publish({ type: "entity.changed", source: "workspace", entity: "member", entityId: homeId });
  assert.deepEqual(await labels(), ["pat@example.com"]);
  assert.deepEqual(activity.map((entry) => entry.changes), [{ departedAccount: { app: "Gmail", account: "lee@example.com", person: "lee" } }]);
});
