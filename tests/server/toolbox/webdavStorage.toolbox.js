// jskit-test: by-name - runs the bots' real sandboxes (gVisor, rclone, office apps), so only test:toolbox runs it
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { seal, vaultKey } from "../../../packages/account/src/server/vaultCrypto.js";
import { toolsDir } from "../../../packages/files/src/server/gvisor.js";
import { createFilesRuntime } from "../../../packages/files/src/server/filesRuntime.js";
import { startGateway } from "../../../packages/files/src/server/gateway.js";
import { createRemoteMounts } from "../../../packages/files/src/server/remoteMounts.js";
import { createStorageSettings } from "../../../packages/files/src/server/storageSettings.js";
import { toolboxSkip } from "../../support/toolbox.mjs";
import { sealedValuesFor } from "../../support/sealedValues.mjs";

// A copy built on Mercbot can turn WebDAV storage off (D-208, `webdavStorage` in config/extensions.js): saving a home's
// own WebDAV storage is then refused before Mercbot reaches the address, while Mercbot's own copy checks it and moves
// the home's files there. A home already on WebDAV keeps its files there until it chooses another place. The WebDAV
// storage is a stand-in on this machine that answers what rclone's check asks (no folder there, made) and keeps what it was
// asked; the check runs the toolbox's rclone (npm run tools:install).
const ENV = { PATH: process.env.PATH, MERCBOT_TOOLS_DIR: toolsDir(process.env), MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
const OPTIONS = { context: {} };

/** A WebDAV storage at `url`, with no folders yet: `asked` keeps each request's method and path. */
async function standInWebdav(context) {
  const asked = [];
  const server = createServer((request, response) => {
    asked.push(`${request.method} ${request.url}`);
    request.resume();
    if (request.method === "MKCOL") return response.writeHead(201).end();
    return response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}/`, asked };
}

/**
 * A home's storage settings, `webdav` saying whether this copy offers WebDAV storage, with its home's row (`row`, or
 * none: Mercbot's storage) and the moves it starts (`started`).
 */
function storageSettings({ webdav, row = null }) {
  const started = [];
  // Its check is the copy's own rclone's, on a person's own copy (private addresses allowed), in a folder of its own.
  const check = async (settings) => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-webdav-check-"));
    const own = createRemoteMounts({ env: ENV, dataDir });
    try {
      await own.check(settings);
    } finally {
      await own.closeAll();
      await fs.rm(dataDir, { recursive: true, force: true });
    }
  };
  const storage = createStorageSettings({
    fileStorage: { queryAll: async () => (row ? [row] : []) },
    systemContext: () => ({ forWorkspace: () => ({}) }),
    env: ENV,
    mounts: { folder: async (homeId, settings) => `/mounts/${homeId}/${settings.kind}`, check },
    drive: { accounts: async () => [] },
    moves: { start: async (homeId, target) => started.push({ homeId, target }) },
    webdav,
    sealed: sealedValuesFor(ENV)
  });
  return { storage, started };
}

test("with WebDAV storage on, a home's own WebDAV storage is checked and its files start moving there", { skip: toolboxSkip(["rclone"]) }, async (context) => {
  const dav = await standInWebdav(context);
  const { storage, started } = storageSettings({ webdav: true });

  const chosen = await storage.choose("7", { kind: "webdav", url: dav.url, user: "pat", password: "pw" }, OPTIONS);

  assert.deepEqual(started, [{ homeId: "7", target: { kind: "webdav", url: dav.url, user: "pat", password: "pw", vendor: "other" } }]);
  assert.deepEqual(dav.asked, ["PROPFIND /Mercbot", "MKCOL /Mercbot/"]);
  assert.deepEqual(chosen, { kind: "mercbot", driveAccounts: [], move: null, webdav: true });
});

test("with WebDAV storage off, saving a home's own WebDAV storage is refused before its address is reached", async (context) => {
  const dav = await standInWebdav(context);
  const { storage, started } = storageSettings({ webdav: false });

  await assert.rejects(storage.choose("7", { kind: "webdav", url: dav.url, user: "pat", password: "pw" }, OPTIONS), {
    status: 403,
    code: "files_storage_webdav_off",
    message: "This copy of Mercbot doesn't keep files in a home's own storage. Choose Mercbot's storage or Google Drive."
  });
  assert.deepEqual(started, []);
  assert.deepEqual(dav.asked, []);
});

test("with WebDAV storage off, a home already on WebDAV keeps its files there and is told it's no longer offered", async () => {
  const settings = { url: "https://nas.example.com/dav/", user: "pat", password: "pw", vendor: "other" };
  const row = { kind: "webdav", settings: seal(settings, vaultKey(ENV)) };
  const { storage } = storageSettings({ webdav: false, row });

  assert.equal(await storage.folder("7"), "/mounts/7/webdav");
  assert.deepEqual(await storage.describe(OPTIONS), {
    kind: "webdav", url: settings.url, user: "pat", vendor: "other", driveAccounts: [], move: null, webdav: false
  });
});

test("the app's configuration turning WebDAV storage off reaches the files' storage settings", async (context) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-webdav-off-"));
  const config = { webdavStorage: { enabled: false } };
  const files = createFilesRuntime({ resources: {}, systemContext: () => ({}), env: { ...ENV, MERCBOT_DATA_DIR: dir }, integrations: {}, mediaCheck: null, records: null, notices: null, config, sealed: sealedValuesFor({ ...ENV, MERCBOT_DATA_DIR: dir }) });
  context.after(async () => {
    await files.mounts.closeAll();
    await fs.rm(dir, { recursive: true, force: true });
  });

  await assert.rejects(files.storage.choose("7", { kind: "webdav", url: "https://nas.example.com/dav/" }, OPTIONS), { code: "files_storage_webdav_off" });
});

// Where private addresses are off (D-208, amended), the address is checked when it's saved, and rclone resolves the name
// again each time it connects and follows the storage's redirects: so every request this server's rclone sends to a
// home's WebDAV storage goes through a gateway of its own (gateway.js), which resolves each name itself, connects only
// to the public address it checked, and checks each redirect as a request of its own. A name later pointed at a private
// address (here "localhost"), or a public storage redirecting to a private one, reaches nothing. The private storage
// is a stand-in on this machine's loopback that keeps what it was asked; "moved.example.test" and "dav.example.test"
// are public names the gateway's stand-ins answer for, as in gateway.test.js.

/** A private WebDAV storage on loopback that keeps what it was asked, and a public one that sends everything there. */
async function privateAndRedirecting(context) {
  const reached = await standInWebdav(context);
  const redirecting = createServer((request, response) => {
    request.resume();
    response.writeHead(307, { location: `${reached.url}dav${request.url}` }).end();
  });
  await new Promise((resolve) => redirecting.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => redirecting.close(resolve)));
  return { reached, redirecting: redirecting.address().port, port: new URL(reached.url).port };
}

/** A copy's mounts with private addresses off, whose gateways answer for `standIns`; `gateways` keeps each started. */
async function publicOnlyMounts(context, standIns, env = ENV) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-webdav-public-"));
  const gateways = [];
  const mounts = createRemoteMounts({
    env,
    dataDir,
    privateAddresses: false,
    gateway: async (options) => {
      const gateway = await startGateway({ ...options, standIns });
      gateways.push(gateway);
      return gateway;
    }
  });
  context.after(async () => {
    await mounts.closeAll();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  return { mounts, gateways };
}

const privateRefusal = {
  status: 400,
  code: "files_storage_webdav_private",
  message: "That address is on a private network, which this copy of Mercbot doesn't reach. Use your storage's address on the internet."
};

test("where private addresses are off, checking a WebDAV storage whose name now leads to a private address, or which redirects to one, is refused and reaches nothing there", { skip: toolboxSkip(["rclone"]) }, async (context) => {
  const { reached, redirecting, port } = await privateAndRedirecting(context);
  const { mounts, gateways } = await publicOnlyMounts(context, new Map([["moved.example.test:80", { address: "127.0.0.1", port: redirecting }]]));

  for (const url of [`http://localhost:${port}/dav/`, "http://moved.example.test/dav/"]) {
    await assert.rejects(mounts.check({ kind: "webdav", url, user: "pat", password: "pw" }), (error) => {
      assert.deepEqual({ status: error.status, code: error.code, message: error.message }, privateRefusal, url);
      return true;
    });
  }
  assert.deepEqual(reached.asked, []);
  // Each check has a gateway of its own: the first connected nowhere, the second only to the public storage.
  // [connections, connections refused for a private address, connections refused]
  assert.deepEqual(gateways.map(({ stats }) => [stats.connections, stats.notPublic, stats.refused]), [[0, 1, 1], [1, 1, 1]]);
});

test("where private addresses are off, a home's WebDAV storage at a name now leading to a private address is reached neither by its mount nor by a move", { skip: toolboxSkip(["rclone"]) }, async (context) => {
  const { reached, port } = await privateAndRedirecting(context);
  const { mounts, gateways } = await publicOnlyMounts(context, new Map());
  const settings = { kind: "webdav", url: `http://localhost:${port}/dav/`, user: "pat", password: "pw" };

  const moved = await mounts.transfer("7", ["lsjson", "dst:Mercbot"], { dst: settings });
  // The move's rclone ran and failed on the gateway's refusal of the private address, its one connection.
  assert.deepEqual(moved, {
    code: 1,
    stdout: "",
    errors: ["Failed to create file system for \"dst:Mercbot\": read metadata failed: Mercbot's gateway doesn't connect to localhost: it's not a public address.: 403 Forbidden"],
    started: true
  });
  assert.deepEqual(gateways.map(({ stats }) => [stats.connections, stats.notPublic, stats.refused]), [[0, 1, 1]]);
  // Its rclone starts by making Mercbot's folder there.
  await mounts.folder("7", settings);
  assert.deepEqual(reached.asked, []);
});

test("where private addresses are off, a WebDAV storage on the internet is checked through the gateway as before", { skip: toolboxSkip(["rclone"]) }, async (context) => {
  const dav = await standInWebdav(context);
  const { mounts, gateways } = await publicOnlyMounts(context, new Map([["dav.example.test:80", { address: "127.0.0.1", port: Number(new URL(dav.url).port) }]]));

  await mounts.check({ kind: "webdav", url: "http://dav.example.test/", user: "pat", password: "pw" });

  assert.deepEqual(dav.asked, ["PROPFIND /Mercbot", "MKCOL /Mercbot/"]);
  assert.deepEqual([gateways[0].stats.connections, gateways[0].stats.refused], [2, 0]);
});

test("where the server listens on a socket, a WebDAV storage on the internet is checked through its gateway's own socket, binding no TCP port", { skip: toolboxSkip(["rclone"]) }, async (context) => {
  const dav = await standInWebdav(context);
  const env = { ...ENV, MERCBOT_LISTEN_SOCKET: "/run/mercbot/mercbot.sock" };
  const { mounts, gateways } = await publicOnlyMounts(context, new Map([["dav.example.test:80", { address: "127.0.0.1", port: Number(new URL(dav.url).port) }]]), env);
  const binds = [];
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function listenNoted(...args) {
    binds.push(typeof args[0] === "string" ? "socket" : "tcp");
    return listen.apply(this, args);
  };
  try {
    await mounts.check({ kind: "webdav", url: "http://dav.example.test/", user: "pat", password: "pw" });
  } finally {
    net.Server.prototype.listen = listen;
  }

  assert.deepEqual(binds, ["socket"]);
  assert.deepEqual(dav.asked, ["PROPFIND /Mercbot", "MKCOL /Mercbot/"]);
  // rclone may keep one connection for both requests, since its bytes pass as they are: each went to the storage.
  assert.deepEqual([...new Set(gateways[0].stats.recent.map(({ host, port, ok }) => `${host}:${port} ${ok}`))], ["dav.example.test:80 true"]);
  assert.equal(gateways[0].stats.refused, 0);
});

test("on a person's own copy, a WebDAV storage at a private address is reached directly, as before", { skip: toolboxSkip(["rclone"]) }, async (context) => {
  const dav = await standInWebdav(context);
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "mercbot-webdav-own-"));
  const mounts = createRemoteMounts({ env: ENV, dataDir, gateway: () => assert.fail("no gateway on a person's own copy") });
  context.after(async () => {
    await mounts.closeAll();
    await fs.rm(dataDir, { recursive: true, force: true });
  });

  await mounts.check({ kind: "webdav", url: dav.url.replace("127.0.0.1", "localhost"), user: "pat", password: "pw" });

  assert.deepEqual(dav.asked, ["PROPFIND /Mercbot", "MKCOL /Mercbot/"]);
});
