import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createStorageSettings } from "../../packages/files/src/server/storageSettings.js";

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
    mounts: { folder: async () => { reached.push("mount"); return "/mounts/x"; } },
    drive: { accounts: async () => [] },
    moves: { start: async () => reached.push("move") },
    webdavPrivate: false,
    lookupAll: async (host) => {
      reached.push(`resolve ${host}`);
      return (answers[host] || []).map((address) => ({ address }));
    }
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
