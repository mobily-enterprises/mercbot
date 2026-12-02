import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { seal, vaultKey } from "../../../packages/account/src/server/vaultCrypto.js";
import { toolsDir } from "../../../packages/files/src/server/gvisor.js";
import { createFilesRuntime } from "../../../packages/files/src/server/filesRuntime.js";
import { createStorageSettings } from "../../../packages/files/src/server/storageSettings.js";
import { toolboxSkip } from "../../support/toolbox.mjs";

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
  const storage = createStorageSettings({
    fileStorage: { queryAll: async () => (row ? [row] : []) },
    systemContext: () => ({ forWorkspace: () => ({}) }),
    env: ENV,
    mounts: { folder: async (homeId, settings) => `/mounts/${homeId}/${settings.kind}` },
    drive: { accounts: async () => [] },
    moves: { start: async (homeId, target) => started.push({ homeId, target }) },
    webdav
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
  const files = createFilesRuntime({ resources: {}, systemContext: () => ({}), env: { ...ENV, MERCBOT_DATA_DIR: dir }, integrations: {}, mediaCheck: null, config });
  context.after(async () => {
    await files.mounts.closeAll();
    await fs.rm(dir, { recursive: true, force: true });
  });

  await assert.rejects(files.storage.choose("7", { kind: "webdav", url: "https://nas.example.com/dav/" }, OPTIONS), { code: "files_storage_webdav_off" });
});
