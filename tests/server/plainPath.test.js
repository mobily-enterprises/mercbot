import assert from "node:assert/strict";
import test from "node:test";
import { createComputerFolders } from "../../packages/files/src/server/computerFolders.js";
import { plainPath } from "../../packages/files/src/server/syncedTree.js";

// A path the files keep or send is a plain one: some name, its parts never empty, "." or "..", nothing absolute, so it
// stays in the folder it is put in (a bucket's listing, a computer's files).
test("a plain path has names for parts; an empty, absolute, . or .. one is not", () => {
  assert.deepEqual(["a", "a/b.txt", "screenshots/x.png", ".hidden/a"].map(plainPath), [true, true, true, true]);
  assert.deepEqual(["", "/a", "a/", "a//b", ".", "..", "a/./b", "a/../b", "../a"].map(plainPath), [false, false, false, false, false, false, false, false, false]);
});

test("a computer's file sent to the bucket has a plain name; without one, its whole folder is sent", async () => {
  const pushed = [];
  const folders = createComputerFolders({
    base: "/nowhere",
    bucket: null,
    available: async () => true,
    unavailable: () => new Error("unavailable"),
    bucketFolder: async (rel) => rel,
    pushFolder: async (rel) => pushed.push(rel)
  });
  await folders.settleComputer("7", "screenshots/a.png");
  await folders.settleComputer("7");
  assert.deepEqual(pushed, ["rooms/7/screenshots/a.png", "rooms/7"]);
  for (const name of ["../8/screenshots/a.png", "screenshots/../../8", "/etc/passwd", "screenshots//a.png"]) {
    await assert.rejects(folders.settleComputer("7", name), { message: `A computer's file has a plain name: got ${name}.` }, name);
  }
  assert.deepEqual(pushed, ["rooms/7/screenshots/a.png", "rooms/7"], "nothing refused was sent");
});
