import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { createOpenBaoKeeper, openBaoKeeperFrom, openBaoSettings } from "../../packages/account/src/server/openBaoKeeper.js";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createAccountService } from "../../packages/account/src/server/accountService.js";
import { createLocalKeeper } from "../../packages/account/src/server/localKeeper.js";
import { createVaultKeys } from "../../packages/account/src/server/vaultKeys.js";
import { memberOptions } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { startFakeOpenBao } from "../support/fakeOpenBao.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { routeFetch } from "../support/routeFetch.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Mercbot's OpenBao keeper of homes' Vault keys (D-264, D-285; openBaoKeeper.js): OpenBao's transit engine, signed in with AppRole, here
// its stand-in (fakeOpenBao.mjs); keyKeeperOpenBao.integration.test.js runs it on a real one. Off without its settings,
// a mistake with some of them; it signs in once, renews before its token runs out and signs in again
// when it can't, on a clock the test moves; a home key it locks opens only for that home, sent with that home's exact
// id; it reaches OpenBao only at the address its settings give, over https in staging and production, and otherwise
// refuses every home key; given its private authority's certificate it trusts that authority alone, its name checked;
// it reads only answers OpenBao could give; no message or log line carries a secret; and the Vault works end to end on it.

const ROLE_ID = "role-5f1d0c2e";
const SECRET_ID = "secret-8b3a7e91";
const MOUNT = "mercbot-transit";
const KEY = "mercbot-vault";
const LEASE_S = 3600;
const ALL = Object.freeze({
  MERCBOT_OPENBAO_URL: "http://bao.internal:8200/",
  MERCBOT_OPENBAO_ROLE_ID: ROLE_ID,
  MERCBOT_OPENBAO_SECRET_ID: SECRET_ID,
  MERCBOT_OPENBAO_TRANSIT_MOUNT: `/${MOUNT}/`,
  MERCBOT_OPENBAO_TRANSIT_KEY: KEY
});

/** A clock the test moves, shared by the keeper and the stand-in. */
function clock() {
  let at = Date.parse("2026-12-05T06:00:00Z");
  return { now: () => at, pass: (ms) => (at += ms) };
}

async function openBao(context, options = {}) {
  const bao = await startFakeOpenBao({ roleId: ROLE_ID, secretId: SECRET_ID, transitMount: MOUNT, keyName: KEY, leaseSeconds: LEASE_S, ...options });
  context.after(() => bao.close());
  return bao;
}

const settingsFor = (bao, changes = {}) => ({ url: bao.url, roleId: ROLE_ID, secretId: SECRET_ID, transitMount: MOUNT, keyName: KEY, ...changes });

/** What the code under test warns, kept off the run's output and answered, until the test ends. */
function caughtWarnings(context) {
  const logged = [];
  const warn = console.warn;
  console.warn = (...args) => logged.push(args.join(" "));
  context.after(() => {
    console.warn = warn;
  });
  return logged;
}

test("OpenBao is off without its settings, and some but not all of them stops the server, naming the rest", () => {
  assert.equal(openBaoSettings({}), null);
  assert.equal(openBaoSettings(Object.fromEntries(Object.keys(ALL).map((name) => [name, "  "]))), null, "a blank setting isn't set");
  assert.throws(() => openBaoSettings({ MERCBOT_OPENBAO_URL: "http://bao.internal:8200", MERCBOT_OPENBAO_ROLE_ID: ROLE_ID }), {
    message: "The vault's key keeper needs MERCBOT_OPENBAO_SECRET_ID, MERCBOT_OPENBAO_TRANSIT_MOUNT, MERCBOT_OPENBAO_TRANSIT_KEY as well: set all five OpenBao settings, or none."
  });
  assert.deepEqual(openBaoSettings(ALL), { url: "http://bao.internal:8200", roleId: ROLE_ID, secretId: SECRET_ID, transitMount: MOUNT, keyName: KEY, caCertificate: "" });
  assert.equal(openBaoSettings({ MERCBOT_OPENBAO_CA_CERTIFICATE: "-----BEGIN CERTIFICATE-----" }), null, "an authority's certificate alone turns nothing on");
  assert.throws(() => openBaoSettings({ ...ALL, MERCBOT_OPENBAO_TRANSIT_MOUNT: "transit/../sys" }), {
    message: "MERCBOT_OPENBAO_TRANSIT_MOUNT isn't a mount path: use letters, digits, '.', '_', '-' and '/'."
  });
});

test("OpenBao's keeper is made from its five settings, and none without them, so Mercbot's own keeper stays in use", () => {
  assert.equal(openBaoKeeperFrom({ ...ALL, APP_ENV: "test" })?.name, "openbao");
  assert.equal(openBaoKeeperFrom({}), null);
});

test("a home key OpenBao locks opens again for that home alone, and the keeper signs in once for calls made at once", async (context) => {
  const bao = await openBao(context);
  const keeper = createOpenBaoKeeper(settingsFor(bao));
  const key = randomBytes(32);
  const locks = await Promise.all(["11", "11", "11", "11", "11"].map((home) => keeper.lock(home, key)));
  assert.equal(bao.calls.login, 1);
  assert.equal(keeper.name, "openbao");
  assert.match(locks[0], /^vault:v1:/u);
  assert.deepEqual(await keeper.unlock("11", locks[0]), key);
  await assert.rejects(keeper.unlock("12", locks[0]), { message: "OpenBao answered 400 to decrypt." });
  const stranger = createOpenBaoKeeper(settingsFor(bao, { secretId: "another-secret" }));
  await assert.rejects(stranger.unlock("11", locks[0]), { message: "OpenBao answered 400 to login." });
});

test("the keeper renews its token two thirds into its lease, and signs in again once less is left than a call may take", async (context) => {
  const time = clock();
  const bao = await openBao(context, { now: time.now });
  const keeper = createOpenBaoKeeper(settingsFor(bao), { now: time.now });
  const key = randomBytes(32);
  const locked = await keeper.lock("11", key);
  time.pass((LEASE_S * 1000 * 2) / 3 - 1000);
  assert.deepEqual(await keeper.unlock("11", locked), key);
  assert.deepEqual([bao.calls.login, bao.calls.renew], [1, 0], "not renewed before two thirds of its lease");
  time.pass(2000);
  assert.deepEqual(await keeper.unlock("11", locked), key);
  assert.deepEqual([bao.calls.login, bao.calls.renew], [1, 1]);
  // 5 s left of the renewed lease: OpenBao would still take the token, but a call has 10 s, so the keeper signs in.
  time.pass(LEASE_S * 1000 - 5000);
  assert.deepEqual(await keeper.unlock("11", locked), key);
  assert.deepEqual([bao.calls.login, bao.calls.renew], [2, 1], "a token about to run out is never renewed: the keeper signs in");
});

test("a token OpenBao gives as not renewable is never renewed: two thirds into its lease the keeper signs in again", async (context) => {
  const time = clock();
  const bao = await openBao(context, { now: time.now, renewable: false });
  const keeper = createOpenBaoKeeper(settingsFor(bao), { now: time.now });
  const logged = caughtWarnings(context);
  const key = randomBytes(32);
  const locked = await keeper.lock("11", key);
  time.pass((LEASE_S * 1000 * 2) / 3 + 1000);
  assert.deepEqual(await keeper.unlock("11", locked), key);
  assert.deepEqual([bao.calls.login, bao.calls.renew], [2, 0]);
  assert.deepEqual(logged, []);
});

test("the transit key's newest version is asked once in five minutes, so a rotation shows within five minutes", async (context) => {
  const time = clock();
  const bao = await openBao(context, { now: time.now });
  const keeper = createOpenBaoKeeper(settingsFor(bao), { now: time.now });
  assert.equal(await keeper.currentPrefix(), "vault:v1:");
  bao.rotate();
  time.pass(5 * 60 * 1000 - 1000);
  assert.equal(await keeper.currentPrefix(), "vault:v1:");
  assert.equal(bao.calls.keys, 1);
  time.pass(1000);
  assert.equal(await keeper.currentPrefix(), "vault:v2:");
  assert.equal(bao.calls.keys, 2);
});

test("a refused renewal signs in again, saying so in one line, and the call goes through", async (context) => {
  const time = clock();
  const bao = await openBao(context, { now: time.now });
  const keeper = createOpenBaoKeeper(settingsFor(bao), { now: time.now });
  const logged = caughtWarnings(context);
  const key = randomBytes(32);
  const locked = await keeper.lock("11", key);
  bao.refuseRenewals();
  time.pass((LEASE_S * 1000 * 2) / 3 + 1000);
  assert.deepEqual(await keeper.unlock("11", locked), key);
  assert.deepEqual([bao.calls.login, bao.calls.renew], [2, 1]);
  assert.deepEqual(logged, ["OpenBao refused to renew the vault keeper's token (403); it signed in again."]);
});

test("a revoked token signs in again and the call goes through; a call refused again is refused, once retried", async (context) => {
  const time = clock();
  const bao = await openBao(context, { now: time.now });
  const keeper = createOpenBaoKeeper(settingsFor(bao), { now: time.now });
  const key = randomBytes(32);
  const locked = await keeper.lock("11", key);
  bao.revokeAll();
  assert.deepEqual(await keeper.unlock("11", locked), key);
  assert.equal(bao.calls.login, 2);
  time.pass(60 * 1000);
  bao.refuseTransit();
  await assert.rejects(keeper.unlock("11", locked), { message: "OpenBao answered 403 to decrypt." });
  assert.equal(bao.calls.login, 3, "one sign-in more, then no other retry");
});

test("an OpenBao that refuses the keeper whatever its token gets one sign-in a minute, not one per call", async (context) => {
  const time = clock();
  const bao = await openBao(context, { now: time.now });
  const asked = [];
  const counted = (address, init) => {
    asked.push(new URL(address).pathname);
    return fetch(address, init);
  };
  const keeper = createOpenBaoKeeper(settingsFor(bao), { fetch: counted, now: time.now });
  const key = randomBytes(32);
  const locked = await keeper.lock("11", key);
  bao.refuseTransit();
  asked.length = 0;
  for (let call = 0; call < 3; call += 1) await assert.rejects(keeper.unlock("11", locked), { message: "OpenBao answered 403 to decrypt." });
  const decrypt = `/v1/${MOUNT}/decrypt/${KEY}`;
  const login = "/v1/auth/approle/login";
  assert.deepEqual(asked, [decrypt, login, decrypt, decrypt, decrypt], "one sign-in and its retry, then each call refused once");
  time.pass(60 * 1000);
  bao.refuseTransit(false);
  bao.revokeAll();
  assert.deepEqual(await keeper.unlock("11", locked), key, "a minute on, a refusal signs in again");
  assert.deepEqual(asked.slice(5), [decrypt, login, decrypt]);
});

test("calls refused for the same revoked token sign in again once: a refusal that arrives after it takes the new token", async (context) => {
  const bao = await openBao(context);
  // After the revocation, the second call's refusal is held back until the first call has signed in again and sent
  // its call once more (or has ended), so it arrives with the new token already there.
  let transitCalls = null;
  let released;
  const release = new Promise((resolve) => {
    released = resolve;
  });
  const held = async (address, init) => {
    const counted = transitCalls !== null && new URL(address).pathname.startsWith(`/v1/${MOUNT}/`);
    const call = counted ? (transitCalls += 1) : 0;
    if (call === 3) released();
    const response = await fetch(address, init);
    if (call === 2) await release;
    return response;
  };
  const keeper = createOpenBaoKeeper(settingsFor(bao), { fetch: held });
  const key = randomBytes(32);
  const locked = await keeper.lock("11", key);
  bao.revokeAll();
  transitCalls = 0;
  const first = keeper.unlock("11", locked);
  first.finally(released).catch(() => {});
  const opened = await Promise.all([first, keeper.unlock("11", locked)]);
  assert.deepEqual(opened, [key, key]);
  assert.equal(bao.calls.login, 2, "one sign-in for the first lock, one more for the revoked token");
});

test("every answer OpenBao gives is read or let go, refusals included, so its connection is used again", async (context) => {
  const time = clock();
  const bao = await openBao(context, { now: time.now });
  const answers = [];
  const kept = async (address, init) => {
    const response = await fetch(address, init);
    answers.push(response);
    return response;
  };
  const keeper = createOpenBaoKeeper(settingsFor(bao), { fetch: kept, now: time.now });
  const key = randomBytes(32);
  const locked = await keeper.lock("11", key);
  bao.revokeAll();
  await keeper.unlock("11", locked);
  time.pass(60 * 1000);
  bao.refuseTransit();
  await assert.rejects(keeper.unlock("11", locked), { message: "OpenBao answered 403 to decrypt." });
  await assert.rejects(createOpenBaoKeeper(settingsFor(bao, { secretId: "wrong" }), { fetch: kept }).lock("11", key), {
    message: "OpenBao answered 400 to login."
  });
  assert.deepEqual(answers.map((answer) => answer.status), [200, 200, 403, 200, 200, 403, 200, 403, 400]);
  assert.deepEqual(answers.filter((answer) => !answer.bodyUsed).map((answer) => answer.status), []);
});

test("an OpenBao answer without what was asked for is refused, so nothing that isn't a lock is ever stored", async () => {
  // OpenBao (or anything in front of it) answering 200 with a body that lacks the field asked for; a sign-in answered.
  const answering = (data) => async (address) => new Response(JSON.stringify(
    String(address).endsWith("/auth/approle/login") ? { auth: { client_token: "t", lease_duration: 60, renewable: true } } : { data }
  ), { status: 200, headers: { "content-type": "application/json" } });
  const settings = { url: "http://openbao.test", roleId: ROLE_ID, secretId: SECRET_ID, transitMount: MOUNT, keyName: KEY };
  const keeper = createOpenBaoKeeper(settings, { fetch: answering({}) });
  await assert.rejects(keeper.lock("11", randomBytes(32)), { message: "OpenBao answered encrypt without its ciphertext." });
  await assert.rejects(keeper.unlock("11", "vault:v1:abc"), { message: "OpenBao answered decrypt without its plaintext." });
  await assert.rejects(keeper.relock("11", "vault:v1:abc"), { message: "OpenBao answered rewrap without its ciphertext." });
  await assert.rejects(keeper.currentPrefix(), { message: "OpenBao answered keys without its latest_version." });
  const odd = createOpenBaoKeeper(settings, { fetch: answering({ ciphertext: "not-a-lock" }) });
  await assert.rejects(odd.lock("11", randomBytes(32)), { message: "OpenBao answered encrypt without its ciphertext." });
  const noToken = createOpenBaoKeeper(settings, { fetch: async () => new Response(JSON.stringify({ auth: {} }), { status: 200 }) });
  await assert.rejects(noToken.lock("11", randomBytes(32)), { message: "OpenBao answered login without its client_token." });
});

test("no message or log line the keeper and the Vault give carries a role or secret id, a token, a home key or a value", async (context) => {
  const time = clock();
  const bao = await openBao(context, { now: time.now });
  const keeper = createOpenBaoKeeper(settingsFor(bao), { now: time.now });
  const logged = caughtWarnings(context);
  const said = [];
  const attempt = async (work) => {
    try {
      await work();
    } catch (error) {
      said.push(String(error?.message), String(error?.stack));
    }
  };
  const key = randomBytes(32);
  const locked = await keeper.lock("11", key);
  // A refused renewal, a revoked token, every transit call refused, a sign-in refused, a wrong home.
  bao.refuseRenewals();
  time.pass((LEASE_S * 1000 * 2) / 3 + 1000);
  await attempt(() => keeper.unlock("11", locked));
  bao.revokeAll();
  await attempt(() => keeper.unlock("12", locked));
  bao.refuseTransit();
  await attempt(() => keeper.lock("11", key));
  await attempt(() => createOpenBaoKeeper(settingsFor(bao, { secretId: "wrong" })).lock("11", key));
  // The Vault on a keeper that fails, so Mercbot's own line about it is said too.
  const value = "Purple-Llama-9";
  const { account, ownerOptions } = await vaultOn(context);
  const { item } = await account(null).account.addVaultItem({ kind: "secret", data: { name: "Office Wi-Fi", value } }, ownerOptions);
  await account(keeper).vaultKeys.rewrap();
  await attempt(() => account(keeper).account.revealVaultItem(item.id, ownerOptions));
  const lines = [...logged, ...said];
  // Each failure as it was said: two log lines, and three refusals, each a message and its stack.
  assert.deepEqual(logged, [
    "OpenBao refused to renew the vault keeper's token (403); it signed in again.",
    "The vault's key keeper isn't reachable (OpenBao answered 403 to encrypt.); the upkeep stops here and tries again next time."
  ]);
  assert.deepEqual(said.filter((_line, at) => at % 2 === 0), ["OpenBao answered 400 to decrypt.", "OpenBao answered 403 to encrypt.", "OpenBao answered 400 to login."]);
  assert.equal(said.length, 6);
  const secrets = [ROLE_ID, SECRET_ID, ...bao.issued, key.toString("base64"), key.toString("hex"), value];
  for (const line of lines) {
    for (const secret of secrets) assert.ok(!line.includes(secret), `a line carries a secret: ${line.slice(0, 80)}`);
  }
});

/** An HTTP server on a port the system picks, answering with `handle`, closed when the test ends; it keeps every request. */
async function server(context, handle) {
  const received = [];
  const listening = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    received.push({ method: request.method, path: request.url, token: request.headers["x-vault-token"] ?? "", body });
    handle(request, response);
  });
  await new Promise((resolve) => listening.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => listening.close(resolve)));
  return { url: `http://127.0.0.1:${listening.address().port}`, received };
}

const signedIn = (response) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ auth: { client_token: "token-from-front", lease_duration: 3600, renewable: true } }));
};

test("a home's key is sent to OpenBao with that home's exact id as its context, in padded base64", async (context) => {
  const bao = await openBao(context);
  const sent = [];
  const kept = async (address, init) => {
    if (init?.body && new URL(address).pathname.startsWith(`/v1/${MOUNT}/`)) sent.push(JSON.parse(init.body).context);
    return fetch(address, init);
  };
  const keeper = createOpenBaoKeeper(settingsFor(bao), { fetch: kept });
  const key = randomBytes(32);
  const eleven = await keeper.lock("11", key);
  const twelve = await keeper.lock("12", key);
  await keeper.unlock("11", eleven);
  await keeper.relock("12", twelve);
  assert.deepEqual(sent, ["MTE=", "MTI=", "MTE=", "MTI="]);
  await assert.rejects(keeper.unlock("12", eleven), { message: "OpenBao answered 400 to decrypt." });
  await assert.rejects(keeper.unlock("1", eleven), { message: "OpenBao answered 400 to decrypt." });
});

test("the keeper's token opens its one transit key and nothing else: another key is refused, as OpenBao's policy refuses it", async (context) => {
  const bao = await openBao(context);
  await assert.rejects(createOpenBaoKeeper(settingsFor(bao, { keyName: "another-key" })).lock("11", randomBytes(32)), {
    message: "OpenBao answered 403 to encrypt."
  });
  const login = await fetch(`${bao.url}/v1/auth/approle/login`, { method: "POST", body: JSON.stringify({ role_id: ROLE_ID, secret_id: SECRET_ID }) });
  const token = (await login.json()).auth.client_token;
  const asked = async (method, apiPath) => (await fetch(`${bao.url}/v1/${apiPath}`, { method, headers: { "x-vault-token": token }, ...(method === "POST" ? { body: "{}" } : {}) })).status;
  assert.deepEqual(
    [
      await asked("POST", `${MOUNT}/decrypt/another-key`),
      await asked("POST", `${MOUNT}/keys/${KEY}/rotate`),
      await asked("GET", `${MOUNT}/export/encryption-key/${KEY}`),
      await asked("POST", `${MOUNT}/keys/another-key`),
      await asked("GET", "sys/policies/acl")
    ],
    [403, 403, 403, 403, 403]
  );
  assert.equal(await asked("GET", `${MOUNT}/keys/${KEY}`), 200);
});

test("the keeper never follows a redirect, so its secret id and token reach only the OpenBao its settings name", async (context) => {
  const elsewhere = await server(context, (_request, response) => response.end("{}"));
  const away = (request, response) => {
    response.writeHead(307, { location: `${elsewhere.url}${request.url}` });
    response.end();
  };
  const loginMoved = await server(context, away);
  await assert.rejects(createOpenBaoKeeper(settingsFor(loginMoved)).lock("11", randomBytes(32)), { message: "OpenBao answered 307 to login." });
  const transitMoved = await server(context, (request, response) => (request.url === "/v1/auth/approle/login" ? signedIn(response) : away(request, response)));
  await assert.rejects(createOpenBaoKeeper(settingsFor(transitMoved)).lock("11", randomBytes(32)), { message: "OpenBao answered 307 to encrypt." });
  assert.deepEqual(elsewhere.received, [], "nothing reached the address a redirect named");
});

test("an answer bigger than any OpenBao gives, or one that isn't JSON, is refused, and the refusal never repeats it", async (context) => {
  // A 2xx whose body is a "ciphertext" of 2 MB: OpenBao's answers are a few hundred bytes.
  const huge = JSON.stringify({ data: { ciphertext: `vault:v1:${"A".repeat(2 * 1024 * 1024)}` } });
  const big = await server(context, (request, response) => {
    if (request.url === "/v1/auth/approle/login") return signedIn(response);
    response.writeHead(200, { "content-type": "application/json" });
    response.end(huge);
  });
  await assert.rejects(createOpenBaoKeeper(settingsFor(big)).lock("11", randomBytes(32)), { message: "OpenBao answered encrypt with more than 64 KB." });
  const garbled = await server(context, (request, response) => {
    if (request.url === "/v1/auth/approle/login") return signedIn(response);
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<html>hvs.front-page-token</html>");
  });
  await assert.rejects(createOpenBaoKeeper(settingsFor(garbled)).unlock("11", "vault:v1:abc"), { message: "OpenBao answered decrypt with something that isn't JSON." });
});

/** A fetch answering each call by what it asks (`login`, `renew` or the transit operation): a fresh Response, or a throw. */
function answering(answers) {
  return async (address) => {
    const parts = new URL(address).pathname.split("/");
    const call = parts.at(-2) === "approle" ? "login" : parts.at(-2) === "token" ? "renew" : parts.at(-2);
    return (answers[call] ?? answers.transit)();
  };
}
const answer = (status, body, headers = {}) => () =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const SIGNED_IN = answer(200, { auth: { client_token: "t", lease_duration: 60, renewable: true } });
const failing = (error) => () => Promise.reject(error);

test("a failure that is the keeper's own, the same for every home, is marked unreachable, so Mercbot's upkeep stops at it", async (context) => {
  caughtWarnings(context);
  const settings = { url: "http://openbao.test", roleId: ROLE_ID, secretId: SECRET_ID, transitMount: MOUNT, keyName: KEY };
  const locked = answer(200, { data: { ciphertext: "vault:v1:abc" } });
  const kinds = {
    "a network error": { login: failing(new TypeError("fetch failed")) },
    "a call that ran out of time": { login: SIGNED_IN, transit: failing(new DOMException("The operation was aborted due to timeout", "TimeoutError")) },
    "a sign-in refused": { login: answer(400, { errors: ["invalid role or secret ID"] }) },
    "a sign-in answered without its token": { login: answer(200, { auth: {} }) },
    "a refusal whatever the token": { login: SIGNED_IN, transit: answer(403, { errors: ["permission denied"] }) },
    "a 5xx": { login: SIGNED_IN, transit: answer(503, { errors: ["sealed"] }) },
    "a redirect": { login: SIGNED_IN, transit: answer(307, "", { location: "http://elsewhere.test/" }) },
    "an answer bigger than OpenBao's": { login: SIGNED_IN, transit: answer(200, { data: { ciphertext: `vault:v1:${"A".repeat(70 * 1024)}` } }) },
    "an answer that isn't JSON": { login: SIGNED_IN, transit: answer(200, "<html></html>") },
    "an answer without its field": { login: SIGNED_IN, transit: answer(200, { data: {} }) },
    "a 404 (no such mount)": { login: SIGNED_IN, transit: answer(404, { errors: [] }) }
  };
  const marked = {};
  for (const [kind, answers] of Object.entries(kinds)) {
    const keeper = createOpenBaoKeeper(settings, { fetch: answering(answers) });
    marked[kind] = await keeper.lock("11", randomBytes(32)).then(() => "locked", (error) => error.unreachable);
  }
  // A renewal refused and the sign-in after it failing, and a renewal answered without its token.
  for (const [kind, renew] of [["a renewal failure", answer(403, {})], ["a renewal answered without its token", answer(200, { auth: {} })]]) {
    const time = clock();
    let signIns = 0;
    const login = () => (++signIns === 1 ? SIGNED_IN() : answer(503, {})());
    const keeper = createOpenBaoKeeper(settings, { fetch: answering({ login, renew, transit: locked }), now: time.now });
    await keeper.lock("11", randomBytes(32));
    time.pass(41 * 1000);
    marked[kind] = await keeper.lock("11", randomBytes(32)).then(() => "locked", (error) => error.unreachable);
  }
  const refusing = createOpenBaoKeeper(settings, { refusal: "MERCBOT_OPENBAO_URL isn't an https address." });
  marked["settings it can't use"] = await refusing.unlock("11", "vault:v1:abc").catch((error) => error.unreachable);
  marked["keys without its latest_version"] = await createOpenBaoKeeper(settings, { fetch: answering({ login: SIGNED_IN, transit: answer(200, { data: {} }) }) })
    .currentPrefix()
    .catch((error) => error.unreachable);
  assert.deepEqual(marked, Object.fromEntries(Object.keys(marked).map((kind) => [kind, true])));
});

test("OpenBao refusing one lock (400: another home's, or damaged) is that key's alone, never marked unreachable, so the upkeep goes on", async (context) => {
  const bao = await openBao(context);
  const keeper = createOpenBaoKeeper(settingsFor(bao));
  const locked = await keeper.lock("11", randomBytes(32));
  const oneKey = (message) => (error) => error.message === message && !("unreachable" in error);
  await assert.rejects(keeper.unlock("12", locked), oneKey("OpenBao answered 400 to decrypt."));
  await assert.rejects(keeper.relock("12", locked), oneKey("OpenBao answered 400 to rewrap."));
  await assert.rejects(keeper.unlock("11", `${locked.slice(0, -4)}AAA=`), oneKey("OpenBao answered 400 to decrypt."));
});

/** globalThis.fetch replaced, until the test ends, by one that keeps each address asked and answers that nothing is there. */
function fetchesTried(context) {
  return routeFetch(context, {}, {
    record: ({ url }) => url,
    otherwise: () => {
      throw new TypeError("fetch failed");
    }
  });
}

test("in staging and production OpenBao is reached only over https (or on this machine): otherwise the server starts and the keeper refuses every home key, saying why", async (context) => {
  const logged = caughtWarnings(context);
  const tried = fetchesTried(context);
  const refusal = "MERCBOT_OPENBAO_URL isn't an https address, so the vault's key keeper refuses every home key in staging and production: give OpenBao's https address.";
  for (const APP_ENV of ["staging", "production"]) {
    const vaultKeeper = openBaoKeeperFrom({ ...ALL, APP_ENV });
    assert.equal(vaultKeeper.name, "openbao", "the keeper is there, so no other keeper locks a home's key meanwhile");
    await assert.rejects(vaultKeeper.lock("11", randomBytes(32)), { message: refusal });
    await assert.rejects(vaultKeeper.unlock("11", "vault:v1:abc"), { message: refusal });
    await assert.rejects(vaultKeeper.relock("11", "vault:v1:abc"), { message: refusal });
    await assert.rejects(vaultKeeper.currentPrefix(), { message: refusal });
  }
  assert.deepEqual(tried, [], "nothing was sent in the clear");
  assert.deepEqual(logged, [refusal, refusal]);

  const signsInAt = async (env) => {
    tried.length = 0;
    const vaultKeeper = openBaoKeeperFrom({ ...ALL, ...env });
    await vaultKeeper.lock("11", randomBytes(32)).catch(() => {});
    return tried;
  };
  assert.deepEqual(await signsInAt({ APP_ENV: "production", MERCBOT_OPENBAO_URL: "https://bao.internal:8200" }), ["https://bao.internal:8200/v1/auth/approle/login"]);
  assert.deepEqual(await signsInAt({ APP_ENV: "production", MERCBOT_OPENBAO_URL: "http://127.0.0.1:8200" }), ["http://127.0.0.1:8200/v1/auth/approle/login"]);
  assert.deepEqual(await signsInAt({ APP_ENV: "development" }), ["http://bao.internal:8200/v1/auth/approle/login"]);
  assert.equal(logged.length, 2, "an https address, this machine's, or development's says nothing");
});

test("an OpenBao address or key name the keeper can't use safely refuses every home key, never repeating the address", async (context) => {
  const logged = caughtWarnings(context);
  const tried = fetchesTried(context);
  const refusals = {
    "https://keeper:pa55word@bao.internal:8200": "MERCBOT_OPENBAO_URL carries a user name or password: the vault's key keeper signs in with AppRole alone, so it refuses every home key until the address is given without them.",
    "https://bao.internal:8200/?to=elsewhere": "MERCBOT_OPENBAO_URL isn't OpenBao's address (https://host[:port]), so the vault's key keeper refuses every home key until it is.",
    "file:///etc/passwd": "MERCBOT_OPENBAO_URL isn't OpenBao's address (https://host[:port]), so the vault's key keeper refuses every home key until it is.",
    "bao.internal:8200": "MERCBOT_OPENBAO_URL isn't OpenBao's address (https://host[:port]), so the vault's key keeper refuses every home key until it is."
  };
  for (const [address, refusal] of Object.entries(refusals)) {
    const vaultKeeper = openBaoKeeperFrom({ ...ALL, APP_ENV: "development", MERCBOT_OPENBAO_URL: address });
    await assert.rejects(vaultKeeper.lock("11", randomBytes(32)), { message: refusal });
  }
  const vaultKeeper = openBaoKeeperFrom({ ...ALL, APP_ENV: "development", MERCBOT_OPENBAO_TRANSIT_KEY: ".." });
  const keyRefusal = "MERCBOT_OPENBAO_TRANSIT_KEY isn't a key name (letters, digits, '.', '_' and '-'), so the vault's key keeper refuses every home key until it is.";
  await assert.rejects(vaultKeeper.lock("11", randomBytes(32)), { message: keyRefusal });
  assert.deepEqual(tried, []);
  assert.deepEqual(logged, [...Object.values(refusals), keyRefusal]);
  assert.ok(logged.every((line) => !line.includes("pa55word")));
});

const noOpenssl = spawnSync("openssl", ["version"]).error ? "these tests make their certificates with openssl, which isn't installed here: covered by `npm test` on a machine with openssl" : false;

/**
 * A private authority and OpenBao's certificate it signed, for 127.0.0.1 alone, and another authority that signed
 * nothing: made with openssl in a folder of the test's own, removed when the test ends.
 */
function authorities(context) {
  const folder = mkdtempSync(join(tmpdir(), "mercbot-openbao-ca-"));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = (name) => join(folder, name);
  const openssl = (...args) => execFileSync("openssl", args, { stdio: "pipe" });
  const ec = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes"];
  for (const name of ["ca", "other"]) {
    openssl("req", "-x509", ...ec, "-keyout", file(`${name}.key`), "-out", file(`${name}.pem`), "-days", "1", "-subj", `/CN=Mercbot test ${name}`);
  }
  openssl("req", ...ec, "-keyout", file("bao.key"), "-out", file("bao.csr"), "-subj", "/CN=openbao");
  writeFileSync(file("bao.ext"), "subjectAltName=IP:127.0.0.1\n");
  openssl("x509", "-req", "-in", file("bao.csr"), "-CA", file("ca.pem"), "-CAkey", file("ca.key"), "-CAcreateserial", "-out", file("bao.pem"),
    "-days", "1", "-extfile", file("bao.ext"));
  const read = (name) => readFileSync(file(name), "utf8");
  return { ca: read("ca.pem"), other: read("other.pem"), tls: { key: read("bao.key"), cert: read("bao.pem") } };
}

/** OpenBao over https, its certificate signed by a private authority, and its keeper in production given `ca` (or none). */
async function behindPrivateAuthority(context, ca = (pems) => pems.ca, address = (bao) => bao.url) {
  const pems = authorities(context);
  const bao = await openBao(context, { tls: pems.tls });
  const given = ca(pems);
  const keeper = openBaoKeeperFrom({
    ...ALL,
    APP_ENV: "production",
    MERCBOT_OPENBAO_URL: address(bao),
    ...(given ? { MERCBOT_OPENBAO_CA_CERTIFICATE: given } : {})
  });
  return { bao, keeper };
}

/** The keeper's own failure, before anything was sent, from TLS refusing OpenBao's certificate with `code`. */
const tlsRefused = (code) => (error) => error.message === "fetch failed" && error.cause?.code === code && error.unreachable === true;

test("given its private authority's certificate, the keeper reaches OpenBao over https signed by that authority", { skip: noOpenssl }, async (context) => {
  const { bao, keeper } = await behindPrivateAuthority(context);
  const key = randomBytes(32);
  assert.deepEqual(await keeper.unlock("11", await keeper.lock("11", key)), key);
  assert.deepEqual([bao.calls.login, bao.calls.encrypt, bao.calls.decrypt], [1, 1, 1]);
});

test("without the authority's certificate, Node's own trust refuses OpenBao's certificate and nothing is sent", { skip: noOpenssl }, async (context) => {
  const { bao, keeper } = await behindPrivateAuthority(context, () => "");
  await assert.rejects(keeper.lock("11", randomBytes(32)), tlsRefused("UNABLE_TO_VERIFY_LEAF_SIGNATURE"));
  assert.equal(bao.calls.login, 0);
});

test("given another authority's certificate, the keeper trusts that one alone and refuses OpenBao's", { skip: noOpenssl }, async (context) => {
  const { bao, keeper } = await behindPrivateAuthority(context, (pems) => pems.other);
  await assert.rejects(keeper.lock("11", randomBytes(32)), tlsRefused("UNABLE_TO_VERIFY_LEAF_SIGNATURE"));
  assert.equal(bao.calls.login, 0);
});

test("OpenBao's certificate must name the address the keeper calls, even signed by its authority", { skip: noOpenssl }, async (context) => {
  const { bao, keeper } = await behindPrivateAuthority(context, undefined, (fake) => fake.url.replace("127.0.0.1", "localhost"));
  await assert.rejects(keeper.lock("11", randomBytes(32)), tlsRefused("ERR_TLS_CERT_ALTNAME_INVALID"));
  assert.equal(bao.calls.login, 0);
});

test("an authority's certificate given on one line, its line breaks written \\n, is read as the certificate", { skip: noOpenssl }, async (context) => {
  const { bao, keeper } = await behindPrivateAuthority(context, (pems) => pems.ca.trim().replaceAll("\n", "\\n"));
  await keeper.lock("11", randomBytes(32));
  assert.equal(bao.calls.encrypt, 1);
});

test("an authority's certificate that isn't a PEM certificate refuses every home key, never repeating it", async (context) => {
  const logged = caughtWarnings(context);
  const tried = fetchesTried(context);
  const refusal = "MERCBOT_OPENBAO_CA_CERTIFICATE isn't a PEM certificate (-----BEGIN CERTIFICATE----- …), so the vault's key keeper refuses every home key until it is.";
  const given = [
    "s3cr3t-not-a-certificate",
    "-----BEGIN CERTIFICATE-----\nczNjcjN0LW5vdC1kZXI=\n-----END CERTIFICATE-----",
    "-----BEGIN PRIVATE KEY-----\nczNjcjN0LXByaXZhdGUta2V5\n-----END PRIVATE KEY-----"
  ];
  for (const value of given) {
    const vaultKeeper = openBaoKeeperFrom({ ...ALL, APP_ENV: "development", MERCBOT_OPENBAO_CA_CERTIFICATE: value });
    await assert.rejects(vaultKeeper.lock("11", randomBytes(32)), { message: refusal });
  }
  assert.deepEqual(tried, []);
  assert.deepEqual(logged, given.map(() => refusal));
  assert.ok(logged.every((line) => !line.includes("s3cr3t") && !line.includes("czNjcjN0")));
});

// One connection pool and one set of the account feature's handles for the file's Vault tests, opened by the first of
// them and closed after every test's own cleanup has run; each test makes its own owner and home.
let shared = null;
after(async () => {
  if (!shared) return;
  const { stop, knex } = await shared;
  await stop();
  await knex.destroy();
});
function vaultHandles() {
  shared ??= (async () => {
    const knex = await connectTestDatabase();
    const stops = [];
    const { features } = await ownedHandles(knex, { after: (work) => stops.push(work) }, { "mercbot.account": ACCOUNT_OWNS });
    return { knex, features, stop: async () => { while (stops.length) await stops.pop()(); } };
  })();
  return shared;
}

/** A home with its owner and a Vault built on the keeper given (null: Mercbot's own). */
async function vaultOn(context) {
  const { knex, features } = await vaultHandles();
  const cleanup = cleanupStack(context);
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [owner] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `kk-${stamp}`, email: `kk-${stamp}@example.com`, username: `kk${stamp}`, display_name: "Ola" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: owner.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `kk-${stamp}`, name: `Keeper ${stamp}`, owner_user_id: owner.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: owner.id, role_sid: "owner", status: "active" });
  const { resources, systemContext } = features["mercbot.account"];
  const env = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
  const account = (keeper) => {
    const vaultKeys = createVaultKeys({ resources, keeper, localKeeper: createLocalKeeper(env), env, systemContext });
    return { vaultKeys, account: createAccountService({ resources, env, copyRunners: null, vaultKeys }) };
  };
  const ownerOptions = memberOptions({ userId: String(owner.id), homeId: String(home.id), role: "owner", permissions: ["workspace.settings.update"] });
  return { knex, cleanup, env, owner, home, account, ownerOptions };
}

test("the Vault works end to end on OpenBao: a home's key moves there and its values keep opening", async (context) => {
  const bao = await openBao(context);
  const { knex, home, account: build, ownerOptions } = await vaultOn(context);
  const { item } = await build(null).account.addVaultItem({ kind: "secret", data: { name: "Office Wi-Fi", value: "Purple-Llama-9" } }, ownerOptions);
  const keeper = createOpenBaoKeeper(settingsFor(bao));
  const onBao = build(keeper);
  assert.equal(await onBao.vaultKeys.rewrap(), 1);
  assert.deepEqual(await knex("vault_home_keys").where({ workspace_id: home.id }).pluck("keeper"), ["openbao"]);
  assert.deepEqual((await build(keeper).account.revealVaultItem(item.id, ownerOptions)).values, { value: "Purple-Llama-9", notes: "" });
  assert.equal(bao.calls.encrypt, 1);

  // OpenBao's own key rotated: the upkeep locks the home key again under the newest version, which OpenBao does without
  // handing the key out, and the value keeps opening.
  bao.rotate();
  assert.equal(await build(keeper).vaultKeys.relock(), 1);
  assert.match(await knex("vault_home_keys").where({ workspace_id: home.id }).first("locked_key").then((row) => row.locked_key), /^vault:v2:/u);
  // Two decrypts in all: the move's check that its lock opens back to the key, and opening the value.
  assert.deepEqual([bao.calls.rewrap, bao.calls.decrypt], [1, 2]);
  assert.equal(await build(keeper).vaultKeys.relock(), 0, "a second upkeep finds nothing to lock again");
  assert.deepEqual((await build(keeper).account.revealVaultItem(item.id, ownerOptions)).values, { value: "Purple-Llama-9", notes: "" });
});

/** `count` more homes of `ownerId`, each with a key Mercbot's own keeper locked (under `env`'s key); gone with the test. */
async function homesWithLocalKeys(knex, cleanup, ownerId, env, count) {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const { rows } = await knex.raw(
    "insert into workspaces (slug, name, owner_user_id, is_personal) select ? || g, ? || g, ?, false from generate_series(1, ?) g returning id",
    [`kk-m-${stamp}-`, `More ${stamp} `, ownerId, count]
  );
  const ids = rows.map((row) => row.id);
  cleanup.after(() => knex("workspaces").whereIn("id", ids).del());
  const local = createLocalKeeper(env);
  const keys = await Promise.all(ids.map(async (id) => ({ workspace_id: id, keeper: "local", locked_key: await local.lock(String(id), randomBytes(32)) })));
  await knex("vault_home_keys").insert(keys);
}

/**
 * What Mercbot's hourly upkeep asks OpenBao, call by call (each request, refused or not), with `homes` homes whose keys
 * Mercbot's own keeper locked, on a stand-in and homes of its own (a subtest's, gone after it): `refusing`, while
 * OpenBao refuses every transit call; otherwise the upkeep that moves the keys, the one after a rotation, and a quiet one.
 */
async function upkeepAsks(context, homes, { refusing = false } = {}) {
  const answers = {};
  await context.test(`${homes} homes`, async (subtest) => {
    caughtWarnings(subtest);
    const time = clock();
    const bao = await openBao(subtest, { now: time.now });
    const { knex, cleanup, env, owner, account } = await vaultOn(subtest);
    await homesWithLocalKeys(knex, cleanup, owner.id, env, homes);
    let asked = {};
    const counted = (address, init) => {
      const parts = new URL(address).pathname.split("/");
      const call = parts.at(-2) === "approle" ? "login" : parts.at(-2) === "token" ? "renew" : parts.at(-2);
      asked[call] = (asked[call] || 0) + 1;
      return fetch(address, init);
    };
    const { vaultKeys } = account(createOpenBaoKeeper(settingsFor(bao), { fetch: counted, now: time.now }));
    const upkeep = async () => {
      asked = {};
      const moved = await vaultKeys.rewrap();
      const relocked = await vaultKeys.relock().catch(() => "refused");
      return { moved, relocked, asked };
    };
    if (refusing) {
      bao.refuseTransit();
      answers.refusing = await upkeep();
      return;
    }
    answers.moving = await upkeep();
    bao.rotate();
    time.pass(60 * 60 * 1000);
    answers.rotated = await upkeep();
    time.pass(60 * 60 * 1000);
    answers.quiet = await upkeep();
  });
  return answers;
}

test("the upkeep asks OpenBao the same for each home at 10 homes as at 150: two calls to move its key, one to lock it again, its newest version once an upkeep", async (context) => {
  const expected = (homes) => ({
    moving: { moved: homes, relocked: 0, asked: { login: 1, encrypt: homes, decrypt: homes, keys: 1 } },
    // An hour on, the token has run out (its lease is an hour), so each upkeep signs in once.
    rotated: { moved: 0, relocked: homes, asked: { login: 1, keys: 1, rewrap: homes } },
    quiet: { moved: 0, relocked: 0, asked: { login: 1, keys: 1 } }
  });
  assert.deepEqual(await upkeepAsks(context, 10), expected(10));
  assert.deepEqual(await upkeepAsks(context, 150), expected(150));
});

test("while OpenBao refuses the keeper, an upkeep with 10 or 150 keys to move signs in twice and stops at the first key, its failure marked unreachable", async (context) => {
  // Mercbot's upkeep stops its walk at a keeper's own failure (error.unreachable, openBaoKeeper.js), so a refusing
  // OpenBao is asked as often for 150 homes as for 10.
  const expected = () => ({ refusing: { moved: 0, relocked: 0, asked: { login: 2, encrypt: 2, keys: 1 } } });
  assert.deepEqual(await upkeepAsks(context, 10, { refusing: true }), expected(10));
  assert.deepEqual(await upkeepAsks(context, 150, { refusing: true }), expected(150));
});
