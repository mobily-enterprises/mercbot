import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { __testables } from "../../packages/files/src/server/shell.js";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

const { changedIn, changedFilesOf } = __testables;
const at = (minute) => new Date(Date.UTC(2026, 11, 2, 9, minute)).toISOString();

test("a command's changed files are the newest across the chat's, the bot's and the home's folders, at most the limit", () => {
  // The chat's folder lists newest first, as each folder does; the page the command edited in the bot's folder is newer
  // than all of them, so it is among the newest two though the chat's folder alone has more than two changes.
  const listing = {
    chat: [{ path: "/files/chat/c3", modified: at(3) }, { path: "/files/chat/c2", modified: at(2) }, { path: "/files/chat/c1", modified: at(1) }],
    bot: [{ path: "/files/bot/page.html", modified: at(9) }],
    shared: [{ path: "/files/shared/old.txt", modified: at(0) }]
  };
  assert.deepEqual(changedIn(listing, Date.parse(at(1)), 2), ["/files/bot/page.html", "/files/chat/c3"]);
});

// The bots' listing stops a folder's walk at 5,000 files (fileStore.js), and a command's project often holds more (a
// node_modules it installed): what the command wrote past them is still among its changed files, so it gets its card.
test("a file a command wrote past a folder's first 5,000 files is among its changed files", async (context) => {
  const store = fileStoreIn(await tempFolder(context, "mercbot-changed-"));
  const place = store.placeFor({ homeId: 3, chatId: 12, chatKind: "public", botId: 7 });
  const { chat } = await store.prepare(place);
  const old = new Date(Date.UTC(2025, 0, 1));
  await fs.mkdir(path.join(chat, "aaa-modules"));
  for (let index = 0; index < 5001; index += 1) {
    const file = path.join(chat, "aaa-modules", `m${index}.js`);
    await fs.writeFile(file, "");
    await fs.utimes(file, old, old);
  }
  const since = Date.now();
  await fs.mkdir(path.join(chat, "zzz-out"));
  await fs.writeFile(path.join(chat, "zzz-out", "chart.png"), "picture");
  await fs.mkdir(path.join(chat, ".git"));
  await fs.writeFile(path.join(chat, ".git", "index"), "hidden");
  // The disk hands every folder over in name order, so the big folder is walked first.
  const readdir = fs.readdir;
  const nameOf = (entry) => (typeof entry === "string" ? entry : entry.name);
  context.mock.method(fs, "readdir", async (...args) => (await readdir(...args)).sort((left, right) => nameOf(left).localeCompare(nameOf(right))));
  assert.deepEqual((await store.list(place)).partial, ["chat"], "the listing stopped in the chat's folder");
  assert.deepEqual(await changedFilesOf(store, place, since, 50), ["/files/chat/zzz-out/chart.png"], "found, and hidden files left out as the listing leaves them");
});

/** A file at `file` (a real path), its folder made, changed `at` (a Date). */
async function fileAt(file, at = new Date()) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "x");
  await fs.utimes(file, at, at);
}

// A command only reads Database files (D-130): only the apps' data gate writes there, as anyone in the home attaches a
// file to a record, which is checked on its way in (D-90). One written while a command ran is never the command's.
test("a record's file written while a command ran is never among the command's changed files", async (context) => {
  const store = fileStoreIn(await tempFolder(context, "mercbot-changed-"));
  const place = store.placeFor({ homeId: 3, chatId: 12, chatKind: "public", botId: 7 });
  const { chat, db } = await store.prepare(place);
  const old = new Date(Date.UTC(2025, 0, 1));
  for (let index = 0; index < 5001; index += 1) await fileAt(path.join(chat, "modules", `m${index}.js`), old);
  const since = Date.now();
  await fileAt(path.join(chat, "chart.png"));
  await fileAt(path.join(db, "tables", "contacts", "4", "photo", "ann.png"));
  assert.deepEqual((await store.list(place)).partial, ["chat"], "the listing stopped in the chat's folder");
  assert.deepEqual(await changedFilesOf(store, place, since, 50), ["/files/chat/chart.png"]);
});

test("the files a copy checks after a command never include a record's file written meanwhile", async (context) => {
  const store = fileStoreIn(await tempFolder(context, "mercbot-changed-"));
  const place = store.placeFor({ homeId: 3, chatId: 12, chatKind: "public", botId: 7 });
  const { chat, db } = await store.prepare(place);
  const since = Date.now();
  await fileAt(path.join(chat, "chart.png"));
  await fileAt(path.join(db, "tables", "contacts", "4", "photo", "ann.png"));
  assert.deepEqual(await store.changedSince(place, since), ["/files/chat/chart.png"]);
});

test("Database files of more than 5,000 never make a command look at every file of its place", async (context) => {
  const store = fileStoreIn(await tempFolder(context, "mercbot-changed-"));
  const place = store.placeFor({ homeId: 3, chatId: 12, chatKind: "public", botId: 7 });
  const { chat, db } = await store.prepare(place);
  const old = new Date(Date.UTC(2025, 0, 1));
  for (let index = 0; index < 5001; index += 1) await fileAt(path.join(db, `r${index}.png`), old);
  const since = Date.now();
  await fileAt(path.join(chat, "chart.png"));
  assert.deepEqual((await store.list(place)).partial, ["db"], "the listing stopped in Database files");
  let walked = 0;
  const watched = { ...store, changedSince: (...args) => (walked += 1, store.changedSince(...args)) };
  assert.deepEqual(await changedFilesOf(watched, place, since, 50), ["/files/chat/chart.png"]);
  assert.equal(walked, 0, "the listing has every change a command can make");
});
