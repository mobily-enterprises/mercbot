import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test, { after, before, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import knexLib from "knex";
import { AI_KINDS } from "../../packages/account/src/server/providers/index.js";
import { serverPage } from "../../packages/account/src/server/serverPage.js";
import { createServer } from "../../server.js";
import { freePort } from "../support/freePort.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { testDatabaseConfig } from "../support/testDatabase.mjs";
import { testServerEnv, withoutOutsideSettings } from "../support/testEnv.mjs";
import { withinOrFail } from "../support/within.mjs";

// A person's own copy (D-81), started as Mercbot starts (bin/server.js) on this computer's
// loopback: it makes its key and its one person, opens with the key, and refuses every request, websocket included,
// that breaks a rule. JSKIT's inject() skips the server the gate is on, so every request here is a real one.

const EMAIL = "you@mercbot.localhost";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// The longest a copy may take from its start to listening: a hang's bound, under the runner's 10 seconds a hook or test
// may take (test-time-bounds.json), so a copy that stalls fails with what it said rather than the runner's time-out.
const LISTEN_MS = 8_000;

/**
 * The copy, started by bin/server.js on a free loopback port, with `env`; answers its port and a stop that drains it
 * (SIGTERM) and waits for it to exit.
 */
async function startCopy(env) {
  const port = await freePort();
  // It loads .env as Mercbot starts: every setting there but the database's connection is set empty first, so the copy
  // takes no outside service's key from it. Then the copy's own settings go on top, those .env names too (PORT,
  // APP_PUBLIC_URL), which the emptying would otherwise leave empty: a copy on .env's port and address. It logs at info,
  // whatever the test's LOG_LEVEL, as its "Server listening at" line is how this knows it started.
  const own = { ...env };
  withoutOutsideSettings(own, path.join(ROOT, ".env"));
  Object.assign(own, env, { PORT: String(port), APP_PUBLIC_URL: `http://127.0.0.1:${port}`, LOG_LEVEL: "info" });
  // Started as Mercbot starts, not as one of this run's test files.
  delete own.NODE_TEST_CONTEXT;
  const copy = spawn(process.execPath, ["bin/server.js"], {
    cwd: ROOT,
    env: own,
    stdio: ["ignore", "pipe", "pipe"]
  });
  const exited = new Promise((resolve) => copy.once("exit", resolve));
  let output = "";
  const listening = new Promise((resolve, reject) => {
    for (const stream of [copy.stdout, copy.stderr]) {
      stream.on("data", (chunk) => {
        output = `${output}${chunk}`.slice(-20000);
        if (output.includes("Server listening at")) resolve();
      });
    }
    exited.then((code) => reject(new Error(`The copy stopped (${code}) before it listened:\n${output.slice(-3000)}`)));
  });
  // A copy that stalls without exiting ends the test here, with what it said, rather than at the run's time limit.
  try {
    await withinOrFail(listening, () => `The copy didn't listen within ${LISTEN_MS / 1000} seconds:\n${output.slice(-3000)}`, LISTEN_MS);
  } catch (error) {
    if (copy.exitCode === null) copy.kill("SIGKILL");
    await exited;
    throw error;
  }
  return {
    port,
    async stop() {
      if (copy.exitCode === null) copy.kill("SIGTERM");
      assert.equal(await exited, 0, "the copy drains and exits");
    }
  };
}

/** One request: its status, headers and body. An upgrade answered with anything but 101 comes back as a response. */
function send(port, { method = "GET", url = "/", headers = {}, upgrade = false, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, ...headers } });
    request.once("error", reject);
    request.once("upgrade", (response, socket) => {
      socket.destroy();
      resolve({ status: response.statusCode, headers: response.headers, body: "" });
    });
    request.once("response", (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => (body += chunk));
      response.once("end", () => resolve({ status: response.statusCode, headers: response.headers, body }));
    });
    if (upgrade) request.setHeader("connection", "Upgrade").setHeader("upgrade", "websocket");
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const cookiesOf = (response) => Object.fromEntries((response.headers["set-cookie"] || []).map((line) => line.split(";")[0].split("=")));
const cookieHeader = (cookies) => Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join("; ");
const websocket = (port, url, headers) => send(port, {
  url,
  upgrade: true,
  headers: { origin: `http://127.0.0.1:${port}`, "sec-websocket-key": randomBytes(16).toString("base64"), "sec-websocket-version": "13", ...headers }
});

// One copy, started once for every test here as Mercbot starts it, on the settings resolveRuntimeEnv would give it with
// only what this copy needs (testServerEnv). Mercbot doesn't start without its kinds of AI (D-72); nothing here reaches
// them. The tests run in turn: the first start's checks first, the new key's restart last.
const sharedCleanups = [];
const shared = { after: (work) => sharedCleanups.push(work) };
let knex;
let env;
let dataDir;
let copy;
let key;
let registered;

/**
 * Tells of each server registering for bot computers (its mercbot_servers row written), by its address: a trigger of
 * this file's own database copy, dropped after. `registered(url)` waits for the row of that address, however soon after
 * the trigger it was written.
 */
async function registrations() {
  await knex.raw(`create or replace function test_server_registered() returns trigger language plpgsql as $$
    begin perform pg_notify('test_server_registered', new.url); return new; end $$`);
  await knex.raw("create trigger test_server_registered after insert or update on mercbot_servers for each row execute function test_server_registered()");
  const connection = await knex.client.acquireConnection();
  const seen = new Set();
  const waiting = new Map();
  connection.on("notification", ({ channel, payload }) => {
    if (channel !== "test_server_registered") return;
    seen.add(payload);
    waiting.get(payload)?.();
  });
  await connection.query("listen test_server_registered");
  shared.after(async () => {
    await connection.query("unlisten test_server_registered");
    await knex.client.releaseConnection(connection);
    await knex.raw("drop trigger if exists test_server_registered on mercbot_servers");
    await knex.raw("drop function if exists test_server_registered()");
  });
  return (url) => (seen.has(url) ? Promise.resolve() : new Promise((resolve) => waiting.set(url, resolve)));
}

/** A refusal's page, as the copy's gate answers it (gate.js page). */
const refusalPage = (text) => serverPage({ title: "Mercbot", body: `<p>${text}</p>` });
const OPEN_IT = refusalPage("To open Mercbot, run <code>mercbot open</code> in a terminal on this computer.");

before(async () => {
  dataDir = await tempFolder(shared, "mercbot-single-user-");
  knex = knexLib(await testDatabaseConfig());
  shared.after(() => knex.destroy());
  registered = await registrations();
  env = testServerEnv({
    APP_ENV: "test",
    NODE_ENV: "test",
    AUTH_LOCAL_SESSION_SECRET: "single-user-test-only-session-secret",
    DB_CLIENT: "pg",
    SERVER_SURFACE: "all",
    PORT: "0",
    MERCBOT_DATA_DIR: dataDir,
    HOST: "127.0.0.1"
  });
  for (const kind of Object.values(AI_KINDS)) Object.assign(env, { [kind.providerSetting]: Object.keys(kind.types)[0], [kind.keySetting]: "no-ai-in-this-test" });
  copy = await startCopy(env);
  shared.after(() => copy.stop());
  key = (await readFile(path.join(dataDir, "mercbot.key"), "utf8")).trim();
});
after(async () => {
  while (sharedCleanups.length) await sharedCleanups.pop()();
});

// The file's tests share the copy's one person, and JSKIT lets an account sign in 10 times in 15 minutes, counted in
// the database every server shares: each test starts with none counted, so no test's sign-ins refuse another's.
beforeEach(() => knex("http_rate_limits").del());

/** `mercbot open` and the session it gives: every cookie it set, and the signed-in session's answer. */
async function opened() {
  const cookies = cookiesOf(await send(copy.port, { url: `/open?key=${key}` }));
  const session = await send(copy.port, { url: "/api/session", headers: { cookie: cookieHeader(cookies) } });
  Object.assign(cookies, cookiesOf(session));
  return { cookies, signedIn: JSON.parse(session.body) };
}

/** A home of the test's own for the copy's one person, as its owner. */
async function ownHome() {
  const user = await knex("users").where({ email: EMAIL }).first();
  const [home] = await knex("workspaces")
    .insert({ slug: `own-copy-${randomBytes(6).toString("hex")}`, name: "Own copy", owner_user_id: user.id, is_personal: false })
    .returning(["id", "slug"]);
  await knex("workspace_memberships").insert({ workspace_id: home.id, user_id: user.id, role_sid: "owner", status: "active" });
  return home;
}

test("anywhere but loopback, a copy doesn't start, before anything of it runs", async () => {
  for (const HOST of ["0.0.0.0", "::", "192.168.1.5"]) {
    await assert.rejects(createServer({ runtimeEnv: { ...env, HOST } }), /listens on this computer only: set HOST to 127\.0\.0\.1 or ::1/u, HOST);
  }
});

test("its first start makes the key, for the person alone, and the one person, and records no use of anything", async () => {
  assert.match(key, /^[0-9a-f]{64}$/u);
  assert.equal((await stat(path.join(dataDir, "mercbot.key"))).mode & 0o777, 0o600);
  assert.equal(Number((await knex("auth_local_users").where({ email: EMAIL }).count({ n: "*" }).first()).n), 1, "the person is made on the first start");
  for (const table of ["usage_events", "usage_daily", "usage_monthly"]) {
    assert.equal(Number((await knex(table).count({ n: "*" }).first()).n), 0, table);
  }
});

test("once it listens, it registers for bot computers at its address", async () => {
  // Its features start their work once it listens (Fastify's onListen): its row is written then, and waited for.
  const url = `http://127.0.0.1:${copy.port}`;
  await registered(url);
  assert.deepEqual(await knex("mercbot_servers").where({ url }).pluck("url"), [url], "the server registers for bot computers once it listens");
});

test("without the key's cookie, with another key or the key in other letters, it answers the page saying to run mercbot open", async () => {
  for (const headers of [{}, { cookie: `mercbot_key=${randomBytes(32).toString("hex")}` }, { cookie: `mercbot_key=${key.toUpperCase()}` }]) {
    const refused = await send(copy.port, { url: "/api/session", headers });
    assert.equal(refused.status, 401, JSON.stringify(headers));
    assert.equal(refused.body, OPEN_IT);
    assert.equal(refused.headers["cache-control"], "no-store");
  }
});

test("/open with any key but its own is refused, with no cookie", async () => {
  for (const given of [key.toUpperCase(), randomBytes(32).toString("hex")]) {
    const refused = await send(copy.port, { url: `/open?key=${given}` });
    assert.equal(refused.status, 401);
    assert.equal(refused.headers["set-cookie"], undefined, "a wrong key gets no cookie");
  }
});

test("another Host for this computer (DNS rebinding) is refused, with the key too", async () => {
  const { port } = copy;
  assert.equal((await send(port, { url: `/open?key=${key}`, headers: { host: `evil.example:${port}` } })).status, 421);
  assert.equal((await send(port, { url: "/api/health", headers: { host: `evil.example:${port}` } })).status, 421);
});

test("the health check says only that it's up, and a page's sealed frame answers for itself without the key", async () => {
  assert.deepEqual(JSON.parse((await send(copy.port, { url: "/api/health" })).body), { ok: true, app: "account-app" });
  // A page's sealed frame sends no cookie; its signed address answers for itself (here: no such page).
  const frame = await send(copy.port, { url: "/api/pages/no-such-token/plan.html" });
  assert.equal(frame.status, 404);
  assert.doesNotMatch(frame.body, /mercbot open/u);
});

test("mercbot open gives the key's cookie, HttpOnly and SameSite=Strict, JSKIT's session with it, and a page that leaves the key's address", async () => {
  const answer = await send(copy.port, { url: `/open?key=${key}` });
  assert.equal(answer.status, 200);
  assert.match(answer.body, /<meta http-equiv="refresh" content="0;url=\/">/u);
  const keyCookie = answer.headers["set-cookie"].find((line) => line.startsWith("mercbot_key="));
  assert.match(keyCookie, /HttpOnly/u);
  assert.match(keyCookie, /SameSite=Strict/u);
  assert.match(keyCookie, /Path=\//u);
  const cookies = cookiesOf(answer);
  assert.equal(cookies.mercbot_key, key);
  assert.deepEqual(Object.keys(cookies).sort(), ["jskit_local_access_token", "jskit_local_refresh_token", "mercbot_key"], "JSKIT's session cookies come with it");
  const session = await send(copy.port, { url: "/api/session", headers: { cookie: cookieHeader(cookies) } });
  assert.equal(session.status, 200);
  assert.deepEqual([JSON.parse(session.body).authenticated, JSON.parse(session.body).email], [true, EMAIL]);
});

test("its files are kept in the data folder, so a new release finds them", async () => {
  const { cookies } = await opened();
  const home = await ownHome();
  const files = await send(copy.port, { url: `/api/w/${home.slug}/files?folder=%2Ffiles%2Fshared`, headers: { cookie: cookieHeader(cookies) } });
  assert.equal(files.status, 200, files.body);
  assert.ok((await stat(path.join(dataDir, "files"))).isDirectory(), "the files are in <MERCBOT_DATA_DIR>/files");
});

test("its home's work is never paused: Spending shows this month's cost with nothing to act on", async () => {
  // D-73, D-81.
  const { cookies } = await opened();
  const home = await ownHome();
  const usage = await send(copy.port, { url: `/api/w/${home.slug}/usage`, headers: { cookie: cookieHeader(cookies) } });
  assert.equal(usage.status, 200, usage.body);
  const summary = JSON.parse(usage.body);
  assert.deepEqual([summary.scope, summary.monthNano, summary.note, summary.attention, summary.action], ["home", 0, null, false, null]);
});

test("a change goes through only from Mercbot's own page, with JSKIT's CSRF token", async () => {
  const { cookies, signedIn } = await opened();
  const { port } = copy;
  const change = (headers) => send(port, {
    method: "POST",
    url: "/api/bridge/link/check",
    body: {},
    headers: { cookie: cookieHeader(cookies), "content-type": "application/json", "csrf-token": signedIn.csrfToken, ...headers }
  });
  for (const origin of [undefined, "http://evil.example", `http://localhost:${port}`, "null"]) {
    assert.equal((await change(origin ? { origin } : {})).status, 403, String(origin));
  }
  const sent = await change({ origin: `http://127.0.0.1:${port}` });
  assert.equal(sent.status, 200, sent.body);
  assert.equal((await change({ origin: `http://127.0.0.1:${port}`, "csrf-token": "wrong" })).status, 403, "JSKIT's CSRF check stays");
});

test("sign-in, registration, sign-out and invitations aren't there", async () => {
  const { cookies } = await opened();
  for (const [method, url] of [["POST", "/api/login"], ["POST", "/api/register"], ["POST", "/api/logout"], ["POST", "/api/password/forgot"]]) {
    const absent = await send(copy.port, { method, url, headers: { cookie: cookieHeader(cookies), origin: `http://127.0.0.1:${copy.port}` } });
    assert.equal(absent.status, 404, url);
    assert.equal(absent.body, refusalPage("Your own copy of Mercbot has no sign-in, accounts, members or invitations."));
  }
});

test("a websocket without the key's cookie, or from another page, is refused before anything sees it; with both, the live screen's own check answers", async () => {
  const { port } = copy;
  for (const url of ["/socket.io/?EIO=4&transport=websocket", "/api/computer-vnc?ticket=none"]) {
    for (const headers of [{}, { cookie: `mercbot_key=${key.toUpperCase()}` }]) {
      const refused = await websocket(port, url, headers);
      assert.equal(refused.status, 401, url);
      assert.match(refused.body, /To open Mercbot, run <code>mercbot open<\/code>/u);
    }
    assert.equal((await websocket(port, url, { cookie: `mercbot_key=${key}`, origin: "http://evil.example" })).status, 403, url);
  }
  const screen = await websocket(port, "/api/computer-vnc?ticket=none", { cookie: `mercbot_key=${key}` });
  assert.deepEqual([screen.status, screen.body, screen.headers["content-type"]], [403, "", undefined], "the live screen's own refusal");
});

test("a session that ran out: the key's cookie alone signs the person in again, for that very request, with new session cookies", async () => {
  const again = await send(copy.port, { url: "/api/session", headers: { cookie: `mercbot_key=${key}` } });
  assert.equal(JSON.parse(again.body).authenticated, true);
  assert.deepEqual(Object.keys(cookiesOf(again)).sort(), ["_csrf", "jskit_local_access_token", "jskit_local_refresh_token"], "with new session cookies and CSRF secret");

  // That session ended on the server (revoked, or past its time) while the browser kept its refresh cookie: the request
  // has a session cookie but no session, and the key's cookie signs the person in again all the same.
  const { jskit_local_refresh_token: refresh } = cookiesOf(again);
  await knex("auth_local_sessions").whereNull("revoked_at").update({ revoked_at: new Date() });
  const ended = await send(copy.port, { url: "/api/session", headers: { cookie: cookieHeader({ mercbot_key: key, jskit_local_refresh_token: refresh }) } });
  assert.equal(JSON.parse(ended.body).authenticated, true, "a session ended on the server");
  assert.notEqual(cookiesOf(ended).jskit_local_refresh_token, refresh, "with a new session");
});

test("requests sent together with the key's cookie alone sign the person in once: one session for all of them", async () => {
  const sessionsNow = async () => Number((await knex("auth_local_sessions").count({ n: "*" }).first()).n);
  const sessionsBefore = await sessionsNow();
  const together = await Promise.all(Array.from({ length: 5 }, () => send(copy.port, { url: "/api/session", headers: { cookie: `mercbot_key=${key}` } })));
  assert.ok(together.every((answer) => JSON.parse(answer.body).authenticated === true), "each is signed in");
  assert.equal(new Set(together.map((answer) => cookiesOf(answer).jskit_local_refresh_token)).size, 1, "all with the same session");
  assert.equal(await sessionsNow() - sessionsBefore, 1, "one session made for the five requests");
});

test("Vibe64's Preview opens the copy with its key as its one person, refuses anyone else, and closes it again", async () => {
  // tools/preview-identity, given the copy's data folder.
  const preview = async (operation, email) => {
    const command = spawn(process.execPath, ["tools/preview-identity", dataDir], { cwd: ROOT, stdio: ["pipe", "pipe", "inherit"] });
    command.stdin.end(JSON.stringify({
      protocol: "vibe64.preview-identity.command.v1",
      requestId: `single-user-${operation}`,
      operation,
      ...(email ? { subject: { kind: "selector", selector: { type: "email", value: email } } } : {}),
      target: { origin: `http://127.0.0.1:${copy.port}` }
    }));
    let text = "";
    for await (const chunk of command.stdout) text += chunk;
    return JSON.parse(text);
  };
  const previewed = await preview("login-as", EMAIL);
  assert.deepEqual([previewed.ok, previewed.signedOut, previewed.identity?.email], [true, false, EMAIL], JSON.stringify(previewed));
  const previewCookies = Object.fromEntries(previewed.setCookie.map((line) => line.split(";")[0].split("=")));
  assert.equal(previewCookies.mercbot_key, key);
  assert.equal(JSON.parse((await send(copy.port, { url: "/api/session", headers: { cookie: cookieHeader(previewCookies) } })).body).authenticated, true);
  assert.equal((await preview("login-as", "someone@example.com")).code, "mercbot_one_person");
  const closed = await preview("logout");
  assert.deepEqual([closed.ok, closed.signedOut, closed.setCookie], [true, true, ["mercbot_key=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict"]]);
});

test("off (as a copy built on Mercbot that serves many people starts it), the same settings on any address make a server with no gate", async () => {
  const ungated = await createServer({ runtimeEnv: { ...env, HOST: "0.0.0.0" }, gate: false });
  try {
    await ungated.listen({ host: "127.0.0.1", port: 0 });
    const answer = await send(ungated.server.address().port, { url: "/api/session" });
    assert.deepEqual([answer.status, JSON.parse(answer.body).authenticated], [200, false], "no key asked for");
  } finally {
    await ungated.close();
  }
});

// Last: it restarts the copy.
test("mercbot new-key and a restart: the old key opens nothing, its sessions are over, the new key opens, still one person", async () => {
  const { cookies } = await opened();
  const person = await knex("auth_local_users").where({ email: EMAIL }).first();
  await copy.stop();
  const newKey = randomBytes(32).toString("hex");
  await writeFile(path.join(dataDir, "mercbot.key"), `${newKey}\n`, { mode: 0o600 });
  copy = await startCopy(env);
  const { port } = copy;
  assert.equal((await send(port, { url: "/api/session", headers: { cookie: cookieHeader(cookies) } })).status, 401);
  assert.equal((await send(port, { url: `/open?key=${key}` })).status, 401);
  const live = await knex("auth_local_sessions").where({ user_id: person.id }).whereNull("revoked_at");
  assert.deepEqual(live, [], "every session signed in with the old key ended");
  const reopened = await send(port, { url: `/open?key=${newKey}`, headers: { cookie: cookieHeader(cookies) } });
  assert.equal(reopened.status, 200);
  const now = { ...cookies, ...cookiesOf(reopened) };
  assert.equal(JSON.parse((await send(port, { url: "/api/session", headers: { cookie: cookieHeader(now) } })).body).authenticated, true);
  assert.equal(await knex("auth_local_users").where({ email: EMAIL }).count({ n: "*" }).first().then((row) => Number(row.n)), 1, "still one person");
});
