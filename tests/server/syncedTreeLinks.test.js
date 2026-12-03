import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createSyncedTree } from "../../packages/files/src/server/syncedTree.js";

// A working copy kept in step with remote storage (syncedTree.js, D-91) holds the links a bot's command made there
// (`ln -s ../../2/shared /files/shared/away`), which lead on this server wherever their text says: another home's folder.
// What the remote holds under such a link (written there by another server, where it's a real folder, or by whoever
// owns a home's own storage) is never fetched or made through it, so nothing lands in another home's folders. A
// stand-in remote, in memory, answers for the bucket.

/** A remote holding `files` ({ path: text }) and the folders they're in; `fetched` names each file downloaded. */
function memoryRemote(files) {
  const fetched = [];
  const folders = new Set();
  for (const file of Object.keys(files)) {
    const parts = file.split("/");
    for (let at = 1; at < parts.length; at += 1) folders.add(parts.slice(0, at).join("/"));
  }
  const under = (rel, prefix) => rel === prefix || rel.startsWith(`${prefix}/`);
  return {
    fetched,
    list: async (prefix) => [
      ...[...folders].filter((dir) => under(dir, prefix)).map((dir) => ({ path: dir, dir: true })),
      ...Object.keys(files).filter((file) => under(file, prefix)).map((file) => ({ path: file, size: files[file].length, version: `v-${file}` }))
    ],
    download: async (rel, file) => {
      if (!(rel in files)) return null;
      fetched.push(rel);
      await writeFile(file, files[rel]);
      return `v-${rel}`;
    },
    upload: async () => "",
    remove: async () => {},
    makeDir: async () => {},
    removeDir: async () => {}
  };
}

test("a pull never fetches a file or makes a folder through a link in the working copy, and fetches the rest", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mercbot-synced-links-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const other = path.join(root, "homes", "2", "shared");
  await mkdir(path.join(root, "homes", "1", "shared"), { recursive: true });
  await mkdir(other, { recursive: true });
  await symlink("../../2/shared", path.join(root, "homes", "1", "shared", "away"));
  const remote = memoryRemote({
    "homes/1/shared/away/planted.txt": "planted",
    "homes/1/shared/away/deeper/also.txt": "also",
    "homes/1/shared/notes.txt": "notes"
  });
  const tree = createSyncedTree({ root, remote });

  await tree.pull("homes/1/shared");
  assert.deepEqual(await readdir(other), [], "nothing reached the other home's folder");
  assert.deepEqual(remote.fetched, ["homes/1/shared/notes.txt"], "only the file in the home's own folder was fetched");
  assert.equal(await readFile(path.join(root, "homes", "1", "shared", "notes.txt"), "utf8"), "notes");

  assert.equal(await tree.fetch("homes/1/shared/away/planted.txt"), null, "fetched alone, it isn't either");
  assert.deepEqual(await readdir(other), []);
  assert.deepEqual(remote.fetched, ["homes/1/shared/notes.txt"]);
});
