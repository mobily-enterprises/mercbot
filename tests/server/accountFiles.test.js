import assert from "node:assert/strict";
import test from "node:test";
import { createAccountFilesCleanup } from "../../packages/files/src/server/accountFiles.js";

// A deleted account's homes go with it (JSKIT's account.deleting), and so do their files on Mercbot's own storage
// (packages/files accountFiles.js): only the homes the person owns, only those kept on Mercbot's storage, never one in
// the person's own storage. While Mercbot's storage can't be reached the deletion is refused, as nothing could find those
// files once the homes have gone. Stand-ins record what was asked of them.
function cleanup({ available = true, homes = null } = {}) {
  const removed = [];
  const listener = createAccountFilesCleanup({
    store: { available: async () => available, removeOwnFolder: async (homeId) => removed.push(homeId) },
    storageKinds: async (ids) => new Map(ids.filter((id) => id === "12").map((id) => [id, "drive"])),
    workspaces: {
      listForUserId: async () => homes ?? [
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

test("answers account.deletion-check and account.deleting", () => {
  const { listener } = cleanup();
  assert.deepEqual([listener.matches({ type: "account.deleting" }), listener.matches({ type: "account.deletion-check" })], [true, true]);
});

const UNAVAILABLE = {
  statusCode: 503,
  code: "files_unavailable",
  message: "Your homes' files can't be removed right now, so your account wasn't deleted. Try again in a few minutes."
};

test("refuses the deletion check while Mercbot's files storage is unavailable", async () => {
  const { listener, removed } = cleanup({ available: false });
  await assert.rejects(listener.handle({ type: "account.deletion-check", userId: "7" }), UNAVAILABLE);
  assert.deepEqual(removed, []);
});

test("lets the deletion check pass with no owned home on Mercbot's storage, whether or not it is available", async () => {
  const { listener, removed } = cleanup({ available: false, homes: [{ id: "12", ownerUserId: "7" }, { id: "13", ownerUserId: "8" }] });
  await listener.handle({ type: "account.deletion-check", userId: "7" });
  assert.deepEqual(removed, []);
});

test("the deletion check removes nothing while the storage is available", async () => {
  const { listener, removed } = cleanup();
  await listener.handle({ type: "account.deletion-check", userId: "7" });
  assert.deepEqual(removed, []);
});

test("throws on account.deleting while Mercbot's files storage is unavailable, removing nothing", async () => {
  const { listener, removed } = cleanup({ available: false });
  await assert.rejects(listener.handle({ type: "account.deleting", userId: "7" }), UNAVAILABLE);
  assert.deepEqual(removed, []);
});
