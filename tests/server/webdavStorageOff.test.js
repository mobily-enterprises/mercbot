import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { seal, vaultKey } from "../../packages/account/src/server/vaultCrypto.js";
import { createFilesRuntime } from "../../packages/files/src/server/filesRuntime.js";
import { createStorageSettings } from "../../packages/files/src/server/storageSettings.js";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// A copy built on Mercbot can turn WebDAV storage off (D-208, `webdavStorage` in config/extensions.js): saving a home's
// own WebDAV storage is then refused before Mercbot reaches the address, and a home already on WebDAV keeps its files
// there until it chooses another place. Nothing here runs rclone: with WebDAV on, the check and the move are
// tests/server/toolbox/webdavStorage.toolbox.js's. The WebDAV storage is a stand-in on this machine that keeps what it
// was asked.
const ENV = { PATH: process.env.PATH, MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
const OPTIONS = { context: {} };

/** A WebDAV storage at `url`: `asked` keeps each request's method and path. */
async function standInWebdav(context) {
  const asked = [];
  const server = createServer((request, response) => {
    asked.push(`${request.method} ${request.url}`);
    request.resume();
    response.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}/`, asked };
}

/**
 * A home's storage settings on a copy with WebDAV storage off, with its home's row (`row`, or none: Mercbot's storage)
 * and the moves it starts (`started`). A check of the storage would be a refusal reaching it: it fails the test.
 */
function storageSettings({ row = null } = {}) {
  const started = [];
  const storage = createStorageSettings({
    fileStorage: { queryAll: async () => (row ? [row] : []) },
    systemContext: () => ({ forWorkspace: () => ({}) }),
    env: ENV,
    mounts: { folder: async (homeId, settings) => `/mounts/${homeId}/${settings.kind}`, check: async () => assert.fail("the storage was checked") },
    drive: { accounts: async () => [] },
    moves: { start: async (homeId, target) => started.push({ homeId, target }) },
    webdav: false,
    sealed: sealedValuesFor(ENV)
  });
  return { storage, started };
}

test("with WebDAV storage off, saving a home's own WebDAV storage is refused before its address is reached", async (context) => {
  const dav = await standInWebdav(context);
  const { storage, started } = storageSettings();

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
  const { storage } = storageSettings({ row });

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
