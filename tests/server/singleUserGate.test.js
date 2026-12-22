import assert from "node:assert/strict";
import crypto, { randomBytes } from "node:crypto";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import test from "node:test";
import Fastify from "fastify";
import { buildLoggerOptions } from "../../server/lib/loggerOptions.js";
import { checkSingleUserHost, cookieOf, refusalOf, singleUserServer } from "../../packages/single-user/src/server/gate.js";
import { keyFile, keyMatches, loadKey } from "../../packages/single-user/src/server/key.js";
import { within } from "../support/within.mjs";

// A person's own copy (D-81): every request passes the gate before anything else sees it. Each rule, broken.
const key = randomBytes(32).toString("hex");
const copy = { key, port: 3001 };
const OWN = "127.0.0.1:3001";
const request = ({ method = "GET", url = "/", host = OWN, cookie = `mercbot_key=${key}`, origin } = {}) => ({
  method,
  url,
  headers: { ...(host === null ? {} : { host }), ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) }
});
const refused = (options, upgrade = false) => refusalOf(copy, request(options), upgrade)?.status ?? null;

test("only this computer's own address, on the server's own port, is answered", () => {
  for (const host of ["127.0.0.1:3001", "localhost:3001", "[::1]:3001", "LOCALHOST:3001"]) assert.equal(refused({ host }), null, host);
  for (const host of ["evil.example:3001", "evil.example", "127.0.0.1:3002", "127.0.0.1", "localhost", "localhost.evil.example:3001", "127.0.0.2:3001", "[::2]:3001", "", null]) {
    assert.equal(refused({ host }), 421, String(host));
  }
  // Another site's name for this computer is refused before the key is even looked at, the routes that prove
  // themselves included.
  assert.equal(refused({ host: "evil.example:3001", url: "/api/health", cookie: "" }), 421);
  assert.equal(refusalOf({ key, port: 80 }, request({ host: "localhost" }), false), null);
});

test("without the key's cookie, or with any other key, it says to run mercbot open in a terminal on this computer", () => {
  for (const cookie of ["", `mercbot_key=${randomBytes(32).toString("hex")}`, `mercbot_key=${key.toUpperCase()}`, `mercbot_key=${key.slice(1)}`,
    `other=${key}`, `mercbot_keys=${key}`, `mercbot_key=${key}x`]) {
    assert.equal(refused({ cookie }), 401, cookie);
    assert.equal(refused({ url: "/api/session", cookie }), 401, cookie);
  }
  assert.equal(refused({ cookie: `a=1; mercbot_key=${key}; b=2` }), null);
  const refusal = refusalOf(copy, request({ cookie: "" }), false);
  assert.equal(refusal.text, "To open Mercbot, run mercbot open in a terminal on this computer.");
});

test("/open takes the key itself, exactly", () => {
  assert.equal(refused({ url: `/open?key=${key}`, cookie: "" }), null);
  for (const given of [key.toUpperCase(), randomBytes(32).toString("hex"), "", key.slice(0, 63), `${key} `]) {
    assert.equal(refused({ url: `/open?key=${encodeURIComponent(given)}`, cookie: "" }), 401, given);
  }
  assert.equal(refused({ url: "/open", cookie: "" }), 401);
  assert.equal(refused({ url: "/open?key=", cookie: `mercbot_key=${key}` }), 401, "the cookie doesn't stand in for the key here");
});

test("a change or a websocket comes from Mercbot's own page, and with the key", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(refused({ method, url: "/api/w/you/vault", origin: `http://${OWN}` }), null, method);
    assert.equal(refused({ method, url: "/api/w/you/vault" }), 403, `${method} without an Origin`);
    assert.equal(refused({ method, url: "/api/w/you/vault", origin: "http://evil.example" }), 403, method);
    assert.equal(refused({ method, url: "/api/w/you/vault", origin: "http://localhost:3001" }), 403, `${method} from the other loopback name`);
    assert.equal(refused({ method, url: "/api/w/you/vault", origin: "null" }), 403, `${method} from a file`);
  }
  const socket = "/socket.io/?EIO=4&transport=websocket";
  assert.equal(refused({ url: socket, origin: `http://${OWN}` }, true), null);
  assert.equal(refused({ url: socket, origin: `http://${OWN}`, cookie: "" }, true), 401, "a websocket without the cookie");
  assert.equal(refused({ url: socket, origin: "http://evil.example" }, true), 403, "a websocket from another page");
  assert.equal(refused({ url: socket }, true), 403);
  assert.equal(refused({ url: "/api/computer-vnc?bot=1", origin: `http://${OWN}`, cookie: `mercbot_key=${key.toUpperCase()}` }, true), 401);
});

test("routes that prove themselves pass without the key; nothing else that looks like them does", () => {
  for (const [method, url, upgrade] of [
    ["GET", "/api/health", false],
    ["POST", "/api/internal/computer", false],
    ["GET", `/api/computer-cdp/${key}/devtools/browser/x`, true],
    ["POST", "/api/files/drive-token", false],
    ["GET", "/api/pages/frame-token/plan.html", false],
    ["GET", "/api/connections/callback?code=c&state=s", false],
    ["GET", "/api/connections/github/installed?installation_id=1&setup_action=install", false]
  ]) {
    assert.equal(refused({ method, url, cookie: "" }, upgrade), null, url);
  }
  for (const url of ["/api/healthz", "/api/internal/computers", "/api/files/drive-tokens", "/api/pages", "/api/public/pages/link-token/plan.html", "/api/connections/callbacks", "/api/public/sign-in/callback", "/api/connections/github/installed/x"]) {
    assert.equal(refused({ url, cookie: "" }), 401, url);
  }
  // A request from outside, such as another service's webhook, carries no Origin and no key: it's refused, and only
  // Mercbot's own page with the key passes (D-81).
  const hook = "/api/hooks/anything";
  assert.equal(refused({ method: "POST", url: hook, cookie: "" }), 403, "a request from outside");
  assert.equal(refused({ method: "POST", url: hook, cookie: "", origin: `http://${OWN}` }), 401, "from Mercbot's page, without the key");
  assert.equal(refused({ method: "POST", url: hook, origin: `http://${OWN}` }), null, "from Mercbot's page, with the key");
});

test("a draft screen's picture page passes without the key, to its ticket's check; nothing else of a home's pages does", () => {
  // The server's own browser opens it (D-334), with no cookie yet: its one-time ticket proves it (pictureTickets.js).
  assert.equal(refused({ url: "/w/home/apps/notes/main?version=draft&in=picture&draft=7&ticket=t", cookie: "" }), null);
  for (const url of ["/w/home/apps/notes/main?version=draft", "/w/home/apps/notes/main?in=pictures", "/w/home/apps/notes/main#in=picture", "/api/w/home/apps?in=picture"]) {
    assert.equal(refused({ url, cookie: "" }), 401, url);
  }
});

test("there's no sign-in, registration, sign-out, password, members or invitations to reach", () => {
  const own = `http://${OWN}`;
  for (const [method, url] of [
    ["POST", "/api/login"], ["POST", "/api/login/otp/request"], ["POST", "/api/register"], ["POST", "/api/register/confirm"],
    ["POST", "/api/logout"], ["POST", "/api/password/forgot"], ["POST", "/api/password/reset"], ["GET", "/api/oauth/google/start"],
    ["POST", "/api/oauth/complete"], ["POST", "/api/dev-auth/login-as"], ["POST", "/api/settings/security/change-password"],
    ["POST", "/api/settings/security/logout-others"], ["GET", "/api/workspace/invitations/pending"],
    ["POST", "/api/workspace/invitations/redeem"], ["GET", "/api/w/home/invites"], ["POST", "/api/w/home/invites"],
    ["DELETE", "/api/w/home/invites/4"], ["PATCH", "/api/w/home/members/5/role"], ["DELETE", "/api/w/home/members/5"],
    // The invitations read a page at a time, as homesApi.js reads them.
    ["GET", "/api/w/home/invites?limit=100"], ["GET", "/api/w/home/invites?limit=100&cursor=c2"]
  ]) {
    assert.equal(refused({ method, url, origin: own }), 404, `${method} ${url}`);
  }
  // Without the key they get only the page that says to open Mercbot.
  assert.equal(refused({ method: "POST", url: "/api/login", origin: own, cookie: "" }), 401);
  // Who's in the home (just the person) and the session still answer, and the people read a page at a time too, as a
  // group's Add a person reads them (homesApi.js).
  for (const url of ["/api/w/home/members", "/api/w/home/members?limit=100", "/api/w/home/members?limit=100&cursor=c2", "/api/w/home/roles", "/api/session", "/api/settings"]) {
    assert.equal(refused({ url }), null, url);
  }
});

// The screen's websocket reads its address as a URL (vncBridge.js), which resolves dots and backslashes, so a route that
// proves itself can't stand in front of one that doesn't.
test("an address that leaves a route that proves itself once its dots are resolved needs the key", () => {
  const own = `http://${OWN}`;
  for (const [url, upgrade] of [
    [`/api/computer-cdp/${key}/../../computer-vnc?ticket=t`, true], ["/api/computer-cdp\\..\\computer-vnc?ticket=t", true], ["/api/computer-cdp/%2e%2e/computer-vnc?ticket=t", true],
    ["/api/pages/x/../../w/home/vault", false], ["/api/health/../w/home/vault", false], ["/api/pages/./../session", false]
  ]) {
    assert.equal(refused({ url, cookie: "", origin: own }, upgrade), 401, url);
  }
  // Dots inside a name are no step up.
  assert.equal(refused({ url: "/api/pages/frame-token/plan..v2.html", cookie: "" }), null);
});

// Fastify's router decodes an address's escapes before it finds the route, so /api/%6Cogin reaches /api/login.
test("a route that isn't there stays unreachable with its address's letters escaped", () => {
  const own = `http://${OWN}`;
  for (const [method, url] of [
    ["POST", "/api/%6Cogin"], ["POST", "/api/%72egister"], ["GET", "/api/w/home/%69nvites"], ["DELETE", "/api/w/home/%6Dembers/5"],
    ["POST", "/api/settings/%73ecurity/change-password"], ["GET", "/api/workspace/%69nvitations/pending"]
  ]) {
    assert.equal(refused({ method, url, origin: own }), 404, `${method} ${url}`);
  }
  // A malformed escape is left to the router, which refuses it.
  assert.equal(refused({ url: "/api/w/home/%zz" }), null);
});

// The router ends an address's path at "#" as at "?", and finds the route of a whole address (absolute-form, as a proxy
// is sent) by its path: neither may carry a request past the gate's rules. Browsers send neither to Mercbot's own page.
test("a request target with a fragment, or written as a whole address, never reaches what isn't there", () => {
  const own = `http://${OWN}`;
  for (const [method, url] of [["POST", "/api/login#x"], ["POST", "/api/register#"], ["GET", "/api/w/home/invites#x"], ["POST", "/api/oauth#/x"]]) {
    assert.equal(refused({ method, url, origin: own }), 404, `${method} ${url}`);
  }
  for (const url of [`http://${OWN}/api/login`, "http://evil.example/api/w/home/members/5", `http://${OWN}/api/w/home/vault`, "https://x/api/session", "*"]) {
    assert.equal(refused({ method: "POST", url, origin: own }), 400, url);
    assert.equal(refused({ url, cookie: "" }), 400, `${url} without the key`);
  }
  assert.equal(refusalOf(copy, request({ url: `http://${OWN}/api/health` }), false).text, "Refused: Mercbot answers only its own addresses, written from /.");
});

// The same, through Fastify's own router, as a request reaches it: nothing the gate says isn't there is reached.
test("behind the gate, Fastify's router never reaches sign-in, registration or members however the request target is written", async (context) => {
  const app = Fastify({ serverFactory: singleUserServer(key) });
  const reached = [];
  for (const [method, url] of [["POST", "/api/login"], ["POST", "/api/register"], ["GET", "/api/w/:slug/invites"], ["DELETE", "/api/w/:slug/members/:id"]]) {
    app.route({ method, url, handler: async () => reached.push(`${method} ${url}`) && "reached" });
  }
  await app.listen({ port: 0, host: "127.0.0.1" });
  context.after(() => app.close());
  const { port } = app.server.address();
  const send = (method, target) => new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    let answer = "";
    socket.on("data", (data) => (answer += data));
    socket.on("end", () => resolve(answer.split("\r\n")[0]));
    socket.on("error", reject);
    socket.end(`${method} ${target} HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\norigin: http://127.0.0.1:${port}\r\n` +
      `cookie: mercbot_key=${key}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`);
  });
  const statuses = [];
  for (const [method, target] of [
    ["POST", "/api/login"], ["POST", "/api/login#x"], ["POST", `http://127.0.0.1:${port}/api/login`], ["POST", "http://evil.example/api/register"],
    ["GET", "/api/w/home/invites#"], ["GET", `http://127.0.0.1:${port}/api/w/home/invites`], ["DELETE", "http://x/api/w/home/members/5"],
    ["POST", "/api/%6Cogin"], ["POST", "/api/login;x"], ["POST", "//api/login"], ["POST", "/API/login"]
  ]) {
    statuses.push(`${method} ${target} ${await send(method, target)}`);
  }
  assert.deepEqual(reached, [], statuses.join("\n"));
});

test("the request log never holds the key /open takes", async (context) => {
  const lines = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    }
  });
  const app = Fastify({ logger: { ...buildLoggerOptions({}), stream } });
  app.get("/open", async () => "opened");
  context.after(() => app.close());
  for (const url of [`/open?key=${key}`, `/open?x=1&key=${key}`, `/open?key=${key}&x=1`]) {
    assert.equal((await app.inject({ method: "GET", url })).statusCode, 200);
  }
  assert.ok(lines.some((line) => line.includes('"url":"/open?key=…"')), lines.join(""));
  assert.ok(lines.some((line) => line.includes('"url":"/open?x=1&key=…"')), lines.join(""));
  assert.ok(lines.some((line) => line.includes('"url":"/open?key=…&x=1"')), lines.join(""));
  assert.equal(lines.filter((line) => line.includes(key)).length, 0, lines.join(""));
});

test("the key is 32 random bytes in a file only the person can read, compared exactly", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "mercbot-key-"));
  try {
    const env = { MERCBOT_DATA_DIR: path.join(dir, "data") };
    const made = loadKey(env);
    assert.match(made, /^[0-9a-f]{64}$/u);
    assert.equal(statSync(keyFile(env)).mode & 0o777, 0o600);
    assert.equal(loadKey(env), made, "made once, then kept");
    assert.ok(keyMatches(made, made));
    assert.ok(!keyMatches(made, made.toUpperCase()));
    assert.ok(!keyMatches(made, undefined));
    chmodSync(keyFile(env), 0o640);
    assert.throws(() => loadKey(env), /can be read by other people on this computer\. Make it yours alone with: chmod 600 /u);
    chmodSync(keyFile(env), 0o600);
    writeFileSync(keyFile(env), "not a key\n");
    assert.throws(() => loadKey(env), /holds no Mercbot key\. Make a new one with: mercbot new-key/u);
    assert.equal(readFileSync(keyFile(env), "utf8"), "not a key\n", "a key file is never replaced behind the person's back");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a single-user copy starts only on loopback", () => {
  for (const HOST of ["127.0.0.1", "::1"]) assert.doesNotThrow(() => checkSingleUserHost({ HOST }));
  for (const HOST of ["0.0.0.0", "::", "192.168.1.5", "localhost", "", undefined]) {
    assert.throws(() => checkSingleUserHost({ HOST }), /listens on this computer only: set HOST to 127\.0\.0\.1 or ::1/u, String(HOST));
  }
  assert.equal(cookieOf({ headers: { cookie: "a=1;  mercbot_key = v ; b" } }, "mercbot_key"), "v");
});

// Node's own 5 s let an idle connection close under a request Playwright's request context was sending on it.
test("the gate's server keeps idle connections open as long as Fastify's own server does", async () => {
  const servers = [Fastify(), Fastify({ serverFactory: singleUserServer(key) }), Fastify({ serverFactory: singleUserServer(key), keepAliveTimeout: 9_000 })];
  try {
    assert.deepEqual(servers.map(({ server }) => server.keepAliveTimeout), [72_000, 72_000, 9_000]);
  } finally {
    await Promise.all(servers.map((server) => server.close()));
  }
});

// Node takes the HTTP server's own error listener off an upgrade's socket before the gate sees it.
test("a refused websocket its page resets ends alone, never the server", async (context) => {
  const server = singleUserServer(key)((request, response) => response.end());
  server.on("upgrade", () => assert.fail("a refused websocket reaches nothing behind the gate"));
  const sockets = [];
  server.on("connection", (socket) => sockets.push(socket));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  const { port } = server.address();
  const answer = await new Promise((resolve) => {
    const page = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true });
    page.on("error", () => {});
    page.once("data", (data) => {
      page.resetAndDestroy();
      resolve(String(data));
    });
    page.write(`GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n`);
  });
  // Refused as not from Mercbot's own page: it names none.
  assert.match(answer, /^HTTP\/1\.1 403 /u);
  // Node's test runner fails the test on the unhandled error a reset with no listener raises.
  const ended = await within(new Promise((resolve) => sockets[0].once("close", () => resolve("closed"))), 2000, "still open");
  assert.equal(ended, "closed");
});

test("the gate digests only what each request brings: the key's own digest is made once", async (context) => {
  const server = singleUserServer(key)((_request, response) => response.end("ok"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const agent = new http.Agent({ keepAlive: true });
  context.after(() => new Promise((resolve) => {
    agent.destroy();
    server.closeAllConnections();
    server.close(resolve);
  }));
  const { port } = server.address();
  const get = () => new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: "/api/w/home/chats", agent, headers: { host: `127.0.0.1:${port}`, cookie: `mercbot_key=${key}` } }, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode));
    }).on("error", reject);
  });
  assert.equal(await get(), 200);
  const original = crypto.createHash;
  let digests = 0;
  crypto.createHash = (algorithm, ...rest) => {
    if (algorithm === "sha256") digests += 1;
    return original(algorithm, ...rest);
  };
  syncBuiltinESMExports();
  try {
    for (let request = 0; request < 20; request += 1) assert.equal(await get(), 200);
  } finally {
    crypto.createHash = original;
    syncBuiltinESMExports();
  }
  assert.equal(digests, 20);
});
