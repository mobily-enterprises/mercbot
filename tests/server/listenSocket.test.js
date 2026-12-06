import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { checkSingleUserHost, singleUserServer } from "../../packages/single-user/src/server/gate.js";
import { checkPublicUrl, listenSocketOf } from "../../server/lib/runtimeEnv.js";
import { tempFolder } from "../support/tempFolder.mjs";

// A server can listen on a Unix socket instead of a TCP port (MERCBOT_LISTEN_SOCKET, D-268), for a host that lets a
// service bind nothing but its own port: whatever is in front forwards to the socket. Only this computer reaches a
// socket, so it counts as local wherever loopback does; unset, nothing changes.

test("a listening socket is an absolute path in a folder that exists, and anything else stops the start naming the setting", async (context) => {
  const folder = await tempFolder(context, "mb-listen-");
  const socket = path.join(folder, "mercbot.sock");
  assert.equal(listenSocketOf({ MERCBOT_LISTEN_SOCKET: socket }), socket);
  assert.equal(listenSocketOf({ MERCBOT_LISTEN_SOCKET: `  ${socket}  ` }), socket);
  for (const unset of [{}, { MERCBOT_LISTEN_SOCKET: "" }, { MERCBOT_LISTEN_SOCKET: "   " }]) assert.equal(listenSocketOf(unset), "");
  assert.throws(() => listenSocketOf({ MERCBOT_LISTEN_SOCKET: "run/mercbot.sock" }), {
    message: "MERCBOT_LISTEN_SOCKET must be an absolute path, such as /run/mercbot/mercbot.sock; it is run/mercbot.sock."
  });
  const missing = path.join(folder, "nowhere", "mercbot.sock");
  assert.throws(() => listenSocketOf({ MERCBOT_LISTEN_SOCKET: missing }), {
    message: `MERCBOT_LISTEN_SOCKET must be in a folder that exists: ${path.join(folder, "nowhere")} doesn't.`
  });
});

test("an http public address is allowed in production while the server listens on a socket, as on loopback, and refused otherwise", () => {
  const production = { APP_ENV: "production", NODE_ENV: "production", APP_PUBLIC_URL: "http://localhost:8080", HOST: "0.0.0.0" };
  assert.doesNotThrow(() => checkPublicUrl({ ...production, MERCBOT_LISTEN_SOCKET: "/run/mercbot/mercbot.sock" }));
  assert.throws(() => checkPublicUrl(production), {
    message: "In production, an http APP_PUBLIC_URL needs HOST set to 127.0.0.1 or ::1, so that only this computer reaches it; HOST is 0.0.0.0."
  });
  assert.throws(() => checkPublicUrl({ ...production, APP_PUBLIC_URL: "http://example.com", MERCBOT_LISTEN_SOCKET: "/run/mercbot/mercbot.sock" }), {
    message: "In production, APP_PUBLIC_URL must be this copy's https address, like https://example.com, or http://localhost:<port> with HOST set to 127.0.0.1."
  });
});

test("a person's own copy may listen on a socket, and still on no TCP address but loopback", () => {
  assert.doesNotThrow(() => checkSingleUserHost({ HOST: "0.0.0.0", MERCBOT_LISTEN_SOCKET: "/run/mercbot/mercbot.sock" }));
  assert.throws(() => checkSingleUserHost({ HOST: "0.0.0.0" }), {
    message: "Mercbot listens on this computer only: set HOST to 127.0.0.1 or ::1, not 0.0.0.0."
  });
});

/** Asks a server on `socketPath` for /api/health with `host` as its Host, and resolves to the status. */
const statusAt = (socketPath, host) => new Promise((resolve, reject) => {
  http.get({ socketPath, path: "/api/health", headers: { host } }, (response) => {
    response.resume();
    resolve(response.statusCode);
  }).on("error", reject);
});

test("on a socket, the gate answers this computer's address on the port in front (PORT), and nothing else", async (context) => {
  const socketPath = path.join(await tempFolder(context, "mb-gate-"), "mercbot.sock");
  const app = Fastify({ serverFactory: singleUserServer(randomBytes(32).toString("hex"), { port: 4123 }) });
  app.get("/api/health", async () => ({ ok: true }));
  await app.listen({ path: socketPath });
  context.after(() => app.close());
  // /api/health proves itself, so only the address decides.
  for (const host of ["127.0.0.1:4123", "localhost:4123", "[::1]:4123"]) assert.equal(await statusAt(socketPath, host), 200, host);
  for (const host of ["127.0.0.1:4124", "127.0.0.1", "evil.example:4123"]) assert.equal(await statusAt(socketPath, host), 421, host);
});
