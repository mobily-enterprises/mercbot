import assert from "node:assert/strict";
import fsCallbacks from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// Move to… across disks (fileCopies.js carry, EXDEV): once the folder is copied, its source is removed. A bot's command
// may swap one of its folders for a link while that happens; the removal must take the link away, never what it leads
// to. The swap is made as the removal reaches the folder: Node's recursive removal looks at a folder by its path
// (lstat), then lists it by the same path (readdir, so through a link put there meanwhile); a removal through folders
// opened without following links opens it (open). Node's removal takes fs's own functions when it's first used, so the
// hook on readdir is set before anything in this file removes a folder.
let onList = null;
const realReaddir = fsCallbacks.readdir;
fsCallbacks.readdir = function readdir(at, ...rest) {
  onList?.(String(at));
  return realReaddir.call(this, at, ...rest);
};

test("a folder swapped for a link while a move across disks removes its source has the link removed, never what it leads to", async (context) => {
  const store = fileStoreIn(await tempFolder(context, "mercbot-across-disks-links-"));
  const home = store.homePlace(4);
  const bot = store.botPlace({ homeId: 4, botId: 2 });
  const files = { "Album/cat.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]), "Album/days/monday.txt": Buffer.from("Rome") };
  for (const [inner, bytes] of Object.entries(files)) {
    const real = await store.resolve(home, `/files/shared/${inner}`);
    await fs.mkdir(path.dirname(real), { recursive: true });
    await fs.writeFile(real, bytes);
  }
  await fs.mkdir(await store.resolve(bot, "/files/bot/Kept"), { recursive: true });
  // Another home's folder, which the link leads to.
  const theirs = await store.resolve(store.homePlace(5), "/files/shared/Private");
  await fs.mkdir(theirs, { recursive: true });
  await fs.writeFile(path.join(theirs, "secret.txt"), "the other home's");

  const days = await store.resolve(home, "/files/shared/Album/days");
  const arrived = await store.resolve(bot, "/files/bot/Kept/Album/days/monday.txt");
  let swapped = false;
  const swap = (at) => {
    if (swapped || !at.endsWith("/days") || !fsCallbacks.existsSync(arrived)) return;
    swapped = true;
    fsCallbacks.rmSync(days, { recursive: true });
    fsCallbacks.symlinkSync(theirs, days);
  };
  onList = swap;
  context.after(() => {
    onList = null;
  });
  const realOpen = fs.open;
  context.mock.method(fs, "open", async (at, ...rest) => {
    swap(String(at));
    return realOpen(at, ...rest);
  });
  const realRename = fs.rename;
  context.mock.method(fs, "rename", async (from, to) => {
    if (String(to).endsWith("/Album")) throw Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" });
    return realRename(from, to);
  });

  const moved = await store.transfer({ from: { place: home, path: "/files/shared/Album" }, to: { place: bot, folder: "/files/bot/Kept" }, move: true })
    .catch((error) => error);

  assert.equal(swapped, true, "the folder was swapped for a link as the removal reached it");
  assert.deepEqual(await fs.readdir(theirs), ["secret.txt"], "the other home's folder keeps its file");
  assert.equal(await fs.readFile(path.join(theirs, "secret.txt"), "utf8"), "the other home's");
  assert.equal(await fs.lstat(await store.resolve(home, "/files/shared/Album", { reading: true })).catch((error) => error.code), "ENOENT", "the source, link and all, is gone");
  assert.deepEqual(await fs.readFile(arrived), files["Album/days/monday.txt"], "and the copy arrived whole");
  assert.deepEqual(moved, { path: "/files/bot/Kept/Album", folder: true });
});
