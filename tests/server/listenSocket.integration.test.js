import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { startServer } from "../../server.js";
import { tempFolder } from "../support/tempFolder.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// startServer with MERCBOT_LISTEN_SOCKET (D-268) listens on that Unix socket and on no TCP port; unset, it listens on
// HOST and PORT as before. startServer reads its settings from the environment, as `npm start` does, so for each start
// the environment is testServerEnv() with the test's settings and nothing else of this process's. These boot the real
// server, which reads its database as it starts, so the file runs on its own copy of TEST_DB_NAME (npm test, `jskit
// test --databases`). A computers server (D-131), which answers its health and leaves no web server's loops behind as
// it closes.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");
const settings = {
  AUTH_LOCAL_SESSION_SECRET: "listen-socket-test-only-session-secret",
  DB_CLIENT: "pg",
  HOST: "127.0.0.1",
  NODE_ENV: "test",
  APP_ENV: "test",
  SERVER_SURFACE: "all",
  LOG_LEVEL: "warn"
};

/**
 * Runs `work` with the environment as a test's server gets it, testServerEnv() with these settings, and puts it back as
 * it was. Every other setting is emptied rather than removed, so the server's load of .env fills none of them (.env
 * never replaces a variable that is set, even to "").
 */
async function withSettings(more, work) {
  const given = testServerEnv({ ...settings, ...more });
  // What this process had, to put back after the start: never what the server is given.
  const saved = Object.assign({}, process.env);
  for (const name of Object.keys(process.env)) {
    if (!Object.hasOwn(given, name)) process.env[name] = "";
  }
  Object.assign(process.env, given);
  try {
    return await work();
  } finally {
    for (const name of Object.keys(process.env)) {
      if (!Object.hasOwn(saved, name)) delete process.env[name];
    }
    Object.assign(process.env, saved);
  }
}

test("with MERCBOT_LISTEN_SOCKET, the server answers its health on that socket and listens on no TCP port", async (context) => {
  const socketPath = path.join(await tempFolder(context, "mb-listen-"), "mercbot.sock");
  const app = await withSettings({ MERCBOT_LISTEN_SOCKET: socketPath }, () => startServer({ gate: false, role: "computers" }));
  context.after(() => app.close());
  assert.equal(app.server.address(), socketPath);
  const health = await new Promise((resolve, reject) => {
    http.get({ socketPath, path: "/api/health" }, (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk));
      response.on("end", () => resolve({ status: response.statusCode, body }));
    }).on("error", reject);
  });
  assert.equal(health.status, 200);
});

test("with MERCBOT_LISTEN_SOCKET unset, the server listens on HOST and PORT, as before", async (context) => {
  // Port 0, as startServer takes it, for a free one: PORT=0 isn't a port, so the environment's would be 3001.
  const app = await withSettings({ MERCBOT_LISTEN_SOCKET: "" }, () => startServer({ port: 0, gate: false, role: "computers" }));
  context.after(() => app.close());
  const address = app.server.address();
  assert.equal(address.address, "127.0.0.1");
  assert.ok(address.port > 0);
});

test("a relative MERCBOT_LISTEN_SOCKET stops the start, naming the setting", async () => {
  await withSettings({ MERCBOT_LISTEN_SOCKET: "mercbot.sock" }, () => assert.rejects(startServer({ gate: false, role: "computers" }), {
    message: "MERCBOT_LISTEN_SOCKET must be an absolute path, such as /run/mercbot/mercbot.sock; it is mercbot.sock."
  }));
});
