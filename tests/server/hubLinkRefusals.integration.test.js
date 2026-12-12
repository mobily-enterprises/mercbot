import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { createConnections } from "../../packages/integrations/src/server/connections.js";
import { INTEGRATIONS_OWNS, runsThisCopyOf } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createOAuth } from "../../packages/integrations/src/server/oauth.js";

// A copy's one link to a hub (D-31, hubLink.js) and what a copy without it refuses, against the disposable test database
// and a stand-in hub: a copy already linked never starts another link over its live one, and a copy that can't sign in
// to an app for want of a link keeps nothing of a hub on the account.
const VAULT = randomBytes(32).toString("base64");
// A copy with no app of its own for Testmail, whose hub is hub.example.
const LINKED_ENV = Object.freeze({ APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_HUB_URL: "https://hub.example", MERCBOT_VAULT_KEY: VAULT });
const CATALOGUE = Object.freeze([{ id: "testmail", name: "Testmail", oauth: { provider: "test", scopes: ["mail"] } }]);
// Testmail's sign-in server, never reached: this copy has no app of its own registered there (no TESTMAIL_CLIENT_ID).
const PROVIDERS = Object.freeze({
  test: {
    name: "Testmail",
    env: "TESTMAIL",
    server: { issuer: "https://sign-in.test", authorization_endpoint: "https://sign-in.test/authorize", token_endpoint: "https://sign-in.test/token" },
    scopes: ["profile"],
    params: {}
  }
});

/**
 * A stand-in hub: a link request answered with its code, approved once `state.approved` says so; every call kept in
 * `state.calls`.
 */
function standInHub() {
  const state = { approved: false, calls: [] };
  const hubFor = (url, installToken = null) => ({
    createLinkRequest: async (name) => {
      state.calls.push(["createLinkRequest", url, name]);
      return { id: "request-1", code: "KQ7M-3PXD", pollSecret: "poll-secret", approveUrl: "https://hub.example/account/link?link=KQ7M-3PXD" };
    },
    claim: async () => {
      state.calls.push(["claim", url]);
      return state.approved ? { token: "install-token" } : { pending: true };
    },
    start: async () => {
      state.calls.push(["start", url, installToken]);
      return { url: "https://hub.example/account/connect?lent=x" };
    }
  });
  return { state, hubFor };
}

/** A person of the test's own who runs this copy, a home of theirs with a Testmail account, and this copy's connections. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const [userId] = await newPeople({ knex, cleanup }, ["Pat"]);
  const { homeId } = await newHome({ knex, cleanup }, userId, { name: "Hub link", slug: "hub" });
  const [account] = await knex("plugin_accounts").insert({ user_id: userId, workspace_id: homeId, plugin_id: "testmail", name: "default" }).returning("id");
  // Before the home and its person go (newest first): the link.
  cleanup.after(() => knex("bridge_link").del());
  const { features } = await ownedHandles(knex, cleanup, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const { resources, systemContext } = features["mercbot.integrations"];
  const hub = standInHub();
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  const connections = createConnections({
    resources,
    accounts,
    systemContext,
    catalogue: CATALOGUE,
    env: LINKED_ENV,
    providers: PROVIDERS,
    oauthClient: createOAuth({ env: LINKED_ENV, insecure: true }),
    hubFor: hub.hubFor,
    isMember: async () => true,
    runsThisCopy: runsThisCopyOf({ runsThisCopy: async (id) => id === userId }),
    recordActivity: async () => {},
    bridgedSignIns: null
  });
  const as = requestContextOptions({ user: { id: userId }, workspace: { id: homeId } });
  return { knex, hub, connections, as, accountId: String(account.id) };
}

test("a copy already linked refuses to start another link, and its live link stays", async (context) => {
  const { knex, hub, connections, as } = await setup(context);
  await connections.startLink("Pat's laptop", as);
  hub.state.approved = true;
  assert.equal((await connections.checkLink(as)).linked, true);
  hub.state.calls.length = 0;

  await assert.rejects(connections.startLink("Another name", as), {
    statusCode: 409,
    code: "integrations_link_already_linked",
    message: "This copy is already linked."
  });
  assert.deepEqual(hub.state.calls, [], "the hub was asked for nothing");
  const rows = await knex("bridge_link").select("name", "hub_url", "pending");
  assert.deepEqual(rows.map((row) => [row.name, row.hub_url, row.pending]), [["Pat's laptop", "https://hub.example", null]]);
  assert.equal((await knex("bridge_link").whereNotNull("token").count("* as n").first()).n, "1", "its install token is kept");
  assert.equal((await connections.linkStatus(as)).linked, true);
});

test("a sign-in a copy can't start for want of a link keeps no hub reference on the account", async (context) => {
  const { knex, hub, connections, as, accountId } = await setup(context);
  await assert.rejects(connections.connect(accountId, as), {
    statusCode: 409,
    code: "integrations_sign_in_needs_link",
    message: "This copy of Mercbot can't sign in to Testmail yet. Link it to a Mercbot account in Settings → Mercbot account, or register your own Testmail app."
  });
  const row = await knex("plugin_accounts").where({ id: accountId }).first();
  assert.deepEqual([row.bridge_ref, row.status, row.sign_in_state], [null, "needs-auth", null]);
  assert.deepEqual(hub.state.calls, [], "no hub was reached");
});
