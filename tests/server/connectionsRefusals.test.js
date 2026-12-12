import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createConnections } from "../../packages/integrations/src/server/connections.js";
import { newBinding } from "../../packages/integrations/src/server/signInBinding.js";

// Refusals of a sign-in's end that need no database (D-31, D-97): an address pasted that isn't this copy's return
// address is refused before anything is read, and a Google work account whose organisation's admin must approve Mercbot
// first is told so, with where the admin approves it. The sign-ins in progress are kept in memory, as oauth_states
// keeps them; the catalogue entry is plugins/google-drive/plugin.json itself.
const DRIVE = JSON.parse(readFileSync(new URL("../../plugins/google-drive/plugin.json", import.meta.url), "utf8"));
const ENV = Object.freeze({
  APP_PUBLIC_URL: "https://mercbot.example",
  GOOGLE_CLIENT_ID: "mercbot-google-client",
  GOOGLE_CLIENT_SECRET: "secret",
  MERCBOT_VAULT_KEY: randomBytes(32).toString("base64")
});

/**
 * The connections of a copy whose records are `rows` (the sign-ins in progress, by state), its accounts and every other
 * table holding nothing; each call to a record is kept in `reads`.
 */
function connectionsWith({ rows = new Map(), bridgedSignIns = null } = {}) {
  const reads = [];
  const unread = (table, given = {}) => new Proxy(given, {
    get: (target, name) => (...args) => {
      reads.push(`${table}.${String(name)}`);
      return target[name] ? target[name](...args) : Promise.reject(new Error(`${table}.${String(name)} read`));
    }
  });
  const oauthStates = unread("oauthStates", {
    get: async (state) => rows.get(state) ?? null,
    delete: async (state) => (rows.delete(state) ? 1 : null)
  });
  const resources = new Proxy({ oauthStates }, { get: (target, name) => target[name] ?? unread(String(name)) });
  // Listening for accounts removed or connected, as the connections' parts do when made, reads nothing.
  const listening = { whenRemoved: () => () => {}, whenConnected: () => () => {} };
  const accounts = new Proxy(listening, { get: (target, name) => target[name] ?? unread("accounts")[name] });
  const connections = createConnections({
    resources,
    accounts,
    catalogue: [DRIVE],
    env: ENV,
    isMember: async () => false,
    runsThisCopy: async () => false,
    recordActivity: async () => {},
    bridgedSignIns,
    credentialKinds: {},
    firstPeople: async () => ({ people: [], total: 0 }),
    peopleAmong: async () => [],
    emailOf: async () => "",
    memberWithEmail: async () => null,
    systemContext: () => ({})
  });
  return { connections, reads };
}

test("a pasted address that isn't this copy's return address is refused, naming it, before anything is read", async () => {
  const { connections, reads } = connectionsWith();
  for (const pasted of [
    "https://elsewhere.example/api/connections/callback?state=s-1&code=good",
    "https://mercbot.example/api/connections/other?state=s-1&code=good",
    "not an address",
    ""
  ]) {
    await assert.rejects(connections.finishPasted(pasted, {}), {
      statusCode: 400,
      code: "integrations_sign_in_address_wrong",
      message: "That isn't the address the sign-in ended on. Copy the whole address starting with https://mercbot.example/api/connections/callback.",
      params: { address: "https://mercbot.example/api/connections/callback" }
    }, pasted);
  }
  assert.deepEqual(reads, []);
});

/** A sign-in to Google Drive this copy lent for bridge connection 41, in progress in the browser whose `cookies` it gives. */
function lentGoogleSignIn() {
  const state = randomBytes(32).toString("base64url");
  const { cookie, binding } = newBinding(state);
  const row = { id: state, provider: "google", accountId: null, bridgeConnectionId: "41", lentTo: "7", binding, createdAt: new Date().toISOString() };
  return { state, row, cookies: { [cookie.name]: cookie.value } };
}

test("a Google work account whose organisation must approve Mercbot first is told so, with where the admin approves it", async () => {
  for (const query of [
    { error: "admin_policy_enforced" },
    { error: "access_denied", error_description: "This app is restricted to users within its organization (org_internal)." }
  ]) {
    const { state, row, cookies } = lentGoogleSignIn();
    const { connections } = connectionsWith({
      rows: new Map([[state, row]]),
      bridgedSignIns: { pluginOf: async () => "google-drive", signedIn: async () => assert.fail("nothing is signed in") }
    });
    const refused = await connections.callback({ state, ...query }, cookies, {}).then(() => assert.fail("the sign-in is refused"), (error) => error);
    assert.deepEqual([refused.statusCode, refused.code, refused.message, refused.params, refused.approval], [
      400,
      "integrations_sign_in_needs_admin",
      "Your organisation's admin needs to approve Mercbot before this Google account can connect. You did nothing wrong: send them the approval link below, then sign in again once they've approved it.",
      { provider: "Google" },
      "https://admin.google.com/ac/owl/list?tab=configuredApps (app client ID mercbot-google-client)"
    ], JSON.stringify(query));
  }
});

test("a Google sign-in the person cancelled is told as cancelled, not as needing an admin", async () => {
  const { state, row, cookies } = lentGoogleSignIn();
  const { connections } = connectionsWith({
    rows: new Map([[state, row]]),
    bridgedSignIns: { pluginOf: async () => "google-drive", signedIn: async () => assert.fail("nothing is signed in") }
  });
  await assert.rejects(connections.callback({ state, error: "access_denied" }, cookies, {}), {
    statusCode: 400,
    code: "integrations_sign_in_cancelled",
    message: "The Google sign-in was cancelled, so nothing was connected. You can try again from Connect apps.",
    approval: ""
  });
});
