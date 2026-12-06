import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import WebSocket, { WebSocketServer } from "ws";
import { createCdpBridge, puppeteerEndpoint } from "../../packages/computer/src/server/cdpBridge.js";
import { ownOrigin } from "../../packages/files/src/server/ownMachine.js";
import { serveComputers } from "../../packages/computer/src/server/ComputerFeature.js";
import { within } from "../support/within.mjs";

// D-68: a browser's remote control is a Unix socket, reached through the server's own port.

/** A stand-in for Chrome's remote control on a Unix socket: /json/version and an echoing WebSocket. */
async function fakeBrowser(socketPath) {
  const upgrades = [];
  const hosts = [];
  const wss = new WebSocketServer({ noServer: true });
  const server = http.createServer((request, response) => {
    if (request.url !== "/json/version") return response.writeHead(404).end();
    response.writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/browser/abc" }));
  });
  server.on("upgrade", (request, socket, head) => {
    upgrades.push(request.url);
    hosts.push(request.headers.host);
    wss.handleUpgrade(request, socket, head, (ws) => ws.on("message", (data) => ws.send(`echo ${data}`)));
  });
  // A listen that fails (a path past the 107 bytes a socket's may have) rejects here; with no "error" listener it
  // would end the whole file, and Node 26.5 aborts on its own assertion instead of reporting it.
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, resolve);
  });
  return {
    upgrades,
    hosts,
    close: () => new Promise((resolve) => {
      for (const client of wss.clients) client.terminate();
      server.close(resolve);
    })
  };
}

/** The stand-in browser on a socket in a folder of its own; `remove()` closes it and removes the folder. */
async function browserInFolder() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-cdp-"));
  const socketPath = path.join(dir, "cdp.sock");
  const browser = await fakeBrowser(socketPath);
  const remove = async () => {
    await browser.close();
    await rm(dir, { recursive: true, force: true });
  };
  return { socketPath, browser, remove };
}

/** Opens `url` as a WebSocket: "open" when it connects, else the refusal's status. */
function open(url, headers = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    ws.once("open", () => resolve({ ws, status: 101 }));
    ws.once("unexpected-response", (request, response) => {
      resolve({ status: response.statusCode });
      request.destroy();
    });
    ws.once("error", () => resolve({ status: 0 }));
  });
}

async function setup(context) {
  const { socketPath, browser, remove } = await browserInFolder();
  const server = http.createServer((request, response) => response.writeHead(404).end());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const bridge = createCdpBridge();
  bridge.listening(server.address());
  const detach = bridge.attach(server);
  context.after(async () => {
    detach();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await remove();
  });
  return { bridge, browser, server, socketPath, detach };
}

test("a browser's route passes its WebSocket through the server's own port to the Unix socket", async (context) => {
  const { bridge, browser, server, socketPath } = await setup(context);
  const route = bridge.route(socketPath);
  const url = await route.browserUrl();
  const port = server.address().port;
  const match = url.match(new RegExp(`^ws://127\\.0\\.0\\.1:${port}/api/computer-cdp/([0-9a-f]{64})/devtools/browser/abc$`, "u"));
  assert.ok(match, url);

  const { ws, status } = await open(url);
  assert.equal(status, 101);
  const answer = new Promise((resolve) => ws.once("message", (data) => resolve(String(data))));
  ws.send("hello");
  assert.equal(await answer, "echo hello");
  assert.deepEqual(browser.upgrades, ["/devtools/browser/abc"], "the browser sees only its own path, never the key");
  ws.close();
});

test("each browser gets its own fresh key, and a closed route stops working", async (context) => {
  const { bridge, socketPath } = await setup(context);
  const first = bridge.route(socketPath);
  const second = bridge.route(socketPath);
  const keyOf = (url) => url.match(/computer-cdp\/([0-9a-f]{64})\//u)[1];
  const firstUrl = await first.browserUrl();
  assert.notEqual(keyOf(firstUrl), keyOf(await second.browserUrl()));
  first.close();
  assert.equal((await open(firstUrl)).status, 403);
  const still = await open(await second.browserUrl());
  assert.equal(still.status, 101);
  still.ws.close();
});

test("closing ends the browser connections still open, so the server can close", async (context) => {
  const { bridge, socketPath, detach } = await setup(context);
  const { ws } = await open(await bridge.route(socketPath).browserUrl());
  const ended = new Promise((resolve) => ws.once("close", () => resolve("ended")));
  detach();
  const result = await within(ended, 2000, "still open");
  // Ended here either way: one left open would keep the server's close, in setup's after, waiting for good.
  ws.terminate();
  assert.equal(result, "ended");
});

// D-19: the server's close waits for every connection to end, and Puppeteer's to each browser comes in through it.
test("a closing server puts its computers away while their browsers still answer, then closes", async (context) => {
  const { socketPath, remove } = await browserInFolder();
  const bridge = createCdpBridge();
  const app = Fastify();
  let puppeteer = null;
  const putAway = [];
  // The computers as a server runs them: putting one away closes Chrome through Puppeteer's connection, then ends it
  // (computerManager.js teardown).
  const computers = {
    attachBrowserBridge: (server) => bridge.attach(server),
    findScreen: async () => null,
    async shutdown() {
      const answer = new Promise((resolve) => puppeteer.once("message", (data) => resolve(String(data))));
      puppeteer.send("Browser.close");
      putAway.push(await within(answer, 2000, "no answer"));
      puppeteer.close();
    }
  };
  serveComputers(app, computers, new Set());
  await app.listen({ port: 0, host: "127.0.0.1" });
  bridge.listening(app.server.address());
  puppeteer = (await open(await bridge.route(socketPath).browserUrl())).ws;
  context.after(async () => {
    puppeteer.terminate();
    await remove();
  });

  assert.equal(await within(app.close().then(() => "closed"), 5000, "still open after 5 s"), "closed");
  assert.deepEqual(putAway, ["echo Browser.close"], "Chrome is closed through its connection before that ends");
});

test("an unknown key, another path or any proxy header is refused", async (context) => {
  const { bridge, server, socketPath } = await setup(context);
  const url = await bridge.route(socketPath).browserUrl();
  const base = `ws://127.0.0.1:${server.address().port}/api/computer-cdp/`;
  assert.equal((await open(`${base}${"0".repeat(64)}/devtools/browser/abc`)).status, 403, "unknown key");
  assert.equal((await open(`${base}short/devtools/browser/abc`)).status, 403, "malformed key");
  assert.equal((await open(url.replace("/devtools/browser/abc", "/json/version"))).status, 403, "not /devtools/");
  for (const header of ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "via"]) {
    assert.equal((await open(url, { [header]: "1.2.3.4" })).status, 403, header);
  }
});

/** A WebSocket's opening request, raw: its answer, after which the page resets the socket, as one that gives up does. */
function resetOnAnswer(port, url) {
  return new Promise((resolve) => {
    const page = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true });
    page.on("error", () => {});
    page.once("data", (data) => {
      page.resetAndDestroy();
      resolve(String(data));
    });
    page.write(`GET ${url} HTTP/1.1\r\nhost: 127.0.0.1:${port}\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n`);
  });
}

test("a refused socket its page resets ends alone, never the server", async (context) => {
  const { server } = await setup(context);
  const sockets = [];
  server.on("connection", (socket) => sockets.push(socket));
  const answer = await resetOnAnswer(server.address().port, `/api/computer-cdp/${"0".repeat(64)}/devtools/browser/abc`);
  assert.match(answer, /^HTTP\/1\.1 403 /u);
  // Node's test runner fails the test on the unhandled error a reset with no listener raises.
  const ended = new Promise((resolve) => sockets[0].once("close", () => resolve("closed")));
  assert.equal(await within(ended, 2000, "still open"), "closed");
});

test("a connection from another machine is refused", async (context) => {
  const { bridge, socketPath } = await setup(context);
  const url = new URL(await bridge.route(socketPath).browserUrl());
  const server = new EventEmitter();
  const detach = bridge.attach(server);
  context.after(detach);
  const answers = [];
  const socket = { remoteAddress: "203.0.113.5", localAddress: "10.0.0.2", on() {}, end: (text) => answers.push(text) };
  server.emit("upgrade", { url: url.pathname, headers: {}, method: "GET", httpVersion: "1.1", rawHeaders: [] }, socket, Buffer.alloc(0));
  assert.deepEqual(answers, ["HTTP/1.1 403 Forbidden\r\n\r\n"]);
});

test("other upgrades are left alone, and a route has no address before the server listens", async () => {
  const bridge = createCdpBridge();
  await assert.rejects(bridge.route("/nowhere.sock").browserUrl(), /isn't listening yet/u);
  const server = new EventEmitter();
  const detach = bridge.attach(server);
  const socket = { remoteAddress: "127.0.0.1", localAddress: "127.0.0.1", end: () => assert.fail("not ours") };
  server.emit("upgrade", { url: "/api/computer-vnc?ticket=x", headers: {} }, socket, Buffer.alloc(0));
  detach();
  assert.equal(server.listenerCount("upgrade"), 0);
});

test("listening on every interface reaches the server through 127.0.0.1", async (context) => {
  const { socketPath, remove } = await browserInFolder();
  context.after(remove);
  const bridge = createCdpBridge();
  bridge.listening({ address: "::", port: 3000 });
  assert.match(await bridge.route(socketPath).browserUrl(), /^ws:\/\/127\.0\.0\.1:3000\/api\/computer-cdp\//u);
  bridge.listening({ address: "::1", port: 3000 });
  assert.match(await bridge.route(socketPath).browserUrl(), /^ws:\/\/\[::1\]:3000\//u);
});

// D-268: on a server listening on a Unix socket there's no TCP port to come back in on. Stagehand opens the browser's
// address with Node's own WebSocket, Puppeteer with the ws package (puppeteerEndpoint): both reach the browser's socket.
test("on a server listening on a Unix socket, Stagehand's and Puppeteer's WebSockets reach the browser's socket, its Host an address", async (context) => {
  const { socketPath, browser, remove } = await browserInFolder();
  context.after(remove);
  const bridge = createCdpBridge();
  bridge.listening("/run/mercbot/mercbot.sock");
  const route = bridge.route(socketPath);
  const url = await route.browserUrl();
  assert.match(url, /^ws:\/\/[0-9a-f]{64}\.cdp\.mercbot\.invalid\/devtools\/browser\/abc$/u);

  // As Stagehand opens it: Node's own WebSocket.
  const own = new globalThis.WebSocket(url);
  const ownAnswer = await new Promise((resolve, reject) => {
    own.onopen = () => own.send("hello");
    own.onmessage = (event) => resolve(String(event.data));
    own.onerror = () => reject(new Error("Node's WebSocket didn't connect."));
  });
  own.close();
  assert.equal(ownAnswer, "echo hello");

  // As Puppeteer opens it: the ws package, at its endpoint.
  const endpoint = puppeteerEndpoint(url);
  assert.equal(endpoint, `ws+unix:${socketPath}:/devtools/browser/abc`);
  const { ws, status } = await open(endpoint);
  assert.equal(status, 101);
  const answer = new Promise((resolve) => ws.once("message", (data) => resolve(String(data))));
  ws.send("again");
  assert.equal(await answer, "echo again");
  ws.close();

  assert.deepEqual(browser.upgrades, ["/devtools/browser/abc", "/devtools/browser/abc"]);
  assert.equal(browser.hosts[0], "127.0.0.1", "Chrome takes a Host that is an address, never a name");
  // Any other address is left as it is, and a closed route reaches nothing.
  assert.equal(puppeteerEndpoint("ws://127.0.0.1:9222/devtools/browser/abc"), "ws://127.0.0.1:9222/devtools/browser/abc");
  route.close();
  assert.equal(puppeteerEndpoint(url), url);
});

test("a server on a Unix socket has no TCP address of its own, and saying so beats building one", () => {
  assert.throws(() => ownOrigin("/run/mercbot/mercbot.sock", "ws"), {
    message: "This server listens on a Unix socket, not a TCP port, so its own connections can't reach it at an address."
  });
  assert.equal(ownOrigin({ address: "0.0.0.0", port: 3001 }, "http"), "http://127.0.0.1:3001");
});
