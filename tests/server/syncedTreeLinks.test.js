import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createSyncedTree } from "../../packages/files/src/server/syncedTree.js";
import { swapAfter } from "../support/swappedFolder.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// A working copy kept in step with remote storage (syncedTree.js, D-91) holds the links a bot's command made there
// (`ln -s ../../2/shared /files/shared/away`), which lead on this server wherever their text says: another home's folder.
// What the remote holds under such a link (written there by another server, where it's a real folder, or by whoever
// owns a home's own storage) is never fetched or made through it, so nothing lands in another home's folders. A
// stand-in remote, in memory, answers for the bucket.

/**
 * A remote holding `files` ({ path: text }) and the folders they're in; `fetched` names each file downloaded, `uploaded`
 * holds what each upload read from the file it was given.
 */
function memoryRemote(files) {
  const fetched = [];
  const uploaded = {};
  const folders = new Set();
  for (const file of Object.keys(files)) {
    const parts = file.split("/");
    for (let at = 1; at < parts.length; at += 1) folders.add(parts.slice(0, at).join("/"));
  }
  const under = (rel, prefix) => rel === prefix || rel.startsWith(`${prefix}/`);
  return {
    fetched,
    uploaded,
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
    upload: async (file, rel) => {
      uploaded[rel] = await readFile(file, "utf8");
      return `v-${rel}`;
    },
    remove: async () => {},
    makeDir: async () => {},
    removeDir: async () => {}
  };
}

test("a pull never fetches a file or makes a folder through a link in the working copy, and fetches the rest", async (context) => {
  const root = await tempFolder(context, "mercbot-synced-links-");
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

// A folder of the working copy swapped for a link after the pull looked for links (a bot's command can do it at any
// moment): what's fetched is moved in, and what went remotely removed, through the folder opened and checked to be the
// tree's own (fileStore.js openFolderIn), never through the link.
test("a pull never fetches a file through a folder swapped for a link after it looked for links", async (context) => {
  const root = await tempFolder(context, "mercbot-synced-swap-");
  const other = path.join(root, "homes", "2", "shared");
  await mkdir(path.join(root, "homes", "1", "shared", "d"), { recursive: true });
  await mkdir(other, { recursive: true });
  const remote = memoryRemote({ "homes/1/shared/d/planted.txt": "planted" });
  const tree = createSyncedTree({ root, remote });
  swapAfter(context, "lstat", path.join("d", "planted.txt"), { folder: path.join(root, "homes", "1", "shared", "d"), outside: other });
  await tree.pull("homes/1/shared");
  assert.deepEqual(await readdir(other), [], "nothing reached the other home's folder");
});

test("a pull never removes what went remotely through a folder swapped for a link after it looked for links", async (context) => {
  const root = await tempFolder(context, "mercbot-synced-swap-");
  const other = path.join(root, "homes", "2", "shared");
  await mkdir(path.join(root, "homes", "1", "shared", "d"), { recursive: true });
  await mkdir(other, { recursive: true });
  await writeFile(path.join(other, "old.txt"), "the other home's");
  const files = { "homes/1/shared/d/old.txt": "old" };
  const tree = createSyncedTree({ root, remote: memoryRemote(files) });
  await tree.pull("homes/1/shared");
  delete files["homes/1/shared/d/old.txt"];
  // The second look at d/old.txt is the pull's look for links on the way to it: the folder is swapped just after.
  swapAfter(context, "lstat", path.join("d", "old.txt"), { folder: path.join(root, "homes", "1", "shared", "d"), outside: other, nth: 2 });
  await tree.pull("homes/1/shared", { fresh: true });
  assert.equal(await readFile(path.join(other, "old.txt"), "utf8"), "the other home's");
});

// A push walks the working copy, then sends each file it found: a bot's command can swap a folder on the way for a link
// to a folder outside the tree (the server's own, another home's) once the walk has looked, and a file read by its path
// would then be the outside one, sent to this home's storage, where the bot reads it.
test("a push never sends a file through a folder swapped for a link after the walk found it", async (context) => {
  const root = await tempFolder(context, "mercbot-synced-push-");
  const other = path.join(root, "homes", "2", "shared");
  const folder = path.join(root, "homes", "1", "shared", "d");
  await mkdir(folder, { recursive: true });
  await mkdir(other, { recursive: true });
  await writeFile(path.join(folder, "secret.txt"), "the home's own");
  await writeFile(path.join(other, "secret.txt"), "the other home's");
  const remote = memoryRemote({});
  const tree = createSyncedTree({ root, remote });
  swapAfter(context, "readdir", path.join("shared", "d"), { folder, outside: other });
  await tree.push("homes/1/shared");
  assert.deepEqual(remote.uploaded, {}, "nothing was sent through the link");
  // The folder is the tree's own again: what's in it is sent.
  await rm(folder);
  await rename(`${folder}-was`, folder);
  await tree.push("homes/1/shared");
  assert.deepEqual(remote.uploaded, { "homes/1/shared/d/secret.txt": "the home's own" });
});
