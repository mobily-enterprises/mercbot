import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createStorageSettings } from "../../packages/files/src/server/storageSettings.js";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// A copy built on Mercbot that serves many people keeps WebDAV storage but only on the public internet (D-208, amended:
// `webdavStorage: { privateAddresses: false }` in config/extensions.js): a WebDAV address that is, or resolves to, a
// private, loopback or link-local address is refused before Mercbot reaches it. A person's own copy allows them (a NAS
// at home): toolbox/webdavStorage.toolbox.js saves one on 127.0.0.1. Names resolve through a stand-in resolver; no request
// leaves the test.
const OPTIONS = { context: {} };

/** A home's storage settings that refuse private addresses, resolving names as `answers` says; `reached` lists any check. */
function publicOnly(answers) {
  const reached = [];
  const storage = createStorageSettings({
    fileStorage: { queryAll: async () => [] },
    systemContext: () => ({ forWorkspace: () => ({}) }),
    env: { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") },
    mounts: {
      folder: async () => { reached.push("mount"); return "/mounts/x"; },
      // The storage's own check: here it ends the choice, having noted that it was reached.
      check: async (settings) => {
        reached.push(`check ${settings.url}`);
        throw new Error("The storage's own check was reached.");
      }
    },
    drive: { accounts: async () => [] },
    moves: { start: async () => reached.push("move") },
    webdavPrivate: false,
    lookupAll: async (host) => {
      reached.push(`resolve ${host}`);
      return (answers[host] || []).map((address) => ({ address }));
    },
    sealed: sealedValuesFor({ MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") })
  });
  return { storage, reached };
}

const refused = {
  status: 400,
  code: "files_storage_webdav_private",
  message: "That address is on a private network, which this copy of Mercbot doesn't reach. Use your storage's address on the internet."
};

test("where private addresses are off, a WebDAV address on a private or loopback network is refused before it is reached", async () => {
  const { storage, reached } = publicOnly({ "nas.example.com": ["192.168.1.20"], "mixed.example.com": ["93.184.216.34", "10.0.0.5"], localhost: ["127.0.0.1", "::1"] });
  for (const url of ["http://127.0.0.1:8080/dav", "https://10.1.2.3/dav", "http://[::1]/dav", "https://nas.example.com/dav", "https://mixed.example.com/dav", "http://localhost/dav"]) {
    await assert.rejects(storage.choose("7", { kind: "webdav", url, user: "pat", password: "pw" }, OPTIONS), (error) => {
      assert.deepEqual({ status: error.status, code: error.code, message: error.message }, refused, url);
      return true;
    });
  }
  assert.deepEqual(reached, ["resolve nas.example.com", "resolve mixed.example.com", "resolve localhost"]);
});

test("where private addresses are off, a WebDAV address on the internet, or a name that doesn't resolve, goes on to the storage's own check", async () => {
  const { storage, reached } = publicOnly({ "dav.example.com": ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"] });
  for (const url of ["https://dav.example.com/remote.php/dav", "https://93.184.216.34/dav", "https://nowhere.example.invalid/dav"]) {
    await assert.rejects(storage.choose("7", { kind: "webdav", url, user: "pat", password: "pw" }, OPTIONS), { message: "The storage's own check was reached." }, url);
  }
  assert.deepEqual(reached, [
    "resolve dav.example.com", "check https://dav.example.com/remote.php/dav",
    "check https://93.184.216.34/dav",
    "resolve nowhere.example.invalid", "check https://nowhere.example.invalid/dav"
  ]);
});
