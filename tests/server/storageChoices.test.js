import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { seal, vaultKey } from "../../packages/account/src/server/vaultCrypto.js";
import { createStorageSettings } from "../../packages/files/src/server/storageSettings.js";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// A home's choice of where its files live (storageSettings.js choose, D-26, D-80): a kind it doesn't know and a WebDAV
// address that isn't one are refused before any storage is reached; a WebDAV password left empty keeps the saved one only
// for the same address and username; a choice of the same place saves without moving anything and stops the old
// mount; and a Google Drive whose Mercbot folder was deleted for good is why the files can't be moved. The home's row,
// its mounts, its Drive and its moves are stand-ins that keep what they're given and answer as the real ones do.
const ENV = { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") };
// A request in home 7, as Settings → Files sends it.
const OPTIONS = { context: { workspace: { id: "7" } } };
const DAV = "https://dav.example.com/remote.php/dav";
const said = (error) => ({ status: error.status, code: error.code, message: error.message });

/**
 * The storage settings of home 7, whose file_storage row is `kind` with `settings` (sealed here), or none: what each
 * stand-in was asked, in `reached`, and the row as it was last kept, in `row()`.
 */
function homeSeven({ kind = null, settings = {}, look = null } = {}) {
  let row = kind ? { kind, settings: seal(settings, vaultKey(ENV)), move: null, moveStatus: null } : null;
  const reached = [];
  const fileStorage = {
    queryAll: async () => (row ? [row] : []),
    withTransaction: async (_options, work) => work({}),
    createMany: async ([made]) => {
      row ??= { ...made, move: null, moveStatus: null };
    },
    lockWhere: async () => [row],
    patchWhere: async (_where, patch) => {
      row = { ...row, ...patch };
      return [];
    }
  };
  const storage = createStorageSettings({
    fileStorage,
    systemContext: () => ({ forWorkspace: () => ({}) }),
    env: ENV,
    mounts: {
      check: async (checked) => reached.push(["check", checked]),
      stop: async (homeId) => reached.push(["stop", homeId])
    },
    drive: {
      accounts: async () => [],
      prepare: async () => reached.push(["drive prepare"]),
      ready: async () => reached.push(["drive ready"]),
      look: async () => (reached.push(["drive look"]), look)
    },
    moves: { start: async (homeId, target) => reached.push(["move", homeId, target]) },
    sealed: sealedValuesFor(ENV)
  });
  const opened = (kept) => sealedValuesFor(ENV).open(kept.settings, "file_storage:settings", "7");
  return { storage, reached, row: async () => (row ? { kind: row.kind, ...await opened(row) } : null) };
}

const onWebdav = { kind: "webdav", settings: { url: DAV, user: "pat", password: "first-password", vendor: "other" } };

test("choosing a kind of storage Mercbot doesn't know is refused before any storage is reached", async () => {
  const { storage, reached } = homeSeven();
  await assert.rejects(storage.choose("7", { kind: "dropbox", url: DAV }, OPTIONS), (error) => {
    assert.deepEqual(said(error), { status: 400, code: "files_storage_kind_unknown", message: "Choose Mercbot's storage, Google Drive or your own." });
    return true;
  });
  assert.deepEqual(reached, []);
});

test("a WebDAV address that isn't an http or https address is refused before it's checked", async () => {
  const { storage, reached } = homeSeven();
  for (const url of ["ftp://nas.example.com/dav", "dav.example.com/dav", "https://", "", "https://dav.example.com/my files"]) {
    await assert.rejects(storage.choose("7", { kind: "webdav", url, user: "pat", password: "pw" }, OPTIONS), (error) => {
      assert.deepEqual(said(error), { status: 400, code: "files_storage_url_invalid", message: "Enter the storage's address, starting with https://." }, url);
      return true;
    });
  }
  assert.deepEqual(reached, []);
});

test("a WebDAV password left empty for the same address and username is the saved one", async () => {
  const { storage, reached, row } = homeSeven(onWebdav);
  await storage.choose("7", { kind: "webdav", url: DAV, user: "pat", password: "" }, OPTIONS);
  assert.deepEqual(reached[0], ["check", { url: DAV, user: "pat", password: "first-password", vendor: "other" }]);
  assert.equal((await row()).password, "first-password");
});

test("a WebDAV password left empty for another username is empty, never the saved one", async () => {
  const { storage, reached } = homeSeven(onWebdav);
  await storage.choose("7", { kind: "webdav", url: DAV, user: "sam", password: "" }, OPTIONS);
  assert.deepEqual(reached[0], ["check", { url: DAV, user: "sam", password: "", vendor: "other" }]);
});

test("a WebDAV password left empty for another address is empty, never the saved one", async () => {
  const { storage, reached } = homeSeven(onWebdav);
  await storage.choose("7", { kind: "webdav", url: "https://other.example.com/dav", user: "pat", password: "" }, OPTIONS);
  assert.deepEqual(reached[0], ["check", { url: "https://other.example.com/dav", user: "pat", password: "", vendor: "other" }]);
});

test("choosing the same WebDAV storage again saves its settings, moves nothing and stops the old mount once", async () => {
  const { storage, reached, row } = homeSeven(onWebdav);
  const chosen = await storage.choose("7", { kind: "webdav", url: DAV, user: "pat", password: "new-password", vendor: "nextcloud" }, OPTIONS);
  assert.deepEqual(reached, [["check", { url: DAV, user: "pat", password: "new-password", vendor: "nextcloud" }], ["stop", "7"]]);
  assert.deepEqual(await row(), { kind: "webdav", url: DAV, user: "pat", password: "new-password", vendor: "nextcloud" });
  assert.deepEqual(chosen, { kind: "webdav", url: DAV, user: "pat", vendor: "nextcloud", driveAccounts: [], move: null, webdav: true });
});

test("choosing other WebDAV storage moves the home's files there, once the storage they're in now answers", async () => {
  const { storage, reached } = homeSeven(onWebdav);
  await storage.choose("7", { kind: "webdav", url: DAV, user: "sam", password: "sams-password" }, OPTIONS);
  assert.deepEqual(reached, [
    ["check", { url: DAV, user: "sam", password: "sams-password", vendor: "other" }],
    ["check", { kind: "webdav", url: DAV, user: "pat", password: "first-password", vendor: "other" }],
    ["move", "7", { kind: "webdav", url: DAV, user: "sam", password: "sams-password", vendor: "other" }]
  ]);
});

test("a home whose Google Drive folder was deleted for good can't move its files, and says it was deleted", async () => {
  const drive = { accountId: "41", folderId: "folder-1", folderName: "Mercbot – Harbour", label: "pat@example.com", userId: "5" };
  const { storage, reached } = homeSeven({ kind: "drive", settings: drive, look: { folder: "missing", used: 0, limit: null } });
  await assert.rejects(storage.choose("7", { kind: "mercbot" }, OPTIONS), (error) => {
    assert.deepEqual({ ...said(error), params: error.params }, {
      status: 409,
      code: "files_storage_source_unreadable",
      message: "Mercbot can't read this home's files where they are now, so it can't move them. Mercbot's folder “Mercbot – Harbour” " +
        "was deleted from pat@example.com's Google Drive, with the files in it. Fix that first, or switch without them: they stay where they are.",
      params: { reason: "files_storage_drive_folder_missing" }
    });
    return true;
  });
  assert.deepEqual(reached, [["drive ready"], ["drive look"]], "nothing moves");
});

test("a home whose Google Drive folder was deleted for good may switch without its files", async () => {
  const drive = { accountId: "41", folderId: "folder-1", folderName: "Mercbot – Harbour", label: "pat@example.com", userId: "5" };
  const { storage, reached, row } = homeSeven({ kind: "drive", settings: drive, look: { folder: "missing", used: 0, limit: null } });
  const chosen = await storage.choose("7", { kind: "mercbot", withoutFiles: true }, OPTIONS);
  assert.deepEqual(reached, [["drive ready"], ["drive look"], ["stop", "7"]]);
  assert.deepEqual(await row(), { kind: "mercbot" });
  assert.deepEqual(chosen, { kind: "mercbot", driveAccounts: [], move: null, webdav: true });
});
