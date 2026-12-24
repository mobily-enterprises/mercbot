import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import test from "node:test";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { newHome, newPeople, separateHome } from "../support/homes.mjs";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { auditEventResource } from "../../packages/apps/src/server/tableResources.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { connectionsWith, sealedValuesFor } from "../support/sealedValues.mjs";
import { INTEGRATIONS_OWNS, runsThisCopyOf } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { createOAuth } from "../../packages/integrations/src/server/oauth.js";

// Connected accounts and the bridge (D-31), against the disposable test database, with a stand-in provider in place
// of Google and a stand-in hub: a copy without its own apps links to a hub, borrows its sign-in and gets hourly keys,
// while the long-lived permission stays on the hub, which lends its sign-ins through `bridgedSignIns`.
const VAULT = randomBytes(32).toString("base64");

// The stand-in provider: a token endpoint that hands out codes' and refreshes' tokens, and "who am I", whoever `who`
// says signed in (pat@example.com unless a test changes it; null when the provider says no one); and a revocation
// endpoint, which keeps each form it's sent in `revocations.sent` and fails while `revocations.fail` says so.
async function standInProvider(context, who, revocations = { sent: [], fail: false }) {
  let refreshes = 0;
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      const form = new URLSearchParams(body);
      const send = (status, value) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (request.url === "/me") return who.email ? send(200, { email: who.email }) : send(401, { error: "invalid_token" });
      if (form.get("client_secret") !== "secret") return send(401, { error: "invalid_client" });
      if (request.url === "/revoke") {
        revocations.sent.push(Object.fromEntries(form));
        return revocations.fail ? send(503, { error: "temporarily_unavailable" }) : response.writeHead(200).end();
      }
      if (form.get("grant_type") === "authorization_code" && form.get("code") === "partial" && form.get("code_verifier")) {
        return send(200, { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, token_type: "Bearer", scope: "profile" });
      }
      if (form.get("grant_type") === "authorization_code" && form.get("code") === "full" && form.get("code_verifier")) {
        return send(200, { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, token_type: "Bearer", scope: "https://scopes.example/profile https://scopes.example/mail" });
      }
      if (form.get("grant_type") === "authorization_code" && form.get("code") === "good" && form.get("code_verifier")) {
        return send(200, { access_token: "access-1", refresh_token: "refresh-1", expires_in: 3600, token_type: "Bearer" });
      }
      if (form.get("grant_type") === "refresh_token" && form.get("refresh_token") === "refresh-1") {
        refreshes += 1;
        return send(200, { access_token: `access-${refreshes + 1}`, expires_in: 3600, token_type: "Bearer" });
      }
      return send(400, { error: "invalid_grant" });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    test: {
      name: "Testmail",
      env: "TESTMAIL",
      server: { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, revocation_endpoint: `${base}/revoke` },
      scopes: ["profile"],
      params: {},
      hint: "login_hint",
      whoami: { url: `${base}/me`, label: (body) => body.email }
    }
  };
}

const catalogue = [{ id: "testmail", name: "Testmail", oauth: { provider: "test", scopes: ["mail"] } }];
// Calls no one is signed in to: the provider sending the browser back, a linked copy calling the hub.
const NO_ONE = requestContextOptions({});
// A sign-in's state, and the cookies of the browser it started in, which its callback brings back (D-97).
const stateOf = (started) => new URL(started.url).searchParams.get("state");
const browserOf = (started) => ({ [started.cookie.name]: started.cookie.value });
// A sign-in lent for a bridge connection (D-31), as its address names it.
const lentOf = (started) => new URL(started.url).searchParams.get("lent");

// A stand-in for the hub a copy links to (D-31): its link approved by setting `approved`, and the sign-ins it lends kept
// in memory as the feature lending them would keep them (`lent`, mercbot.integrations.bridged-sign-ins). `forCopy` is
// what a linked copy reaches it through, the hub's own connections (`hub`) doing the signing in for `owner`, the account
// on the hub the copy is linked to.
function standInHub(owner) {
  const request = { id: "request-1", code: "KQ7M-3PXD", pollSecret: "poll-secret" };
  const state = { name: null, approved: false, unlinked: false, rows: new Map() };
  const byRef = (ref) => [...state.rows.values()].find((row) => row.remoteRef === ref) || null;
  const lent = {
    pluginOf: async (id) => state.rows.get(id)?.pluginId ?? null,
    signedIn: async (id, { tokens, label }) => {
      Object.assign(state.rows.get(id), { tokens, label });
    }
  };
  const forCopy = (hub, installToken) => {
    const linked = () => assert.equal(installToken, "install-token", "the copy proves itself with its install token");
    return {
      createLinkRequest: async (name) => {
        state.name = name;
        return { ...request, approveUrl: `https://hub.example/account/link?link=${request.code}` };
      },
      claim: async (id, pollSecret) => {
        assert.deepEqual([id, pollSecret], [request.id, request.pollSecret]);
        return state.approved ? { token: "install-token" } : { pending: true };
      },
      start: async ({ pluginId, remoteRef }) => {
        linked();
        const connectionFor = async (plugin) => {
          const id = String(state.rows.size + 1);
          state.rows.set(id, { remoteRef, pluginId: plugin, tokens: null, label: null });
          return id;
        };
        return hub.startBridgedSignIn(pluginId, { connectionFor, lentTo: owner }, NO_ONE);
      },
      status: async (ref) => {
        linked();
        return { connected: Boolean(byRef(ref)?.tokens), label: byRef(ref)?.label ?? null };
      },
      token: async (ref) => {
        linked();
        const [id, row] = [...state.rows].find(([, one]) => one.remoteRef === ref);
        return hub.bridgedToken(id, row.pluginId, row.tokens, async (tokens) => {
          row.tokens = tokens;
        }, NO_ONE);
      },
      disconnect: async (ref) => {
        linked();
        for (const [id, row] of state.rows) if (row.remoteRef === ref) state.rows.delete(id);
        return { disconnected: true };
      },
      unlink: async () => {
        linked();
        state.unlinked = true;
        return { unlinked: true };
      }
    };
  };
  return { state, lent, forCopy };
}

async function setup(context) {
  const knex = await connectTestDatabase();
  const userId = (await knex("users").orderBy("id").first())?.id;
  assert.ok(userId, "the test database needs a user row");
  const runners = new Set([String(userId)]);
  const who = { email: "pat@example.com" };
  const revocations = { sent: [], fail: false };
  const providers = await standInProvider(context, who, revocations);
  const homeId = await separateHome(knex, userId);
  const [account] = await knex("plugin_accounts").insert({ user_id: userId, workspace_id: homeId, plugin_id: "testmail", name: "default" }).returning("*");
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex("bridge_link").del();
    await knex.destroy();
  });
  // The apps feature's Activity trail, which records an unlink (D-31), as mercbot.apps' activity.record writes it.
  const { memberships, features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS, "mercbot.apps": [auditEventResource] });
  const { resources, systemContext } = features["mercbot.integrations"];
  const { auditEvents } = features["mercbot.apps"].resources;
  // As IntegrationsFeature passes them: a home's members from workspaces.memberships, who runs this copy from
  // mercbot.copy-runners (here the test's person, and whoever a test adds), and the apps' Activity trail.
  const homeDependencies = {
    isMember: async (homeId, memberId, options) => Boolean(await memberships.findActiveByWorkspaceIdAndUserId(homeId, memberId, passedOn(options))),
    runsThisCopy: runsThisCopyOf({ runsThisCopy: async (id) => runners.has(id) }),
    recordActivity: (entry, options) => auditEvents.create(entry, { ...passedOn(options), returning: "none" })
  };
  const accounts = createAccounts({ pluginAccounts: resources.pluginAccounts, systemContext });
  // No home's calendars or address books here to forget when an account goes (D-315).
  const forgetSynced = async () => {};
  const connections = (fields) => connectionsWith({ resources, accounts, systemContext, forgetSynced, ...homeDependencies, ...fields });
  const service = (env, hubFor = null, bridgedSignIns = null) =>
    connections({ catalogue, env, providers, oauthClient: createOAuth({ env, insecure: true }), bridgedSignIns, ...(hubFor ? { hubFor } : {}) });
  // The person signed in, in a home of the test's own where the account is, as the Connect apps routes' options
  // describe them (every account is a home's, D-111).
  const as = requestContextOptions({ user: { id: String(userId) }, workspace: { id: homeId } });
  return { knex, userId, homeId, account, service, connections, accounts, as, who, revocations, runners, providers };
}

const HUB_ENV = Object.freeze({ APP_PUBLIC_URL: "https://hub.example", TESTMAIL_CLIENT_ID: "client", TESTMAIL_CLIENT_SECRET: "secret", MERCBOT_VAULT_KEY: VAULT });
// A copy linked to the hub, and copies signing in with an app of their own: their test app's, or the one a sign-in that
// can't come back to 127.0.0.1 is pasted into.
const LINKED_ENV = Object.freeze({ APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_HUB_URL: "https://hub.example", MERCBOT_VAULT_KEY: VAULT });
const OWN_APP_ENV = Object.freeze({ APP_PUBLIC_URL: "http://localhost:4000", TESTMAIL_TEST_CLIENT_ID: "client", TESTMAIL_TEST_CLIENT_SECRET: "secret", MERCBOT_VAULT_KEY: VAULT });
const PASTED_ENV = Object.freeze({ APP_PUBLIC_URL: "http://127.0.0.1:4000", TESTMAIL_CLIENT_ID: "client", TESTMAIL_CLIENT_SECRET: "secret", MERCBOT_VAULT_KEY: VAULT });

// The refusals a person reads when a sign-in can't be finished, as connections.js gives them.
const LINK_EXPIRED = { statusCode: 400, code: "integrations_sign_in_link_expired", message: "This sign-in link has expired. Start again from Connect accounts." };
const OTHER_BROWSER = {
  statusCode: 400,
  code: "integrations_sign_in_other_browser",
  message: "This sign-in was started in another browser, so nothing was connected. To connect an account, start from Connect accounts in this browser."
};
const OTHER_ACCOUNT = {
  statusCode: 403,
  code: "integrations_sign_in_other_account",
  message: "This sign-in is for another Mercbot account, the one the copy of Mercbot that started it is linked to. Sign in here with that account, then start again from that copy."
};
const VAULT_KEY = Buffer.from(VAULT, "base64");
/** A value as this copy's sealed values open it on its row (sealedValues.js). */
const openedAt = (sealed, place, row) => sealedValuesFor({ MERCBOT_VAULT_KEY: VAULT }).open(sealed, place, String(row));
// What a sign-in keeps sealed, from the stand-in provider's "good" code, exchanged on a clock the test stands still at.
const signedInTokens = (now) => ({ access: "access-1", refresh: "refresh-1", expiresAt: now + 3_600_000, scope: null });

/**
 * A copy without its own apps and the hub it links to (D-31), as the test's person: `linked()` links them, `lent()` starts
 * a sign-in on the copy and begins it on the hub, and `signedIn()` also brings the provider's answer back to the hub.
 */
async function hubAndCopy(context) {
  const fixture = await setup(context);
  const { userId, account, service, as } = fixture;
  const standIn = standInHub(userId);
  const hub = service(HUB_ENV, null, standIn.lent);
  const local = service(LINKED_ENV, (_url, installToken) => standIn.forCopy(hub, installToken));
  const linked = async () => {
    await local.startLink("Pat's laptop", as);
    standIn.state.approved = true;
    await local.checkLink(as);
  };
  const lent = async () => {
    await linked();
    const state = lentOf(await local.connect(account.id, as));
    return { state, begun: await hub.beginLentSignIn(state, as) };
  };
  const signedIn = async () => {
    const started = await lent();
    await hub.callback({ code: "good", state: started.state }, browserOf(started.begun), NO_ONE);
    return { ...started, bridged: [...standIn.state.rows.values()][0] };
  };
  return { ...fixture, standIn, hub, local, linked, lent, signedIn };
}

test("an unlinked copy without its own apps says to link it, or to register its own app", async (context) => {
  const { account, local, as } = await hubAndCopy(context);
  await assert.rejects(local.connect(account.id, as), {
    statusCode: 409,
    code: "integrations_sign_in_needs_link",
    message: "This copy of Mercbot can't sign in to Testmail yet. Link it to a Mercbot account in Settings → Mercbot account, or register your own Testmail app."
  });
});

// keys.js: without MERCBOT_HUB_URL there is no hub to link to.
test("a copy without MERCBOT_HUB_URL refuses to link, saying so", async (context) => {
  const { service, as } = await setup(context);
  await assert.rejects(service({ APP_PUBLIC_URL: "http://localhost:4000", MERCBOT_VAULT_KEY: VAULT }).startLink("Pat's laptop", as), {
    statusCode: 409,
    code: "integrations_link_hub_unset",
    message: "No Mercbot to link to is set up for this copy (MERCBOT_HUB_URL)."
  });
});

test("a copy links to the hub once the person approves its code there", async (context) => {
  const { local, standIn, as } = await hubAndCopy(context);
  const { approveUrl, code } = await local.startLink("Pat's laptop", as);
  assert.equal(approveUrl, `https://hub.example/account/link?link=${code}`);
  assert.equal(standIn.state.name, "Pat's laptop");
  assert.equal((await local.checkLink(as)).linked, false);
  standIn.state.approved = true;
  assert.equal((await local.checkLink(as)).linked, true);
});

test("a linked copy keeps its install token sealed", async (context) => {
  const { knex, linked } = await hubAndCopy(context);
  await linked();
  const { id, token } = await knex("bridge_link").first();
  assert.equal(JSON.stringify(token).includes("install-token"), false, "nothing of it is stored in plain");
  assert.equal(await openedAt(token, "bridge_link:token", id), "install-token");
});

// Connecting goes through the hub's app: the person begins it on the hub, signed in there (D-97).
test("connecting on a linked copy sends the person to the hub's page, and the copy's browser keeps nothing", async (context) => {
  const { account, local, linked, as } = await hubAndCopy(context);
  await linked();
  const started = await local.connect(account.id, as);
  assert.deepEqual(Object.keys(started), ["url"], "the copy's browser keeps nothing: the sign-in is the hub's");
  const page = new URL(started.url);
  assert.equal(`${page.origin}${page.pathname}`, "https://hub.example/account/connect");
});

test("a lent sign-in is begun only by the account the copy is linked to", async (context) => {
  const { account, hub, local, linked, as } = await hubAndCopy(context);
  await linked();
  const state = lentOf(await local.connect(account.id, as));
  await assert.rejects(hub.beginLentSignIn(state, requestContextOptions({ user: { id: "999999999" } })), OTHER_ACCOUNT, "another person");
  await assert.rejects(hub.beginLentSignIn(state, NO_ONE), OTHER_ACCOUNT, "no one signed in");
});

test("beginning a lent sign-in the hub never gave out is refused as expired", async (context) => {
  const { hub, as } = await hubAndCopy(context);
  await assert.rejects(hub.beginLentSignIn("not-a-state", as), LINK_EXPIRED);
});

test("beginning a lent sign-in asks the provider for the hub's app, its return address and the app's access", async (context) => {
  const { lent } = await hubAndCopy(context);
  const { state, begun } = await lent();
  assert.equal(begun.app, "Testmail");
  const consent = new URL(begun.url);
  assert.equal(consent.searchParams.get("state"), state);
  assert.equal(consent.searchParams.get("client_id"), "client");
  assert.equal(consent.searchParams.get("redirect_uri"), "https://hub.example/api/connections/callback");
  assert.equal(consent.searchParams.get("code_challenge_method"), "S256");
  assert.equal(consent.searchParams.get("scope"), "profile mail");
});

// Its consent link alone, signed in to in another browser (someone it was sent to), connects nothing, begun or not.
test("a lent sign-in's callback in a browser that didn't begin it saves nothing", async (context) => {
  const { account, hub, local, linked, standIn, as } = await hubAndCopy(context);
  await linked();
  const state = lentOf(await local.connect(account.id, as));
  await assert.rejects(hub.callback({ code: "good", state }, {}, NO_ONE), OTHER_BROWSER, "before it was begun");
  await hub.beginLentSignIn(state, as);
  await assert.rejects(hub.callback({ code: "good", state }, {}, NO_ONE), OTHER_BROWSER, "begun in another browser");
  assert.deepEqual([...standIn.state.rows.values()].map((row) => row.tokens), [null], "nothing is saved");
});

test("the hub hands a lent sign-in to the bridge connection it lent it for, its tokens sealed", async (context) => {
  const { hub, lent, standIn } = await hubAndCopy(context);
  const { state, begun } = await lent();
  const now = Date.now();
  context.mock.timers.enable({ apis: ["Date"], now });
  const result = await hub.callback({ code: "good", state }, browserOf(begun), NO_ONE);
  assert.equal(result.label, "pat@example.com");
  const [bridged, ...more] = standIn.state.rows.values();
  assert.equal(more.length, 0);
  assert.deepEqual([bridged.pluginId, bridged.label], ["testmail", "pat@example.com"]);
  assert.equal(JSON.stringify(bridged.tokens).includes("refresh-1"), false, "nothing of them is kept in plain");
  assert.deepEqual(await openedAt(bridged.tokens, "bridged_sign_ins:tokens", "1"), signedInTokens(now));
});

// What waits for a connection (the bots' connect follow-ups) hears of it once, in its home, while it's saved (not yet
// seen connected outside its transaction), and what it answers runs once that has committed.
test("what waits for a connection hears of a hub sign-in once, while it's saved, and its answer runs once committed", async (context) => {
  const { knex, userId, homeId, account, local, signedIn, as } = await hubAndCopy(context);
  await signedIn();
  const told = [];
  const statusNow = async () => (await knex("plugin_accounts").where({ id: account.id }).first()).status;
  context.after(local.whenConnected(async (connection) => {
    told.push({ ...connection, seenOutside: await statusNow() });
    return async () => told.push({ committed: await statusNow() });
  }));
  await local.syncPending(as);
  await local.syncPending(as);
  assert.deepEqual(told, [{ pluginId: "testmail", userId: String(userId), homeId, seenOutside: "needs-auth" }, { committed: "connected" }]);
});

test("the screen waiting for one account's hub sign-in finishes that account only", async (context) => {
  const { knex, account, local, signedIn, as } = await hubAndCopy(context);
  await signedIn();
  const statusNow = async () => (await knex("plugin_accounts").where({ id: account.id }).first()).status;
  await local.syncPending(as, { accountId: String(Number(account.id) + 1) });
  assert.equal(await statusNow(), "needs-auth", "another account's check leaves it");
  await local.syncPending(as, { accountId: "not-an-id" });
  assert.equal(await statusNow(), "needs-auth", "a check of no account leaves it");
  await local.syncPending(as, { accountId: String(account.id) });
  assert.equal(await statusNow(), "connected", "its own check finishes it");
});

test("a copy sees its hub sign-in connected and gets hourly keys, while the long-lived permission stays on the hub", async (context) => {
  const { knex, account, local, signedIn, as } = await hubAndCopy(context);
  await signedIn();
  await local.syncPending(as);
  const row = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.deepEqual([row.status, row.label, row.tokens], ["connected", "pat@example.com", null]);
  assert.equal((await local.accessToken(account.id, as)).accessToken, "access-1");
});

test("a hub sign-in's expired key is renewed on the hub, which keeps the renewed tokens sealed", async (context) => {
  const { account, local, signedIn, as } = await hubAndCopy(context);
  const { bridged } = await signedIn();
  await local.syncPending(as);
  bridged.tokens = seal({ ...await openedAt(bridged.tokens, "bridged_sign_ins:tokens", "1"), expiresAt: Date.now() - 1000 }, VAULT_KEY);
  const now = Date.now();
  context.mock.timers.enable({ apis: ["Date"], now });
  assert.equal((await local.accessToken(account.id, as)).accessToken, "access-2");
  assert.deepEqual(await openedAt(bridged.tokens, "bridged_sign_ins:tokens", "1"), { access: "access-2", refresh: "refresh-1", expiresAt: now + 3_600_000, scope: null });
});

test("a hub's sign-in link finishes only once", async (context) => {
  const { hub, signedIn } = await hubAndCopy(context);
  const { state, begun } = await signedIn();
  await assert.rejects(hub.callback({ code: "good", state }, browserOf(begun), NO_ONE), LINK_EXPIRED);
});

// D-110: removing the account withdraws the hub's permission first.
test("removing an account signed in through the hub withdraws the hub's sign-in", async (context) => {
  const { account, local, accounts, standIn, signedIn, as } = await hubAndCopy(context);
  await signedIn();
  await local.syncPending(as);
  await local.withdraw(await accounts.reachableAccount(account.id, as, { tokens: true }), as);
  assert.equal(standIn.state.rows.size, 0);
});

// Unlinking tells the hub, so the copy's token stops working there.
test("unlinking a copy tells the hub, and leaves the copy unlinked", async (context) => {
  const { local, standIn, linked, as } = await hubAndCopy(context);
  await linked();
  await local.unlink(as);
  assert.equal(standIn.state.unlinked, true);
  assert.equal((await local.linkStatus(as)).linked, false);
});

// The provider's callback for a sign-in lent to a bridge connection (oauth_states.bridge_connection_id) is finished only
// through the feature that keeps those connections, and only while it still has the connection.
test("a sign-in lent for a bridge connection is finished only through the feature that keeps it", async (context) => {
  const { userId, service, as } = await setup(context);
  const connectionFor = async (pluginId) => {
    assert.equal(pluginId, "testmail");
    return "41";
  };
  const lentOnce = async (lender) => lentOf(await lender.startBridgedSignIn("testmail", { connectionFor, lentTo: userId }, NO_ONE));
  // Lending needs the account the copy is linked to.
  const kept = [];
  const lending = { pluginOf: async () => "testmail", signedIn: async (...args) => kept.push(args) };
  await assert.rejects(service(HUB_ENV, null, lending).startBridgedSignIn("testmail", { connectionFor, lentTo: null }, NO_ONE), {
    name: "TypeError",
    message: "A lent sign-in needs the account the copy is linked to (lentTo)."
  });
  // No feature keeps bridge connections on this server.
  const alone = service(HUB_ENV);
  await assert.rejects(alone.beginLentSignIn(await lentOnce(alone), as), { code: "integrations_sign_in_unavailable" });
  // The feature no longer has the connection, when it's begun or by the time the provider sends the person back.
  const gone = service(HUB_ENV, null, { ...lending, pluginOf: async () => null });
  await assert.rejects(gone.beginLentSignIn(await lentOnce(gone), as), { code: "integrations_sign_in_unavailable" });
  let held = true;
  const vanishing = service(HUB_ENV, null, { ...lending, pluginOf: async () => (held ? "testmail" : null) });
  const state = await lentOnce(vanishing);
  const begun = await vanishing.beginLentSignIn(state, as);
  held = false;
  await assert.rejects(vanishing.callback({ code: "good", state }, browserOf(begun), NO_ONE), { code: "integrations_sign_in_unavailable" });
  assert.deepEqual(kept, []);
  // A key from a lent sign-in that ran out with nothing to renew it with is refused, and nothing is saved.
  const key = Buffer.from(VAULT, "base64");
  await assert.rejects(
    alone.bridgedToken("1", "testmail", seal({ access: "old", expiresAt: Date.now() - 1000 }, key), async () => assert.fail("nothing to save"), NO_ONE),
    { code: "integrations_sign_in_ran_out" }
  );
});

test("a lent sign-in a work account's admin must approve links to the approval for the lent app's access", async (context) => {
  const { userId, connections, as } = await setup(context);
  const microsoft = {
    name: "Microsoft",
    env: "TESTMAIL",
    server: { issuer: "https://login.example", authorization_endpoint: "https://login.example/authorize", token_endpoint: "https://login.example/token" },
    scopes: ["profile"],
    params: {}
  };
  const lender = connections({
    catalogue: [{ id: "workmail", name: "Workmail", oauth: { provider: "microsoft", scopes: ["Mail.Read", "Mail.Send"] } }],
    env: HUB_ENV,
    providers: { microsoft },
    oauthClient: createOAuth({ env: HUB_ENV, insecure: true }),
    bridgedSignIns: { pluginOf: async () => "workmail", signedIn: async () => assert.fail("nothing is signed in") }
  });
  const started = await lender.startBridgedSignIn("workmail", { connectionFor: async () => "41", lentTo: userId }, NO_ONE);
  const state = lentOf(started);
  const begun = await lender.beginLentSignIn(state, as);
  const refused = await lender.callback({ state, error: "access_denied", error_description: "AADSTS65001: The user or administrator has not consented" }, browserOf(begun), NO_ONE)
    .then(() => assert.fail("the sign-in is refused"), (error) => error);
  assert.equal(refused.code, "integrations_sign_in_needs_admin");
  const approval = new URL(refused.approval);
  assert.equal(approval.pathname, "/organizations/v2.0/adminconsent");
  assert.equal(approval.searchParams.get("scope"), "Mail.Read Mail.Send");
});

test("a copy with its own app signs in directly", async (context) => {
  const { knex, account, service, as } = await setup(context);
  const local = service(OWN_APP_ENV);
  const started = await local.connect(account.id, as);
  const consent = new URL(started.url);
  assert.equal(consent.searchParams.get("redirect_uri"), "http://localhost:4000/api/connections/callback");
  // Started and not finished, then cancelled: Reconnect, then Retry.
  assert.equal((await knex("plugin_accounts").where({ id: account.id }).first()).sign_in_state, "started");
  await assert.rejects(local.callback({ error: "access_denied", state: stateOf(started) }, browserOf(started), NO_ONE), {
    statusCode: 400,
    code: "integrations_sign_in_cancelled",
    message: "The Testmail sign-in was cancelled, so nothing was connected. You can try again from Connect accounts."
  });
  assert.equal((await knex("plugin_accounts").where({ id: account.id }).first()).sign_in_state, "failed");

  const again = await local.connect(account.id, as);
  const now = Date.now();
  context.mock.timers.enable({ apis: ["Date"], now });
  await local.callback({ code: "good", state: stateOf(again) }, browserOf(again), NO_ONE);
  const row = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.equal(row.status, "connected");
  assert.equal(row.sign_in_state, null);
  assert.equal(JSON.stringify(row.tokens).includes("access-1"), false, "nothing of them is stored in plain");
  assert.deepEqual(await openedAt(row.tokens, "plugin_accounts:tokens", account.id), signedInTokens(now), "tokens are sealed");
  assert.equal((await local.accessToken(account.id, as)).accessToken, "access-1");
});

// A copy started without its vault key has nothing to seal a sign-in with (keys.js: apps can't be connected): connecting
// says who sets which setting, and the account's line stays as it was rather than showing a sign-in that never began.
test("connecting an app on a copy without its vault key says who sets it, and leaves the account as it was", async (context) => {
  const { knex, account, service, as } = await setup(context);
  const keyless = service({ APP_PUBLIC_URL: "http://localhost:4000", TESTMAIL_TEST_CLIENT_ID: "client", TESTMAIL_TEST_CLIENT_SECRET: "secret" });
  await assert.rejects(keyless.connect(account.id, as), {
    statusCode: 503,
    code: "integrations_vault_key_missing",
    message: "Apps can't be connected on this copy of Mercbot yet: whoever runs it sets MERCBOT_VAULT_KEY, then starts it again."
  });
  const row = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.deepEqual([row.status, row.sign_in_state], ["needs-auth", null]);
  assert.equal(await knex("oauth_states").where({ account_id: account.id }).first(), undefined, "no sign-in was started");
});

// Removing an account, or its person leaving the home (departures.js), withdraws its permission at the provider where it
// offers that (Google's revocation endpoint): a courtesy, so the account goes here even when the provider fails.
test("removing an account withdraws its sign-in at the provider's revocation endpoint, and goes even when that fails", async (context) => {
  const { knex, account, service, accounts, as, revocations } = await setup(context);
  const local = service(OWN_APP_ENV);
  const signIn = async (id) => {
    const started = await local.connect(id, as);
    await local.callback({ code: "good", state: stateOf(started) }, browserOf(started), NO_ONE);
  };
  await signIn(account.id);
  const first = await accounts.reachableAccount(account.id, as, { tokens: true });
  await local.withdraw(first, as);
  // Removed, as the bin removes it: no account is signed in as its address any more when the next one goes (D-315).
  await accounts.deleteAccount(first, as);
  assert.deepEqual(revocations.sent.map((form) => [form.token, form.client_id]), [["refresh-1", "client"]], "its long-lived key, withdrawn as this copy's app");

  const [other] = await knex("plugin_accounts").insert({ user_id: account.user_id, workspace_id: account.workspace_id, plugin_id: "testmail", name: "second" }).returning("*");
  await signIn(other.id);
  revocations.fail = true;
  const found = await accounts.reachableAccount(other.id, as, { tokens: true });
  await local.withdraw(found, as);
  await accounts.deleteAccount(found, as);
  assert.deepEqual(revocations.sent.map((form) => [form.token, form.client_id]), [["refresh-1", "client"], ["refresh-1", "client"]], "asked to withdraw it");
  assert.equal(await knex("plugin_accounts").where({ id: other.id }).first(), undefined, "removed here anyway");
});

// Signing an account in again keeps it the same mailbox (D-110): the provider is asked for the account chooser with the
// address the account has, and a sign-in that comes back as anyone else is refused, the account left as it was.
test("signing in again suggests the account's address and refuses another one, keeping the account as it was", async (context) => {
  const { knex, account, service, as, who } = await setup(context);
  const local = service(OWN_APP_ENV);
  const first = await local.connect(account.id, as);
  assert.equal(new URL(first.url).searchParams.has("login_hint"), false, "an account with no address yet suggests none");
  await local.callback({ code: "good", state: stateOf(first) }, browserOf(first), NO_ONE);
  const signedIn = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.deepEqual([signedIn.status, signedIn.label], ["connected", "pat@example.com"]);

  // Signed in again as someone else (the browser's other Google session): refused, and nothing changes.
  const again = await local.connect(account.id, as);
  assert.equal(new URL(again.url).searchParams.get("login_hint"), "pat@example.com");
  who.email = "sam@example.com";
  await assert.rejects(local.callback({ code: "good", state: stateOf(again) }, browserOf(again), NO_ONE), {
    statusCode: 409,
    code: "integrations_sign_in_different_account",
    message: "This Testmail account is pat@example.com, but you signed in as sam@example.com, so nothing changed. To connect sam@example.com, use + Add account."
  });
  const kept = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.deepEqual([kept.status, kept.label, kept.tokens, kept.connected_at?.toISOString()], [signedIn.status, signedIn.label, signedIn.tokens, signedIn.connected_at?.toISOString()]);

  // The same address, however it's written, signs it in again; a provider that says no one keeps the address it had.
  for (const email of ["Pat@Example.com", null]) {
    who.email = email;
    const once = await local.connect(account.id, as);
    await local.callback({ code: "good", state: stateOf(once) }, browserOf(once), NO_ONE);
    assert.equal((await knex("plugin_accounts").where({ id: account.id }).first()).label, email || "Pat@Example.com");
  }
});

// Through the hub too (D-110): a sign-in the hub finished as another address than the account's leaves it as it was,
// and the hub's sign-in for it is withdrawn.
test("an account signed in again through the hub as another address keeps its own", async (context) => {
  const { knex, userId, account, service, as, who } = await setup(context);
  const standIn = standInHub(userId);
  const hub = service(HUB_ENV, null, standIn.lent);
  const local = service(LINKED_ENV, (_url, installToken) => standIn.forCopy(hub, installToken));
  await local.startLink("Pat's laptop", as);
  standIn.state.approved = true;
  await local.checkLink(as);
  await knex("plugin_accounts").where({ id: account.id }).update({ label: "pat@example.com" });

  who.email = "sam@example.com";
  const lent = lentOf(await local.connect(account.id, as));
  const begun = await hub.beginLentSignIn(lent, as);
  await hub.callback({ code: "good", state: stateOf(begun) }, browserOf(begun), NO_ONE);
  assert.equal(standIn.state.rows.size, 1);
  await local.syncPending(as);
  const row = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.deepEqual([row.status, row.label, row.bridge_ref, row.sign_in_state], ["needs-auth", "pat@example.com", null, "failed"]);
  assert.equal(standIn.state.rows.size, 0, "the hub's sign-in as another address is withdrawn");
});

// Account-linking CSRF (D-97): someone starts a sign-in to their own account and sends its consent link to someone else,
// who signs in. The provider sends that person's browser back with the sign-in's state, but not with the cookie the
// browser that started it was given, so nothing is connected and no token is kept anywhere.
test("a sign-in finishes only in the browser it started in: from another, nothing is saved", async (context) => {
  const { knex, account, service, as } = await setup(context);
  const local = service({ APP_PUBLIC_URL: "https://mercbot.example", TESTMAIL_CLIENT_ID: "client", TESTMAIL_CLIENT_SECRET: "secret", MERCBOT_VAULT_KEY: VAULT });
  const started = await local.connect(account.id, as);
  const state = stateOf(started);
  assert.match(started.cookie.name, /^mercbot_sign_in_[\w-]{16}$/u);
  const kept = await knex("oauth_states").where({ state }).first();
  assert.equal(JSON.stringify(kept).includes(started.cookie.value), false, "the sign-in never keeps the cookie itself");
  assert.equal(kept.binding, createHash("sha256").update(started.cookie.value).digest("base64url"), "the sign-in keeps the cookie's hash");
  for (const [cookies, why] of [
    [{}, "a browser without the cookie"],
    [{ [started.cookie.name]: "another-value" }, "another browser's cookie for it"],
    [{ mercbot_sign_in_another: started.cookie.value }, "the value under another sign-in's name"]
  ]) {
    await assert.rejects(local.callback({ code: "good", state }, cookies, NO_ONE), { statusCode: 400, code: "integrations_sign_in_other_browser" }, why);
  }
  // A state this copy never gave out (a forged one), with any cookie under its name, finishes nothing.
  const forged = "f".repeat(43);
  await assert.rejects(local.callback({ code: "good", state: forged }, { [`mercbot_sign_in_${forged.slice(0, 16)}`]: "x" }, NO_ONE), { statusCode: 400, code: "integrations_sign_in_link_expired" });
  const row = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.deepEqual([row.status, row.tokens, row.label], ["needs-auth", null, null], "no token is stored");
  assert.ok(await knex("oauth_states").where({ state }).first(), "the sign-in is left for its own browser");
  // The browser it started in still finishes it, once.
  assert.equal((await local.callback({ code: "good", state }, browserOf(started), NO_ONE)).label, "pat@example.com");
  assert.equal((await knex("plugin_accounts").where({ id: account.id }).first()).status, "connected");
  await assert.rejects(local.callback({ code: "good", state }, browserOf(started), NO_ONE), { code: "integrations_sign_in_link_expired" });
});

// A pasted address is for a copy the provider can't send the browser back to (D-97, amended 2026-12-11): on a copy
// reached from elsewhere it would finish, from anyone's browser, a sign-in whose consent link was sent to someone else,
// as the callback never does. Refused there before the sign-in is read, which stays for its own browser.
test("a copy reached from elsewhere finishes no pasted address: its sign-ins finish only in their own browser", async (context) => {
  const { knex, account, service, as } = await setup(context);
  const reached = service({ APP_PUBLIC_URL: "https://mercbot.example", TESTMAIL_CLIENT_ID: "client", TESTMAIL_CLIENT_SECRET: "secret", MERCBOT_VAULT_KEY: VAULT });
  const started = await reached.connect(account.id, as);
  const state = stateOf(started);
  await assert.rejects(reached.finishPasted(`https://mercbot.example/api/connections/callback?state=${state}&code=good`, as), {
    statusCode: 409,
    code: "integrations_sign_in_paste_unavailable",
    message: "This copy of Mercbot gets sign-ins back by itself, so nothing is pasted here. Start the sign-in again from Connect accounts, in this browser."
  });
  const row = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.deepEqual([row.status, row.tokens, row.label], ["needs-auth", null, null], "no token is stored");
  assert.ok(await knex("oauth_states").where({ state }).first(), "the sign-in is left for its own browser");
  assert.equal((await reached.callback({ code: "good", state }, browserOf(started), NO_ONE)).label, "pat@example.com");
});

// A staging or production server with no APP_PUBLIC_URL builds its links at http://localhost:<port>, but is reached from
// elsewhere: it finishes no pasted address either, and takes the provider's own app over a test app.
test("a staging or production server with no public address set finishes no pasted address", async (context) => {
  const { knex, account, service, as } = await setup(context);
  const refused = [];
  for (const where of ["staging", "production"]) {
    const unset = service({ APP_ENV: where, PORT: "3000", TESTMAIL_CLIENT_ID: "client", TESTMAIL_CLIENT_SECRET: "secret", MERCBOT_VAULT_KEY: VAULT });
    const state = stateOf(await unset.connect(account.id, as));
    refused.push(await unset.finishPasted(`http://localhost:3000/api/connections/callback?state=${state}&code=good`, as).then(() => "finished", (error) => [error.statusCode, error.code]));
  }
  assert.deepEqual(refused, [[409, "integrations_sign_in_paste_unavailable"], [409, "integrations_sign_in_paste_unavailable"]]);
  const row = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.deepEqual([row.status, row.tokens], ["needs-auth", null], "no token is stored");
});

test("a sign-in that couldn't come back is finished from the pasted address, only by its owner", async (context) => {
  const { knex, homeId, account, service, as } = await setup(context);
  const local = service(PASTED_ENV);
  const state = stateOf(await local.connect(account.id, as));
  const wrongAddress = {
    statusCode: 400,
    code: "integrations_sign_in_address_wrong",
    message: "That isn't the address the sign-in ended on. Copy the whole address starting with http://127.0.0.1:4000/api/connections/callback."
  };
  const stateUnknown = {
    statusCode: 400,
    code: "integrations_sign_in_state_unknown",
    message: "This sign-in has expired or was already finished. Sign in again from Connect accounts."
  };
  await assert.rejects(local.finishPasted(`https://elsewhere.example/api/connections/callback?state=${state}&code=good`, as), wrongAddress, "another site");
  await assert.rejects(local.finishPasted("not an address", as), wrongAddress, "no address at all");
  await assert.rejects(local.finishPasted(`http://127.0.0.1:4000/api/connections/callback?state=${state}&code=good`, requestContextOptions({ user: { id: "999999999" }, workspace: { id: homeId } })), stateUnknown, "someone else in the home");
  const result = await local.finishPasted(`  http://127.0.0.1:4000/api/connections/callback?state=${state}&code=good&scope=mail  `, as);
  assert.equal(result.label, "pat@example.com");
  assert.equal((await knex("plugin_accounts").where({ id: account.id }).first()).status, "connected");
  // Each refusal names where to start again: the account's own button there reads Retry or Reconnect, never Sign in.
  await assert.rejects(local.finishPasted(`http://127.0.0.1:4000/api/connections/callback?state=${state}&code=good`, as), stateUnknown);

  // A code the provider no longer accepts gets a plain answer.
  const late = stateOf(await local.connect(account.id, as));
  await assert.rejects(local.finishPasted(`http://127.0.0.1:4000/api/connections/callback?state=${late}&code=stale`, as), {
    message: "Testmail didn't accept the sign-in; it may have taken too long. Sign in again from Connect accounts."
  });
});

// A provider that doesn't answer the code's exchange (its time ran out, or it couldn't be reached) never said no: the
// person is told it didn't answer, and to sign in again in a while, never that it refused, nor the network's own words.
test("a sign-in whose provider doesn't answer the code's exchange says so, and that nothing was connected", async (context) => {
  const { knex, account, connections, as, providers } = await setup(context);
  const unanswered = [
    ["its time ran out", new DOMException("The operation was aborted due to timeout", "TimeoutError")],
    ["it couldn't be reached", Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:9"), { code: "ECONNREFUSED" }) })]
  ];
  for (const [why, failure] of unanswered) {
    const oauthClient = { ...createOAuth({ env: PASTED_ENV, insecure: true }), exchange: async () => { throw failure; } };
    const local = connections({ catalogue, env: PASTED_ENV, providers, oauthClient, bridgedSignIns: null });
    const state = stateOf(await local.connect(account.id, as));
    await assert.rejects(local.finishPasted(`http://127.0.0.1:4000/api/connections/callback?state=${state}&code=good`, as), {
      statusCode: 502,
      code: "integrations_sign_in_unanswered",
      message: "Testmail didn't answer the sign-in in time, so nothing was connected. Sign in again from Connect accounts in a few minutes.",
      params: { provider: "Testmail" }
    }, why);
    const row = await knex("plugin_accounts").where({ id: account.id }).first();
    assert.deepEqual([row.status, row.sign_in_state, row.tokens], ["needs-auth", "failed", null], why);
  }
});

/**
 * The network as a provider or hub that accepts every request and never answers: each request waits until its own
 * signal gives it up, and one sent with none is refused at once (it could wait for ever). `calls` keeps each address.
 */
function silentNetwork(context) {
  const calls = [];
  context.mock.method(globalThis, "fetch", (url, init) => new Promise((resolve, reject) => {
    calls.push(String(url));
    if (!init?.signal) {
      reject(new Error(`${url} was asked with no time limit`));
      return;
    }
    init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
  }));
  return calls;
}

/**
 * Turns of the event loop while the clock stands still, so the database's answers arrive: `turns` of them, for what must
 * not have happened yet; else until `ready()`, however many a busy machine's database takes, failing after 10 seconds
 * of real time. A count there gave up early on a loaded machine, before the sign-in had set its timer, so the clock moved
 * past nothing and the test waited forever (a whole run on a loaded machine, 7 Dec 2026).
 */
async function until(ready, turns = null) {
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  if (turns !== null) {
    for (let count = 0; count < turns && !ready(); count += 1) await turn();
    return;
  }
  const giveUp = Date.now() + 10_000;
  while (!ready()) {
    assert.ok(Date.now() < giveUp, "what the test waits for happened within 10 seconds of real time");
    await turn();
  }
}

// Google's, Microsoft's and GitHub's sign-in servers are asked with a time limit of their own (oauth.js), so one that never
// answers ends the sign-in at 15 seconds, on the clock the test moves, with the words for no answer.
test("a provider that never answers the code's exchange is given up at 15 seconds, saying it didn't answer in time", async (context) => {
  const { knex, account, service, as } = await setup(context);
  const local = service(PASTED_ENV);
  const state = stateOf(await local.connect(account.id, as));
  const calls = silentNetwork(context);
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let ended = null;
  const done = local.finishPasted(`http://127.0.0.1:4000/api/connections/callback?state=${state}&code=good`, as)
    .then(() => { ended = "connected"; }, (error) => { ended = error; });
  await until(() => calls.length > 0 || ended);
  context.mock.timers.tick(14999);
  // jskit-test: fixed-wait - 20 turns of the loop on a clock standing still, to prove the sign-in has not ended yet.
  await until(() => ended, 20);
  assert.equal(ended, null, "still waiting for the provider just before 15 seconds");
  context.mock.timers.tick(1);
  await done;
  assert.deepEqual({ statusCode: ended.statusCode, code: ended.code, message: ended.message }, {
    statusCode: 502,
    code: "integrations_sign_in_unanswered",
    message: "Testmail didn't answer the sign-in in time, so nothing was connected. Sign in again from Connect accounts in a few minutes."
  });
  assert.equal((await knex("plugin_accounts").where({ id: account.id }).first()).sign_in_state, "failed");
});

// Connect apps' list first asks the hub about each of the person's sign-ins through it still pending: together, so a hub
// that never answers holds the list 15 seconds however many there are, well inside the page's 30-second read.
test("pending hub sign-ins are asked about together: a hub that never answers holds the list 15 seconds, at 1 pending as at 5", async (context) => {
  const { knex, userId, homeId, service, as } = await setup(context);
  const local = service(LINKED_ENV);
  await knex("bridge_link").del();
  await knex("bridge_link").insert({ hub_url: "https://hub.example", name: "Pat's laptop", token: seal("install-token", Buffer.from(VAULT, "base64")) });
  const calls = silentNetwork(context);
  context.mock.timers.enable({ apis: ["setTimeout"] });
  for (const pending of [1, 5]) {
    await knex("plugin_accounts").where({ workspace_id: homeId }).whereNotNull("bridge_ref").del();
    await knex("plugin_accounts").insert(Array.from({ length: pending }, (_, index) => ({
      user_id: userId, workspace_id: homeId, plugin_id: "testmail", name: `pending ${index}`, bridge_ref: `ref-${pending}-${index}`
    })));
    calls.length = 0;
    let ended = false;
    const done = local.syncPending(as).then(() => { ended = true; });
    await until(() => calls.length > 0 || ended);
    context.mock.timers.tick(14999);
    // jskit-test: fixed-wait - 20 turns of the loop on a clock standing still, to prove the list has not ended yet.
    await until(() => ended, 20);
    assert.equal(ended, false, `${pending} pending: still waiting just before 15 seconds`);
    context.mock.timers.tick(1);
    await until(() => ended);
    assert.equal(ended, true, `${pending} pending: done at 15 seconds`);
    assert.equal(calls.length, pending, `${pending} pending: the hub asked about each once`);
    await done;
  }
});

// A sign-in may take SIGN_IN_MINUTES (15) from its start: one older, still kept because no sign-in started since cleared
// it, is never finished, by its browser's callback, a pasted address or a lent sign-in's begin.
test("a sign-in older than its 15 minutes isn't finished, by its browser, a pasted address or a lent begin", async (context) => {
  const { knex, userId, account, service, as } = await setup(context);
  const local = service(PASTED_ENV);
  const aged = (state) => knex("oauth_states").where({ state }).update({ created_at: knex.raw("now() - interval '16 minutes'") });
  const started = await local.connect(account.id, as);
  await aged(stateOf(started));
  await assert.rejects(local.callback({ code: "good", state: stateOf(started) }, browserOf(started), NO_ONE), { code: "integrations_sign_in_link_expired" });
  const pasted = stateOf(await local.connect(account.id, as));
  await aged(pasted);
  await assert.rejects(
    local.finishPasted(`http://127.0.0.1:4000/api/connections/callback?state=${pasted}&code=good`, as),
    { code: "integrations_sign_in_link_expired" }
  );
  const row = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.deepEqual([row.status, row.tokens], ["needs-auth", null], "nothing is connected");
  const lender = service(HUB_ENV, null, { pluginOf: async () => "testmail", signedIn: async () => assert.fail("nothing is signed in") });
  const lent = lentOf(await lender.startBridgedSignIn("testmail", { connectionFor: async () => "41", lentTo: userId }, NO_ONE));
  await aged(lent);
  await assert.rejects(lender.beginLentSignIn(lent, as), { code: "integrations_sign_in_link_expired" });
});

test("a sign-in where the person unticked part of the access isn't connected", async (context) => {
  const { knex, account, service, connections, as, who } = await setup(context);
  const local = service({ APP_PUBLIC_URL: "http://localhost:4000", TESTMAIL_CLIENT_ID: "client", TESTMAIL_CLIENT_SECRET: "secret", MERCBOT_VAULT_KEY: VAULT });
  const first = await local.connect(account.id, as);
  await assert.rejects(local.callback({ code: "partial", state: stateOf(first) }, browserOf(first), NO_ONE), {
    statusCode: 400,
    code: "integrations_sign_in_scopes_missing",
    message: "Testmail didn't give Testmail access: a box on Testmail's screen was left unticked. Sign in again and allow everything Testmail asks for."
  });
  assert.equal((await knex("plugin_accounts").where({ id: account.id }).first()).status, "needs-auth");
  const again = await local.connect(account.id, as);
  await local.callback({ code: "full", state: stateOf(again) }, browserOf(again), NO_ONE);
  const row = await knex("plugin_accounts").where({ id: account.id }).first();
  assert.equal(row.status, "connected");

  // When the app later asks for more than the sign-in gave (D-42), the account needs more access.
  // The account as the integrations module reads it.
  const record = { ...row, pluginId: row.plugin_id };
  assert.equal(await local.lacksAccess(record), false);
  const wider = connections({
    catalogue: [{ id: "testmail", name: "Testmail", oauth: { provider: "test", scopes: ["mail", "calendar"] } }],
    env: { MERCBOT_VAULT_KEY: VAULT }, providers: await standInProvider(context, who)
  });
  assert.equal(await wider.lacksAccess(record), true);
  assert.equal(await wider.lacksAccess({ ...record, status: "needs-auth" }), false, "only a connected account");
});

// Unlinking (D-31): every account that borrowed the hub's sign-in is signed out, in every home, the one unlinking from
// and any other, since a copy no longer linked must not keep using the hub's permission; an account signed in on its
// own stays connected.
test("unlinking signs out every account that borrowed the hub's sign-in, in every home", async (context) => {
  const { knex, userId, homeId: here, account, service, as } = await setup(context);
  const stamp = `${Date.now()}-${process.pid}`;
  const { homeId } = await newHome({ knex }, userId, { ownerMember: false, name: "Unlink test", slug: "unlink" });
  const bridged = { user_id: userId, plugin_id: "testmail", status: "connected", label: "pat@example.com" };
  const seeded = await knex("plugin_accounts").insert([
    { ...bridged, workspace_id: here, name: "this home's, bridged", bridge_ref: `here-${stamp}` },
    { ...bridged, workspace_id: homeId, name: "another home's, bridged", bridge_ref: `home-${stamp}` }
  ]).returning("id");
  const [ofHere, ofHome] = seeded.map((row) => row.id);
  await knex("plugin_accounts").where({ id: account.id }).update({ status: "connected", label: "own@example.com" });
  await knex("bridge_link").del();
  await knex("bridge_link").insert({ hub_url: "https://hub.example", name: "Pat's laptop", linked_by: userId });
  try {
    const local = service(LINKED_ENV);
    assert.equal((await local.unlink(as)).linked, false);
    const rows = new Map((await knex("plugin_accounts").whereIn("id", [ofHere, ofHome, account.id])).map((row) => [String(row.id), row]));
    for (const id of [ofHere, ofHome]) {
      const row = rows.get(String(id));
      assert.deepEqual([row.bridge_ref, row.status, row.label], [null, "needs-auth", null], `${row.name}: signed out`);
    }
    assert.deepEqual([rows.get(String(account.id)).status, rows.get(String(account.id)).label], ["connected", "own@example.com"], "an account signed in on its own stays connected");
    assert.equal((await knex("bridge_link")).length, 0, "the link is gone");
  } finally {
    await knex("plugin_accounts").whereIn("id", [ofHere, ofHome]).del();
    await knex("workspaces").where({ id: homeId }).del();
  }
});

// Who may unlink (D-31): the person who linked the copy, anywhere; the owners and admins of a home that person is in,
// from that home, which records it in the home's Activity trail; once the linker's account is gone, whoever runs this
// copy. A member who doesn't manage the home, and the owner of a home the linker isn't in, may not, then too: making a
// home of one's own mustn't be a way to cut everyone else off.
test("who may unlink", async (context) => {
  const { knex, userId, connections, as } = await setup(context);
  // Made without their own cleanup: the test removes them, in the order below.
  const [lee, kim, sam] = await newPeople({ knex }, ["lee", "kim", "sam"]);
  const { homeId: patHome } = await newHome({ knex }, userId, { members: [[lee, "admin"], kim], name: "Pat's home", slug: "linker" });
  const { homeId: samHome } = await newHome({ knex }, sam, { name: "Sam's home", slug: "elsewhere" });
  try {
    const told = [];
    const local = connections({ catalogue, env: LINKED_ENV, providers: {}, hubFor: (url, token) => ({ unlink: async () => { told.push([url, token]); } }) });
    /** The copy linked by `linkedBy` (null: their account is gone), the hub told of nothing yet and no home's trail written. */
    const link = async (linkedBy) => {
      told.length = 0;
      await knex("audit_events").whereIn("workspace_id", [patHome, samHome]).del();
      await knex("bridge_link").del();
      await knex("bridge_link").insert({ hub_url: "https://hub.example", name: "Pat's laptop", linked_by: linkedBy, token: seal("install-token", Buffer.from(VAULT, "base64")) });
    };
    const MANAGE = ["workspace.settings.update"];
    const inHome = (id, home, permissions = []) => requestContextOptions({ user: { id, displayName: { [lee]: "Lee", [kim]: "Kim", [sam]: "Sam" }[id] }, workspace: { id: home }, permissions });
    const refused = { code: "integrations_unlink_forbidden", message: "Only the person who linked this copy, or an owner or admin of a home they're in, can unlink it." };
    /** Whom `options` may not unlink as: told so, refused, and the copy still linked with nothing told to the hub. */
    const mayNot = async (options) => {
      assert.equal((await local.linkStatus(options)).canUnlink, false);
      await assert.rejects(local.unlink(options), refused);
      assert.deepEqual([(await knex("bridge_link")).length, told], [1, []]);
    };
    const trail = async (home) => (await knex("audit_events").where({ workspace_id: home })).map((entry) => [entry.action, entry.actor, entry.via, entry.changes]);
    const unlinked = (id, name) => ["settings", { type: "person", id, name }, { kind: "settings" }, { unlinkedCopy: { name: "Pat's laptop", hub: "hub.example" } }];

    await context.test("a member of the linker's home who doesn't manage it may not", async () => {
      await link(userId);
      await mayNot(inHome(kim, patHome));
    });

    await context.test("the owner of a home the linker isn't in may not, from it or outside any home", async () => {
      await link(userId);
      await mayNot(inHome(sam, samHome, MANAGE));
      await mayNot(requestContextOptions({ user: { id: sam } }));
    });

    await context.test("the linker may, outside any home, and no home's trail records it", async () => {
      await link(userId);
      assert.equal((await local.linkStatus(as)).canUnlink, true);
      assert.equal((await local.unlink(as)).linked, false);
      assert.deepEqual(told, [["https://hub.example", "install-token"]]);
      assert.deepEqual([await trail(patHome), await trail(samHome)], [[], []]);
    });

    await context.test("an admin of a home the linker is in may, the hub is told, and that home's trail records it", async () => {
      await link(userId);
      const admin = inHome(lee, patHome, MANAGE);
      assert.equal((await local.linkStatus(admin)).canUnlink, true);
      assert.equal((await local.unlink(admin)).linked, false);
      assert.deepEqual(told, [["https://hub.example", "install-token"]]);
      assert.deepEqual(await trail(patHome), [unlinked(lee, "Lee")]);
    });

    await context.test("once the linker's account is gone, whoever runs this copy may, never another home's owner", async () => {
      await link(null);
      await mayNot(inHome(kim, patHome));
      await mayNot(inHome(sam, samHome, MANAGE));
      const runner = inHome(userId, patHome, MANAGE);
      assert.equal((await local.linkStatus(runner)).canUnlink, true);
      assert.equal((await local.unlink(runner)).linked, false);
      assert.deepEqual(told, [["https://hub.example", "install-token"]]);
    });
  } finally {
    await knex("audit_events").whereIn("workspace_id", [patHome, samHome]).del();
    await knex("workspace_memberships").whereIn("workspace_id", [patHome, samHome]).del();
    await knex("workspaces").whereIn("id", [patHome, samHome]).del();
    await knex("users").whereIn("id", [lee, kim, sam]).del();
  }
});

// Who may link (D-31): the link is this copy's, for every home, so only whoever runs the copy (D-84) may ask a hub for it
// or claim it; anyone else, a home's owner or admin included (on a copy where people sign up, everyone owns a home of
// their own), is refused, and nothing reaches the hub.
test("only whoever runs this copy may start its link or claim it, not a home's admin who doesn't", async (context) => {
  const { knex, connections, runners } = await setup(context);
  const [lee, kim] = await newPeople({ knex }, ["lee", "kim"]);
  const homeId = await separateHome(knex, lee, [kim]);
  await knex("workspace_memberships").where({ workspace_id: homeId, user_id: kim }).update({ role_sid: "admin" });
  runners.add(lee);
  try {
    const asked = [];
    const hubFor = () => ({
      createLinkRequest: async (name) => {
        asked.push(["link", name]);
        return { id: "request-1", code: "KQ7M-3PXD", pollSecret: "poll-secret", approveUrl: "https://hub.example/account/link?link=KQ7M-3PXD" };
      },
      claim: async () => {
        asked.push(["claim"]);
        return { pending: true };
      }
    });
    const local = connections({ catalogue, env: LINKED_ENV, providers: {}, hubFor });
    const admin = requestContextOptions({ user: { id: kim }, workspace: { id: homeId } });
    const refused = { statusCode: 403, code: "integrations_link_forbidden", message: "Only someone who runs this copy can link it to a Mercbot account." };
    await knex("bridge_link").del();
    assert.equal((await local.linkStatus(admin)).canLink, false, "Settings offers the admin no Link");
    await assert.rejects(local.startLink("Kim's laptop", admin), refused);
    assert.equal((await knex("bridge_link")).length, 0, "no link is started");
    // A link the copy's runner started waits for approval: the admin can't claim it either.
    const runner = requestContextOptions({ user: { id: lee }, workspace: { id: homeId } });
    assert.equal((await local.linkStatus(runner)).canLink, true, "Settings offers the runner Link");
    assert.equal((await local.startLink("Lee's laptop", runner)).code, "KQ7M-3PXD");
    await assert.rejects(local.checkLink(admin), refused);
    assert.deepEqual(asked, [["link", "Lee's laptop"]], "the hub is asked only for the runner's link");
    assert.equal((await local.checkLink(runner)).pending, true);
    assert.deepEqual(asked, [["link", "Lee's laptop"], ["claim"]]);
  } finally {
    await knex("bridge_link").del();
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").whereIn("id", [lee, kim]).del();
  }
});

// A link still waiting for approval is linking under way: withdrawing it takes what starting it takes (D-31), so someone
// who doesn't run the copy, a home's admin included, can't cancel the runner's link; the runner can.
test("withdrawing a link still waiting for approval is for whoever runs this copy, not a home's admin who doesn't", async (context) => {
  const { knex, connections, runners } = await setup(context);
  const [lee, kim] = await newPeople({ knex }, ["lee", "kim"]);
  const homeId = await separateHome(knex, lee, [kim]);
  await knex("workspace_memberships").where({ workspace_id: homeId, user_id: kim }).update({ role_sid: "admin" });
  runners.add(lee);
  try {
    const hubFor = () => ({
      createLinkRequest: async () => ({ id: "request-1", code: "KQ7M-3PXD", pollSecret: "poll-secret", approveUrl: "https://hub.example/account/link?link=KQ7M-3PXD" })
    });
    const local = connections({ catalogue, env: LINKED_ENV, providers: {}, hubFor });
    const admin = requestContextOptions({ user: { id: kim }, workspace: { id: homeId }, permissions: ["workspace.settings.update"] });
    const runner = requestContextOptions({ user: { id: lee }, workspace: { id: homeId } });
    await knex("bridge_link").del();
    await local.startLink("Lee's laptop", runner);
    await assert.rejects(local.unlink(admin), {
      statusCode: 403,
      code: "integrations_link_forbidden",
      message: "Only someone who runs this copy can link it to a Mercbot account."
    });
    assert.equal((await knex("bridge_link")).length, 1, "the runner's link still waits for approval");
    assert.equal((await local.unlink(runner)).pending, false);
    assert.equal((await knex("bridge_link")).length, 0, "the runner withdrew it");
  } finally {
    await knex("bridge_link").del();
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").whereIn("id", [lee, kim]).del();
  }
});

test("whoever runs the copy lists the accounts a person added in every home, and disconnects any by its id", async (context) => {
  const { knex, userId, homeId: here, account, service, accounts, as } = await setup(context);
  const local = service(OWN_APP_ENV);
  const started = await local.connect(account.id, as);
  // Signed in on a clock standing still, so the time it was connected is known.
  const signedInAt = Date.now();
  context.mock.timers.enable({ apis: ["Date"], now: signedInAt });
  await local.callback({ code: "good", state: stateOf(started) }, browserOf(started), NO_ONE);
  const sharedAt = new Date("2026-12-01T09:30:00.000Z");
  const { homeId } = await newHome({ knex }, userId, { ownerMember: false, name: "Across", slug: "across-accounts" });
  const [homeAccount] = await knex("plugin_accounts")
    .insert({ user_id: userId, workspace_id: homeId, plugin_id: "testmail", name: "shared", status: "connected", label: "team@example.com", connected_at: sharedAt })
    .returning("*");
  // Removed before setup's own clean-up closes the database connection.
  try {
    // The person's accounts in two homes, with the home of each and when it was connected, never a key.
    const ours = [String(account.id), String(homeAccount.id)];
    const added = (await accounts.addedBy(userId)).filter((row) => ours.includes(row.id));
    assert.deepEqual(added.map((row) => [row.id, row.workspaceId, row.status, new Date(row.connectedAt).toISOString()]), [
      [String(account.id), here, "connected", new Date(signedInAt).toISOString()],
      [String(homeAccount.id), homeId, "connected", sharedAt.toISOString()]
    ]);
    assert.ok(added.every((row) => !("tokens" in row) && !("home" in row)), "no keys, and no account is anyone's own");

    // Disconnected in either home, as the owner's own disconnect does: keys, label and status cleared.
    for (const row of [account, homeAccount]) {
      const gone = await local.disconnectAnywhere(row.id);
      assert.deepEqual([gone.id, gone.pluginId, "tokens" in gone], [String(row.id), "testmail", false]);
      const stored = await knex("plugin_accounts").where({ id: row.id }).first();
      assert.deepEqual([stored.status, stored.tokens, stored.label, stored.connected_at], ["needs-auth", null, null, null]);
    }
    const notFound = { statusCode: 404, code: "integrations_account_not_found", message: "Account not found." };
    await assert.rejects(local.disconnectAnywhere("999999999999"), notFound);
    await assert.rejects(local.disconnectAnywhere("not an id"), notFound);
  } finally {
    await knex("plugin_accounts").where({ id: homeAccount.id }).del();
    await knex("workspaces").where({ id: homeId }).del();
  }
});
