import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createSyncedTree } from "../../packages/files/src/server/syncedTree.js";
import { tempFolder } from "../support/tempFolder.mjs";

// A working copy of remote storage (syncedTree.js, D-91): pulls of one folder asked while one runs share it, and a fresh
// one asked meanwhile runs once more after it; a path that changed kind here reaches the remote as its new kind; and
// pushing every scope answers each scope's failure while the others go on. The remote is a stand-in that keeps what it's
// sent in memory and notes each call, as the files bucket's and rclone's remotes answer.

/**
 * A remote holding `files` (tree path → text) and `dirs`: each call noted in `calls` as `[method, path]`. `gate`, when
 * given, holds the next list's answer, what the remote held as it was asked, until the test opens it; `failUpload(rel)`
 * says whether an upload fails.
 */
function standInRemote({ files = {}, dirs = [], failUpload = () => false } = {}) {
  const kept = new Map(Object.entries(files));
  const folders = new Set(dirs);
  const calls = [];
  let versions = 0;
  const remote = {
    calls,
    kept,
    gate: null,
    async list(prefix) {
      calls.push(["list", prefix]);
      const under = (rel) => rel === prefix || rel.startsWith(`${prefix}/`);
      const answer = [
        ...[...folders].filter(under).map((rel) => ({ path: rel, dir: true })),
        ...[...kept].filter(([rel]) => under(rel)).map(([rel, text]) => ({ path: rel, size: text.length, version: `v-${rel}-${text}` }))
      ];
      const held = remote.gate;
      remote.gate = null;
      await held;
      return answer;
    },
    async download(rel, file) {
      calls.push(["download", rel]);
      if (!kept.has(rel)) return null;
      await fs.writeFile(file, kept.get(rel));
      return `v-${rel}-${kept.get(rel)}`;
    },
    async upload(file, rel) {
      calls.push(["upload", rel]);
      if (failUpload(rel)) throw new Error(`The storage refused ${rel}.`);
      kept.set(rel, await fs.readFile(file, "utf8"));
      versions += 1;
      return `up-${versions}`;
    },
    async remove(rel) {
      calls.push(["remove", rel]);
      kept.delete(rel);
    },
    async makeDir(rel) {
      calls.push(["makeDir", rel]);
      folders.add(rel);
    },
    async removeDir(rel) {
      calls.push(["removeDir", rel]);
      folders.delete(rel);
    }
  };
  return remote;
}

/** A gate the test opens: `wait` resolves once `open()` is called. */
function gate() {
  let open;
  const wait = new Promise((resolve) => (open = resolve));
  return { wait, open };
}

const lists = (remote) => remote.calls.filter(([method]) => method === "list").length;

test("two pulls of a folder asked together share one look at the remote", async (context) => {
  const root = await tempFolder(context, "mercbot-tree-pulls-");
  const remote = standInRemote({ files: { "homes/3/shared/a.txt": "a" }, dirs: ["homes/3/shared"] });
  const tree = createSyncedTree({ root, remote, now: () => 0 });
  const held = gate();
  remote.gate = held.wait;
  const first = tree.pull("homes/3/shared");
  const second = tree.pull("homes/3/shared");
  held.open();
  await Promise.all([first, second]);
  assert.equal(lists(remote), 1);
  assert.equal(await fs.readFile(path.join(root, "homes/3/shared/a.txt"), "utf8"), "a");
});

test("fresh pulls asked while one runs make one more look at the remote after it, however many are asked", async (context) => {
  const root = await tempFolder(context, "mercbot-tree-fresh-");
  const remote = standInRemote({ files: { "homes/3/shared/a.txt": "a" }, dirs: ["homes/3/shared"] });
  const tree = createSyncedTree({ root, remote, now: () => 0 });
  const held = gate();
  remote.gate = held.wait;
  const running = tree.pull("homes/3/shared");
  const fresh = [1, 2, 3].map(() => tree.pull("homes/3/shared", { fresh: true }));
  // The first look has been asked: what changes remotely now is what only the one after it brings.
  while (!lists(remote)) await new Promise((resolve) => setImmediate(resolve));
  remote.kept.set("homes/3/shared/b.txt", "b");
  held.open();
  await Promise.all([running, ...fresh]);
  assert.equal(lists(remote), 2);
  assert.equal(await fs.readFile(path.join(root, "homes/3/shared/b.txt"), "utf8"), "b");
});

test("a file that became a folder here is removed remotely before its folder is made there", async (context) => {
  const root = await tempFolder(context, "mercbot-tree-file-folder-");
  const remote = standInRemote({ files: { "homes/3/shared/plans": "a file" }, dirs: ["homes/3/shared"] });
  const tree = createSyncedTree({ root, remote, now: () => 0 });
  await tree.pull("homes/3/shared");
  await fs.rm(path.join(root, "homes/3/shared/plans"));
  await fs.mkdir(path.join(root, "homes/3/shared/plans"));
  await fs.writeFile(path.join(root, "homes/3/shared/plans/week.txt"), "week");
  remote.calls.length = 0;
  await tree.push("homes/3/shared");
  assert.deepEqual(remote.calls, [
    ["remove", "homes/3/shared/plans"],
    ["makeDir", "homes/3/shared/plans"],
    ["upload", "homes/3/shared/plans/week.txt"]
  ]);
});

test("a folder that became a file here is removed remotely before the file is sent", async (context) => {
  const root = await tempFolder(context, "mercbot-tree-folder-file-");
  const remote = standInRemote({ dirs: ["homes/3/shared", "homes/3/shared/plans"] });
  const tree = createSyncedTree({ root, remote, now: () => 0 });
  await tree.pull("homes/3/shared");
  await fs.rmdir(path.join(root, "homes/3/shared/plans"));
  await fs.writeFile(path.join(root, "homes/3/shared/plans"), "now a file");
  remote.calls.length = 0;
  await tree.push("homes/3/shared");
  assert.deepEqual(remote.calls, [
    ["removeDir", "homes/3/shared/plans"],
    ["upload", "homes/3/shared/plans"]
  ]);
  assert.equal(remote.kept.get("homes/3/shared/plans"), "now a file");
});

test("pushing every scope answers the one that failed and sends the others", async (context) => {
  const root = await tempFolder(context, "mercbot-tree-push-all-");
  const remote = standInRemote({ failUpload: (rel) => rel.startsWith("homes/3/") });
  const tree = createSyncedTree({ root, remote, now: () => 0 });
  await fs.mkdir(path.join(root, "homes/3"), { recursive: true });
  await fs.mkdir(path.join(root, "homes/4"), { recursive: true });
  await fs.writeFile(path.join(root, "homes/3/notes.txt"), "three");
  await fs.writeFile(path.join(root, "homes/4/notes.txt"), "four");
  const failures = await tree.pushAll();
  assert.deepEqual(failures.map(({ scope, error }) => [scope, error.message]), [["homes/3", "The storage refused homes/3/notes.txt."]]);
  assert.equal(remote.kept.get("homes/4/notes.txt"), "four");
});
