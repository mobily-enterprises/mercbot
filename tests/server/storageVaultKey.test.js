import assert from "node:assert/strict";
import test from "node:test";
import { createFileMoves } from "../../packages/files/src/server/fileMoves.js";
import { createStorageSettings } from "../../packages/files/src/server/storageSettings.js";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// A home's storage choice is sealed with the vault key (D-26, D-80): a server without one can neither open the home's
// storage nor start moving its files, and says so in the same words either way. The handles are stand-ins that only
// answer; nothing here reaches a database or a storage.
const refusal = {
  status: 503,
  code: "files_storage_vault_key_missing",
  message: "This home's storage can't be opened: this server has no vault key."
};
const systemContext = () => ({ forWorkspace: () => ({}) });
const said = (error) => ({ status: error.status, code: error.code, message: error.message });

test("a server with no vault key refuses to open a home's own storage, saying it has no vault key", async () => {
  const reached = [];
  const storage = createStorageSettings({
    fileStorage: { queryAll: async () => [{ kind: "webdav", settings: "sealed" }] },
    systemContext,
    env: {},
    mounts: { folder: async () => reached.push("mount") },
    drive: {},
    moves: {},
    sealed: sealedValuesFor({})
  });
  await assert.rejects(storage.folder("7"), (error) => {
    assert.deepEqual(said(error), refusal);
    return true;
  });
  assert.deepEqual(reached, [], "no storage is reached");
});

test("a server with no vault key refuses to start moving a home's files, saying it has no vault key", async () => {
  const reached = [];
  const moves = createFileMoves({
    fileStorage: { withTransaction: async () => reached.push("transaction"), raw: () => null },
    systemContext,
    env: {},
    store: {},
    mounts: {},
    drive: {},
    runs: {},
    sealed: sealedValuesFor({})
  });
  await assert.rejects(moves.start("7", { kind: "mercbot" }, { context: {} }), (error) => {
    assert.deepEqual(said(error), refusal);
    return true;
  });
  assert.deepEqual(reached, [], "nothing is written");
});
