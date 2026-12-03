import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import WebSocket, { WebSocketServer } from "ws";
import { attachVncBridge } from "../../packages/computer/src/server/vncBridge.js";

// Node takes the HTTP server's own error listener off a socket before it hands the socket to an upgrade's listeners.
// A page that gives up on a live screen while the bridge still checks its ticket resets that socket: it ends that
// socket alone, never the server, and leaves nothing open behind it.

/** `promise`'s value, or `otherwise` once `ms` have passed without one. */
function within(promise, ms, otherwise) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, ms, otherwise);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

const closed = (socket) => within(new Promise((resolve) => socket.once("close", () => resolve("closed"))), 2000, "still open");

async function listen(server, context) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return server.address().port;
}

/** A server with the bridge, whose ticket check waits for the test's answer; and the sockets it accepted. */
async function bridged(context) {
  let answer;
  let asked;
  const checking = new Promise((resolve) => (asked = resolve));
  const computers = {
    findScreen: () => new Promise((resolve) => {
      answer = resolve;
      asked();
    })
  };
  const server = http.createServer((request, response) => response.writeHead(404).end());
  const sockets = [];
  server.on("connection", (socket) => sockets.push(socket));
  const stop = attachVncBridge(server, computers);
  context.after(stop);
  const port = await listen(server, context);
  return { port, checking, answer: (target) => answer(target), sockets };
}

/** A page opening its live screen: the WebSocket's opening request, raw, on a socket it can reset. */
function openScreen(port) {
  const page = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true });
  page.on("error", () => {});
  page.write([
    "GET /api/computer-vnc?ticket=t1 HTTP/1.1",
    `host: 127.0.0.1:${port}`,
    "connection: Upgrade",
    "upgrade: websocket",
    "sec-websocket-version: 13",
    "sec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==",
    "sec-websocket-protocol: binary",
    "",
    ""
  ].join("\r\n"));
  return page;
}

test("a page that gives up while its ticket is checked ends its own socket, never the server", async (context) => {
  const { port, checking, answer, sockets } = await bridged(context);
  const page = openScreen(port);
  await checking;
  // Node's test runner fails the test on the unhandled error a reset with no listener raises.
  page.resetAndDestroy();
  assert.equal(await closed(sockets[0]), "closed");
  let opened = 0;
  answer({ socketPath: "/nowhere.sock", opened: () => opened++, closed() {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(opened, 0, "no screen is opened for a page that's gone");
});

test("a page that gives up while another server's screen opens leaves that server's socket closed too", async (context) => {
  // The other server holds its WebSocket's opening until the page has gone.
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let reached;
  const reaching = new Promise((resolve) => (reached = resolve));
  let otherClosed;
  const ended = within(new Promise((resolve) => (otherClosed = resolve)), 4000, "still open");
  const sockets = new WebSocketServer({ noServer: true });
  const connections = [];
  const other = http.createServer((request, response) => response.writeHead(404).end());
  other.on("upgrade", async (request, socket, head) => {
    reached();
    await held;
    sockets.handleUpgrade(request, socket, head, (ws) => {
      connections.push(ws);
      ws.once("close", () => otherClosed("closed"));
    });
  });
  context.after(() => {
    for (const ws of connections) ws.terminate();
    sockets.close();
  });
  const otherPort = await listen(other, context);

  const { port, checking, answer, sockets: accepted } = await bridged(context);
  const page = openScreen(port);
  await checking;
  answer({ remote: `http://127.0.0.1:${otherPort}`, headers: {}, gone: async () => {} });
  await reaching;
  page.resetAndDestroy();
  assert.equal(await closed(accepted[0]), "closed");
  release();
  assert.equal(await ended, "closed", "the other server's socket for the page that's gone is closed");
  assert.equal(connections.length, 1);
});

// D16: whoever watches a chat's computer sees its screen, and only the person in control drives it. A watcher's screen
// (`viewOnly`) passes on what the screen needs to be shown, and its connection ends at the first key, pointer or clipboard
// message, or anything it can't read, before that reaches the computer: the page's own view-only switch is no guard.

/** A stand-in for x11vnc on its Unix socket: `has(n)` once it was sent `n` bytes, `received` every byte once it ended. */
async function standInScreen(context) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mbvnc-"));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const socketPath = path.join(dir, "vnc.sock");
  const chunks = [];
  const waiting = new Set();
  let got;
  const received = new Promise((resolve) => (got = resolve));
  const size = () => chunks.reduce((total, chunk) => total + chunk.length, 0);
  const screen = net.createServer((socket) => {
    socket.on("data", (chunk) => {
      chunks.push(chunk);
      for (const wait of waiting) wait();
    });
    socket.on("error", () => {});
    socket.on("close", () => got(Buffer.concat(chunks)));
  });
  await new Promise((resolve) => screen.listen(socketPath, resolve));
  context.after(() => new Promise((resolve) => screen.close(resolve)));
  const has = (bytes) => new Promise((resolve) => {
    const wait = () => {
      if (size() < bytes) return;
      waiting.delete(wait);
      resolve();
    };
    waiting.add(wait);
    wait();
  });
  return { socketPath, received, has };
}

/** A live screen opened with a target of `viewOnly`, and the stand-in computer's screen behind it. */
async function liveScreen(context, viewOnly) {
  const screen = await standInScreen(context);
  const server = http.createServer((request, response) => response.writeHead(404).end());
  const stop = attachVncBridge(server, {
    findScreen: async () => ({ socketPath: screen.socketPath, viewOnly, controlEnds: () => () => {}, opened() {}, closed() {} })
  });
  context.after(stop);
  const port = await listen(server, context);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/computer-vnc?ticket=t1`, ["binary"]);
  await new Promise((resolve, reject) => ws.once("open", resolve).once("error", reject));
  return { ws, screen, ended: new Promise((resolve) => ws.once("close", resolve)) };
}

const u16 = (value) => [value >> 8, value & 255];
const u32 = (value) => [...u16(value >>> 16), ...u16(value & 65535)];
const HANDSHAKE = [Buffer.from("RFB 003.008\n"), Buffer.from([1]), Buffer.from([1])];
const SHOWN = [
  Buffer.from([0, 0, 0, 0, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0]), // SetPixelFormat
  Buffer.from([2, 0, ...u16(2), ...u32(0), ...u32(-223 >>> 0)]), // SetEncodings: raw, and the desktop size
  Buffer.from([3, 1, ...u16(0), ...u16(0), ...u16(1280), ...u16(800)]) // FramebufferUpdateRequest
];
const DRIVING = Object.freeze({
  pointer: Buffer.from([5, 1, ...u16(100), ...u16(200)]),
  key: Buffer.from([4, 1, 0, 0, ...u32(0x61)]),
  clipboard: Buffer.from([6, 0, 0, 0, ...u32(3), ...Buffer.from("abc")])
});

test("a watcher's screen reaches the computer with what showing it needs, and ends at a key, a pointer or the clipboard", async (context) => {
  for (const [what, message] of Object.entries(DRIVING)) {
    const { ws, screen, ended } = await liveScreen(context, true);
    for (const part of [...HANDSHAKE, ...SHOWN, message, SHOWN[2]]) ws.send(part);
    assert.equal(await within(ended.then(() => "ended"), 5000, "still open"), "ended", `a watcher's ${what} ends its screen`);
    assert.deepEqual(await screen.received, Buffer.concat([...HANDSHAKE, ...SHOWN]), `a watcher's ${what} never reaches the computer`);
  }
  // A protocol version the screen may read otherwise is refused before anything reaches it.
  const { ws, screen, ended } = await liveScreen(context, true);
  for (const part of [Buffer.from("RFB 003.889\n"), Buffer.from([1]), DRIVING.pointer]) ws.send(part);
  await within(ended, 5000, null);
  assert.deepEqual(await within(screen.received, 5000, null), Buffer.alloc(0));
});

// RFB 3.7 and 3.8: the screen answers the security type the page picks before the page sends ClientInit, so a watcher's
// security type reaches the screen on its own, as the page sends it, or the page waits on an answer that never comes.
test("a watcher's screen passes each step of the handshake as it comes, so the screen can answer it", async (context) => {
  const { ws, screen } = await liveScreen(context, true);
  const [version, security, clientInit] = HANDSHAKE;
  let answered;
  try {
    ws.send(version);
    await within(screen.has(12), 5000, null);
    ws.send(security);
    answered = await within(screen.has(13).then(() => "answered"), 5000, "held");
    ws.send(clientInit);
    await within(screen.has(14), 5000, null);
  } finally {
    ws.close();
  }
  assert.equal(answered, "answered", "the security type reaches the screen alone");
  assert.deepEqual(await screen.received, Buffer.concat(HANDSHAKE));
});

test("the person in control drives the computer: every message reaches it", async (context) => {
  const parts = [...HANDSHAKE, ...SHOWN, ...Object.values(DRIVING)];
  const { ws, screen } = await liveScreen(context, false);
  for (const part of parts) ws.send(part);
  await screen.has(Buffer.concat(parts).length);
  assert.equal(ws.readyState, WebSocket.OPEN, "still open");
  ws.close();
  assert.deepEqual(await screen.received, Buffer.concat(parts));
});
