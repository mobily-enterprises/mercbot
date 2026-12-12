import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// Move to… across disks (fileCopies.js, D-120): where the folder can't be renamed into place because it is on another
// disk (a home's own storage mounted beside Mercbot's), it is copied there and then removed.

test("a folder moved across disks arrives whole with the same bytes, is gone from where it was, and every file is heard", async (context) => {
  const store = fileStoreIn(await tempFolder(context, "mercbot-across-disks-"));
  const home = store.homePlace(4);
  const bot = store.botPlace({ homeId: 4, botId: 2 });
  const files = { "Album/cat.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]), "Album/days/monday.txt": Buffer.from("Rome") };
  for (const [inner, bytes] of Object.entries(files)) {
    const real = await store.resolve(home, `/files/shared/${inner}`);
    await fs.mkdir(path.dirname(real), { recursive: true });
    await fs.writeFile(real, bytes);
  }
  await fs.mkdir(await store.resolve(bot, "/files/bot/Kept"), { recursive: true });
  const realRename = fs.rename;
  const renames = [];
  context.mock.method(fs, "rename", async (from, to) => {
    renames.push(to);
    if (renames.length === 1) throw Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" });
    return realRename(from, to);
  });
  const heard = [];
  const moved = await store.transfer({
    from: { place: home, path: "/files/shared/Album" },
    to: { place: bot, folder: "/files/bot/Kept" },
    move: true,
    each: async (inner, landed) => heard.push([inner, landed])
  });
  assert.deepEqual(moved, { path: "/files/bot/Kept/Album", folder: true });
  assert.equal(renames.length, 1, "the rename was tried once, then the folder was copied");
  for (const [inner, bytes] of Object.entries(files)) {
    assert.deepEqual(await fs.readFile(await store.resolve(bot, `/files/bot/Kept/${inner}`, { reading: true })), bytes, inner);
  }
  assert.equal(await fs.lstat(await store.resolve(home, "/files/shared/Album", { reading: true })).catch((error) => error.code), "ENOENT");
  assert.deepEqual(heard.sort(), [["cat.png", "/files/bot/Kept/Album"], ["days/monday.txt", "/files/bot/Kept/Album"]]);
});

test("a file moved across disks arrives with the same bytes and is gone from where it was", async (context) => {
  const store = fileStoreIn(await tempFolder(context, "mercbot-across-disks-"));
  const home = store.homePlace(4);
  const bot = store.botPlace({ homeId: 4, botId: 2 });
  const real = await store.resolve(home, "/files/shared/plan.txt");
  await fs.mkdir(path.dirname(real), { recursive: true });
  await fs.writeFile(real, "Rome in May");
  context.mock.method(fs, "rename", async () => { throw Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" }); });
  const heard = [];
  const moved = await store.transfer({ from: { place: home, path: "/files/shared/plan.txt" }, to: { place: bot, folder: "/files/bot" }, move: true, each: async (inner, landed) => heard.push([inner, landed]) });
  assert.deepEqual(moved, { path: "/files/bot/plan.txt", folder: false });
  assert.equal(await fs.readFile(await store.resolve(bot, "/files/bot/plan.txt", { reading: true }), "utf8"), "Rome in May");
  assert.equal(await fs.lstat(real).catch((error) => error.code), "ENOENT");
  assert.deepEqual(heard, [["", "/files/bot/plan.txt"]]);
});
