import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createMediaChecks } from "../../packages/files/src/server/mediaChecks.js";
import { createPages } from "../../packages/files/src/server/pages.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { swapAfter } from "../support/swappedFolder.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// A bot's command can swap a folder of its place for a link at any moment (files.md, "from the file opened"): a change the
// server makes after it checked a path (a tick saved into a page, a bot's write, Copy to… and Move to…, a blocked file
// removed) acts through the folder it opened and checked, so a link swapped in after the check never leads it into
// another folder of the server's. On a store of the test's own and no database.

/** A public chat's place with its bot (2) in home 1, its folders, and a folder outside them holding notes.txt. */
async function placeWithOutside(context) {
  const store = fileStoreIn(await tempFolder(context, "mercbot-swapped-writes-"));
  const place = store.placeFor({ homeId: "1", chatId: "4", chatKind: "public", botId: "2" });
  const dirs = await store.prepare(place);
  const outside = await tempFolder(context, "mercbot-swapped-outside-");
  await fs.writeFile(path.join(outside, "notes.txt"), "the server's secrets");
  return { store, place, dirs, outside };
}

const refusedOutside = { status: 400, code: "files_path_outside" };

test("a tick saved into a page never goes through a folder swapped for a link after the page was read", async (context) => {
  const { store, dirs, outside } = await placeWithOutside(context);
  const page = "<ul class='checklist'><li>Raincoat</li></ul>";
  await fs.mkdir(path.join(dirs.shared, "Pages"));
  await fs.writeFile(path.join(dirs.shared, "Pages", "plan.html"), page);
  await fs.writeFile(path.join(outside, "plan.html"), page);
  const pages = createPages({ store, resources: {}, systemContext: () => ({}), env: {} });
  // Swapped the moment the page as opened was checked (its /proc/self/fd link read), before the tick is written.
  swapAfter(context, "readlink", "", { folder: path.join(dirs.shared, "Pages"), outside });
  await assert.rejects(pages.tick({ homeId: "1", botId: "2", path: "/files/shared/Pages/plan.html", items: [{ tick: 0, done: true }] }), refusedOutside);
  assert.equal(await fs.readFile(path.join(outside, "plan.html"), "utf8"), page);
});

test("a file a bot writes never goes through a folder swapped for a link after its place was checked", async (context) => {
  const { store, place, dirs, outside } = await placeWithOutside(context);
  await fs.mkdir(path.join(dirs.bot, "d"));
  swapAfter(context, "realpath", path.join("everyone", "d"), { folder: path.join(dirs.bot, "d"), outside });
  const files = { store, apps: { session: () => ({ close() {} }) }, pages: { pathChanged: async () => {} } };
  const run = buildTools(turnDoubles({ approvals: { decide: async () => "allow" }, computer: null, files, place,
    seat: { id: "2", workspace_id: "1", user_id: "3", chat_id: "4", chat_bot_id: "9", chat: { id: "4", kind: "public" } } }));
  const saved = await run.tools.savePage.execute({ title: "Notes", content: "Buy milk", path: "/files/bot/d/notes.md" });
  assert.deepEqual(saved, { error: "That's not one of the bot's files." });
  assert.deepEqual(await fs.readdir(outside), ["notes.txt"]);
});

test("Move to… never takes a file out of a folder swapped for a link after the file was checked", async (context) => {
  const { store, place, dirs, outside } = await placeWithOutside(context);
  await fs.mkdir(path.join(dirs.shared, "d"));
  await fs.writeFile(path.join(dirs.shared, "d", "notes.txt"), "the home's notes");
  swapAfter(context, "realpath", path.join("d", "notes.txt"), { folder: path.join(dirs.shared, "d"), outside });
  await assert.rejects(store.transfer({ from: { place, path: "/files/shared/d/notes.txt" }, to: { place, folder: "/files/chat" }, move: true }), refusedOutside);
  assert.deepEqual([await fs.readdir(outside), await fs.readdir(dirs.chat)], [["notes.txt"], []]);
});

test("Copy to… never puts a file in a folder swapped for a link after the folder was checked", async (context) => {
  const { store, place, dirs, outside } = await placeWithOutside(context);
  await fs.mkdir(path.join(dirs.shared, "d"));
  await fs.writeFile(path.join(dirs.chat, "plan.txt"), "the chat's plan");
  // Swapped just after the folder was last looked at (the second look: found, then checked to be a folder).
  swapAfter(context, "lstat", path.join("shared", "d"), { folder: path.join(dirs.shared, "d"), outside, nth: 2 });
  await assert.rejects(store.transfer({ from: { place, path: "/files/chat/plan.txt" }, to: { place, folder: "/files/shared/d" } }), refusedOutside);
  assert.deepEqual(await fs.readdir(outside), ["notes.txt"]);
});

test("a blocked file's removal never goes through a folder swapped for a link after the file was checked", async (context) => {
  const { store, place, dirs, outside } = await placeWithOutside(context);
  await fs.mkdir(path.join(dirs.shared, "d"));
  await fs.writeFile(path.join(dirs.shared, "d", "notes.txt"), "the home's notes");
  const media = createMediaChecks({ guard: { on: false }, mediaChecks: null, systemContext: () => ({}), store, records: null, notices: null });
  swapAfter(context, "realpath", path.join("d", "notes.txt"), { folder: path.join(dirs.shared, "d"), outside });
  await assert.rejects(media.remove({ origin: "upload", place, path: "/files/shared/d/notes.txt", workspaceId: "1" }), refusedOutside);
  assert.equal(await fs.readFile(path.join(outside, "notes.txt"), "utf8"), "the server's secrets");
});
