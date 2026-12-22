import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import test from "node:test";
import { createSocketIoServer } from "@jskit-ai/realtime/server/runtime";
import { config } from "../../config/server.js";

// Mercbot's own WebSocket upgrades (the computer's screen, vncBridge.js, and its browser's DevTools, cdpBridge.js) are
// declared to JSKIT's realtime (config.realtime.upgradePaths), so a server with those listeners starts, an upgrade to
// one of them waits for its listener, and any other upgrade no listener takes is refused at once rather than held for
// 30 s (CASA DAST, 22 Dec 2026: anyone could hold a connection with one request).

/** A server as Mercbot's: realtime with its config's upgrade paths, and a raw 'upgrade' listener as the bridges add. */
async function serverWithBridge(context, upgradePaths = config.realtime?.upgradePaths) {
  const server = http.createServer();
  const taken = [];
  server.on("upgrade", (request, socket) => {
    if (!request.url.startsWith("/api/computer-vnc")) return;
    taken.push(request.url);
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  const io = createSocketIoServer({ httpServer: server, upgradePaths });
  context.after(() => new Promise((done) => { io.close(); server.close(() => done()); }));
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", done);
  });
  return { port: server.address().port, taken };
}

/** The status line and how long an upgrade request to `path` took to be answered. */
function upgrade(port, path) {
  return new Promise((done, fail) => {
    const started = Date.now();
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
        "Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n");
    });
    socket.once("data", (chunk) => {
      socket.destroy();
      done({ status: String(chunk).split("\r\n")[0], ms: Date.now() - started });
    });
    socket.once("error", fail);
  });
}

test("Mercbot's config declares the screen and DevTools bridges' upgrade paths", () => {
  assert.deepEqual(config.realtime?.upgradePaths, ["/api/computer-vnc", "/api/computer-cdp"]);
});

test("an upgrade no listener takes, to / or the bare /socket.io, is refused within a second", async (context) => {
  const { port } = await serverWithBridge(context);
  for (const path of ["/", "/socket.io"]) {
    const { status, ms } = await upgrade(port, path);
    assert.equal(status, "HTTP/1.1 404 Not Found", path);
    assert.ok(ms < 1000, `${path} took ${ms} ms`);
  }
});

test("an upgrade to a bridge's path reaches its own listener", async (context) => {
  const { port, taken } = await serverWithBridge(context);
  const { status } = await upgrade(port, "/api/computer-vnc?ticket=x");
  assert.deepEqual([status, taken], ["HTTP/1.1 403 Forbidden", ["/api/computer-vnc?ticket=x"]]);
});
