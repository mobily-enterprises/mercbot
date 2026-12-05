import assert from "node:assert/strict";
import test from "node:test";
import { createAccountFilesCleanup } from "../../packages/files/src/server/accountFiles.js";

// A deleted account's homes go with it (JSKIT's account.deleting), and so do their files on Mercbot's own storage
// (packages/files accountFiles.js): only the homes the person owns, only those kept on Mercbot's storage, never one in
// the person's own storage, and nothing where Mercbot has no storage. Stand-ins record what was asked of them.
function cleanup({ available = true } = {}) {
  const removed = [];
  const listener = createAccountFilesCleanup({
    store: { available: async () => available, removeOwnFolder: async (homeId) => removed.push(homeId) },
    storageKinds: async (ids) => new Map(ids.filter((id) => id === "12").map((id) => [id, "drive"])),
    workspaces: {
      listForUserId: async () => [
        { id: "11", ownerUserId: "7" },
        { id: "12", ownerUserId: "7" },
        { id: "13", ownerUserId: "8" },
        { id: "14", ownerUserId: "7" }
      ]
    },
    options: { context: {} }
  });
  return { listener, removed };
}

test("empties the deleted person's own homes kept on Mercbot's storage, and no other home", async () => {
  const { listener, removed } = cleanup();
  await listener.handle({ type: "account.deleting", userId: "7", email: "ada@example.test" });
  assert.deepEqual(removed, ["11", "14"]);
});

test("answers account.deleting only", () => {
  const { listener } = cleanup();
  assert.deepEqual([listener.matches({ type: "account.deleting" }), listener.matches({ type: "account.deletion-check" })], [true, false]);
});

test("leaves everything where Mercbot has no storage", async () => {
  const { listener, removed } = cleanup({ available: false });
  await listener.handle({ type: "account.deleting", userId: "7" });
  assert.deepEqual(removed, []);
});
