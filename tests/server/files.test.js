import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { filesFolder } from "../../packages/account/src/server/dataFolder.js";
import { FilesError, createFileStore } from "../../packages/files/src/server/fileStore.js";
import { createFilesRuntime } from "../../packages/files/src/server/filesRuntime.js";
import { runsc } from "../../packages/files/src/server/gvisor.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// Bots' files (D-20, D-21, D-36, D-47, R6, D13): in a chat, a bot reaches the chat's folder, its own folder for
// everyone in the home, and the home's shared one, nothing else; in a private chat it only reads the last two. A place
// is a chat's (placeFor), a bot's own (botPlace) or the home's (homePlace); placeFor needs no store's folders, so one
// store that never reads or writes makes the places here.
const places = fileStoreIn(os.tmpdir());
/** Chat `chatId` in home `homeId`, with bot `botId` at work there: Public unless `chatKind` says "private". */
const at = (homeId, chatId, botId, chatKind = "public") => places.placeFor({ homeId, chatId, chatKind, botId });

// The refusals a person or bot reads, as the store gives them.
const FILE_GONE = { statusCode: 404, code: "files_file_gone", message: "That file isn't there any more." };
const FOLDER_GONE = { statusCode: 404, code: "files_file_gone", message: "That folder isn't there any more." };
const OUTSIDE = { statusCode: 400, code: "files_path_outside", message: "That's not one of the bot's files." };

/** A store with every home's files in a folder of the test's own, removed when the test ends. */
async function tempStore(context) {
  const dir = await tempFolder(context, "mercbot-files-test-");
  return { dir, store: fileStoreIn(dir) };
}

// One data folder (docs/standalone-plan.md, change 4): without a volume, files are kept in MERCBOT_DATA_DIR, so a new
// release folder finds them; a volume (D-20) still holds them when there is one.
test("files live in the data folder without a volume", () => {
  assert.equal(filesFolder({ MERCBOT_DATA_DIR: "/srv/mercbot/data" }), path.join("/srv/mercbot/data", "files"));
  assert.equal(filesFolder({ MERCBOT_DATA_DIR: "/srv/mercbot/data", MERCBOT_FILES_DIR: "/mnt/files" }), "/mnt/files");
  assert.equal(filesFolder({}), path.resolve(".data", "files"));
});

// A single-user copy (D-81) has no volume: moving a home's files back to Mercbot's storage (D-80, fileMoves.js) brings
// them into the data folder's files/, beside the copy's other files, so a new release folder still finds them.
test("a move to Mercbot's storage ends in the data folder without a volume", async (context) => {
  const cleanup = cleanupStack(context);
  const dir = await tempFolder(cleanup, "mercbot-files-test-");
  const files = createFilesRuntime({ resources: {}, systemContext: () => ({}), env: { MERCBOT_DATA_DIR: dir }, integrations: {}, mediaCheck: null, records: null, notices: null, sealed: sealedValuesFor({ MERCBOT_DATA_DIR: dir }) });
  cleanup.after(() => files.mounts.closeAll());
  assert.equal(await files.store.ownFolder(7), path.join(dir, "files", "homes", "7"));
});

// A coding run (D-77) in a person's own copy (D-81): the project its sandbox is given (store.existingFolder) is in the
// copy's data folder, so the work stays when the copy moves to a new release, and the sandbox runs the gVisor the copy's
// installer trusts (MERCBOT_RUNSC, scripts/hosting/local.sh), as every sandbox there does: Ubuntu refuses the tools' own.
test("in a person's own copy, a coding run works on its project in the copy's data folder, in the gVisor it trusts", async (context) => {
  const cleanup = cleanupStack(context);
  const dir = await fs.realpath(await tempFolder(cleanup, "mercbot-own-copy-"));
  const env = { MERCBOT_DATA_DIR: dir, MERCBOT_RUNSC: "/usr/local/lib/mercbot/runsc" };
  // The home keeps its files in Mercbot's storage: it has no file_storage row.
  const resources = { fileStorage: { queryAll: async () => [] } };
  const files = createFilesRuntime({ resources, systemContext: () => ({ forWorkspace: () => ({}) }), env, integrations: {}, mediaCheck: null, records: null, notices: null, sealed: sealedValuesFor(env) });
  cleanup.after(() => files.mounts.closeAll());
  const { chat } = await files.store.prepare(at(3, 12, 7));
  await fs.mkdir(path.join(chat, "site"));
  assert.deepEqual(await files.store.existingFolder(at(3, 12, 7), "/files/chat/site"), {
    real: path.join(dir, "files", "homes", "3", "chats", "12", "site"),
    virtualPath: "/files/chat/site"
  });
  assert.deepEqual(runsc(env, ["--version"]), ["/usr/local/lib/mercbot/runsc", ["--version"]]);
});

// A home's own storage (D-26, D-80: its Google Drive folder's mount, or WebDAV) holds a coding run's project as it holds
// the bot's other files. While the home's files are being moved (D-80) they're read-only, and a coding run's folder is
// for writing, so it's refused as a command's folders are, with the move's own reason; reading still works.
test("a coding run's folder is in the home's own storage, and is refused while the home's files are moved", async (context) => {
  const dir = await fs.realpath(await tempFolder(context, "mercbot-own-storage-"));
  // Where the home's storage is mounted (remoteMounts.js), and whether a move is going (storageSettings.js `folder`).
  const mount = path.join(dir, "mount");
  let moving = false;
  const store = createFileStore({
    root: "",
    fallback: path.join(dir, "mercbot"),
    ownStorage: async (homeId, { reading }) => {
      if (moving && !reading) {
        throw new FilesError(409, "Moving this home's files to the storage it chose: they're read-only until that's done, usually in a few minutes.", {
          code: "files_storage_moving"
        });
      }
      return mount;
    },
    settle: async () => {},
    explain: async () => {}
  });
  const { chat } = await store.prepare(at(3, 12, 7));
  await fs.mkdir(path.join(chat, "site"));
  assert.equal((await store.existingFolder(at(3, 12, 7), "/files/chat/site")).real, path.join(mount, "chats", "12", "site"));
  assert.equal(existsSync(path.join(dir, "mercbot")), false, "nothing of it is on Mercbot's own storage");

  moving = true;
  for (const folder of ["/files/chat/site", "/files/chat", "/files/shared"]) {
    await assert.rejects(store.existingFolder(at(3, 12, 7), folder), { code: "files_storage_moving" }, folder);
  }
  assert.deepEqual((await store.list(at(3, 12, 7))).chat, [], "the files can still be read");
});

test("paths stay inside the chat's, the bot's and the shared folder", async (context) => {
  const { dir, store } = await tempStore(context);
  assert.equal(await store.resolve(at(3, 12, 7), "/files/chat/a/report.docx"), path.join(dir, "homes", "3", "chats", "12", "a", "report.docx"));
  assert.equal(await store.resolve(at(3, 12, 7), "/files/bot/b.txt"), path.join(dir, "homes", "3", "bots", "7", "everyone", "b.txt"));
  assert.equal(await store.resolve(at(3, 12, 7), "/files/shared/x.xlsx"), path.join(dir, "homes", "3", "shared", "x.xlsx"));
  // Another chat's folder, another home's, the folders themselves, and the old model's /files/mine are none of them.
  for (const outside of ["/files/chat/../13/x", "/files/shared/../../4/shared/x", "/files/chat", "/etc/passwd", "report.docx", "/files/other/x", "/files/mine/x"]) {
    assert.equal(await store.resolve(at(3, 12, 7), outside), null, outside);
  }
});

test("a link made inside a folder can't lead a download elsewhere", async (context) => {
  const { dir, store } = await tempStore(context);
  const { chat } = await store.prepare(at(3, 12, 7));
  await fs.writeFile(path.join(dir, "secret.txt"), "secret");
  await fs.symlink(path.join(dir, "secret.txt"), path.join(chat, "link.txt"));
  await assert.rejects(store.existingFile(at(3, 12, 7), "/files/chat/link.txt"), FILE_GONE);
  await fs.writeFile(path.join(chat, "ok.txt"), "fine");
  assert.equal((await store.existingFile(at(3, 12, 7), "/files/chat/ok.txt")).stat.size, 4);
});

test("a coding run's folder is a real folder of the bot's, never a link or a path out of its folders", async (context) => {
  const { dir, store } = await tempStore(context);
  const { chat } = await store.prepare(at(3, 12, 7));
  await fs.mkdir(path.join(chat, "site"));
  await fs.mkdir(path.join(dir, "elsewhere"));
  await fs.symlink(path.join(dir, "elsewhere"), path.join(chat, "linked"));
  assert.deepEqual(await store.existingFolder(at(3, 12, 7), "/files/chat/site/"), { real: await fs.realpath(path.join(chat, "site")), virtualPath: "/files/chat/site" });
  assert.deepEqual(await store.existingFolder(at(3, 12, 7), "/files/chat"), { real: await fs.realpath(chat), virtualPath: "/files/chat" });
  // A folder in one of the bot's folders that isn't there, or is a link, is refused in a folder's own words.
  await assert.rejects(store.existingFolder(at(3, 12, 7), "/files/chat/linked"), FOLDER_GONE);
  await assert.rejects(store.existingFolder(at(3, 12, 7), "/files/chat/missing"), FOLDER_GONE);
  for (const outside of ["/files/chat/../../../..", "/files", "/etc", "/files/chat/../13"]) {
    await assert.rejects(store.existingFolder(at(3, 12, 7), outside), OUTSIDE, outside);
  }
});

test("a chat's files are its own; shared files reach the whole home only", async (context) => {
  const { store } = await tempStore(context);
  const { chat } = await store.prepare(at(3, 12, 7));
  await fs.writeFile(path.join(chat, "sales.xlsx"), "x");
  // Another chat in the home, with the same bot, doesn't see it.
  assert.deepEqual((await store.list(at(3, 13, 7))).chat, []);
  await assert.rejects(store.existingFile(at(3, 13, 7), "/files/chat/sales.xlsx"), FILE_GONE);
  assert.deepEqual((await store.list(at(3, 13, 8))).shared, []);
  await store.move(at(3, 12, 7), "/files/chat/sales.xlsx", "/files/shared/sales.xlsx");
  // Shared: every chat and bot in the home, and nobody in another home.
  assert.deepEqual((await store.list(at(3, 13, 8))).shared.map((file) => file.path), ["/files/shared/sales.xlsx"]);
  assert.deepEqual((await store.list(at(3, 12, 7))).chat, []);
  assert.deepEqual((await store.list(at(4, 12, 9))).shared, []);
  await assert.rejects(store.move(at(3, 13, 8), "/files/chat/nothing.xlsx", "/files/shared/n.xlsx"), FILE_GONE);
});

test("three folders: the chat's, the bot's for everyone in the home, and the home's", async (context) => {
  const { store } = await tempStore(context);
  const { chat, bot } = await store.prepare(at(3, 12, 7));
  await fs.writeFile(path.join(chat, "notes.txt"), "the chat's");
  await store.move(at(3, 12, 7), "/files/chat/notes.txt", "/files/bot/notes.txt");
  // The bot's folder is the same in every chat it's in, and its own place (its Knowledge files and pages) has no
  // chat's folder.
  assert.deepEqual((await store.list(at(3, 13, 7))).bot.map((file) => file.path), ["/files/bot/notes.txt"]);
  const botOnly = store.botPlace({ homeId: 3, botId: 7 });
  const listed = await store.list(botOnly);
  assert.equal(listed.chat, undefined);
  assert.deepEqual(listed.bot.map((file) => file.path), ["/files/bot/notes.txt"]);
  assert.equal((await store.existingFile(botOnly, "/files/bot/notes.txt")).real, await fs.realpath(path.join(bot, "notes.txt")));
  assert.equal(await store.resolve(botOnly, "/files/chat/notes.txt"), null);
  // Another bot's folder is out of reach; the home's own place sees only the shared folder.
  assert.deepEqual((await store.list(at(3, 12, 8))).bot, []);
  const homePlace = store.homePlace(3);
  assert.equal(await store.resolve(homePlace, "/files/bot/notes.txt"), null);
  assert.equal(await store.resolve(homePlace, "/files/chat/notes.txt"), null);
  await store.move(at(3, 13, 7), "/files/bot/notes.txt", "/files/shared/Team/notes.txt");
  assert.deepEqual((await store.list(homePlace)).shared.map((file) => file.path), ["/files/shared/Team/notes.txt"]);
  assert.deepEqual((await store.listFolder(homePlace, "/files/shared")).entries.map((entry) => [entry.path, Boolean(entry.folder)]), [["/files/shared/Team", true]]);
  assert.deepEqual((await store.listFolder(homePlace, "/files/shared/Team")).entries.map((entry) => [entry.path, Boolean(entry.folder)]), [["/files/shared/Team/notes.txt", false]]);
  // Folders: made, renamed (not into themselves), deleted only when empty; roots stay.
  await store.makeFolder(homePlace, "/files/shared/Archive");
  await assert.rejects(store.move(homePlace, "/files/shared/Team", "/files/shared/Team/Inner"), {
    statusCode: 400,
    code: "files_folder_into_itself",
    message: "A folder can't go inside itself."
  });
  await assert.rejects(store.remove(homePlace, "/files/shared/Team"), {
    statusCode: 409,
    code: "files_folder_not_empty",
    message: "That folder isn't empty. Move or delete what's in it first."
  });
  await store.move(homePlace, "/files/shared/Team/notes.txt", "/files/shared/Archive/notes.txt");
  await store.remove(homePlace, "/files/shared/Team");
  await store.move(homePlace, "/files/shared/Archive", "/files/shared/Old");
  assert.deepEqual((await store.list(homePlace)).shared.map((file) => file.path), ["/files/shared/Old/notes.txt"]);
  await assert.rejects(store.remove(homePlace, "/files/shared"), OUTSIDE);
  await store.remove(homePlace, "/files/shared/Old/notes.txt");
  await assert.rejects(store.existingFile(homePlace, "/files/shared/Old/notes.txt"), FILE_GONE);
});

// What a bot makes in a chat stays in it (D13): a private chat's place reads the bot's and the home's folders and writes
// only the chat's own; widened (a person's own action, or a card a person tapped) or in a Public chat, it writes in all
// three. The mark is the store's own: a place sent or stored as JSON isn't widened any more.
test("a private chat's bot only reads /files/bot and /files/shared; widened, or in a public chat, it writes there", async (context) => {
  const { dir, store } = await tempStore(context);
  const narrow = at(3, 12, 7, "private");
  const { chat, bot, shared } = await store.prepare(narrow);
  await fs.writeFile(path.join(chat, "draft.txt"), "the chat's");
  await fs.writeFile(path.join(bot, "kb.txt"), "the bot's");
  await fs.mkdir(path.join(shared, "Team"));
  await fs.writeFile(path.join(shared, "Team", "menu.txt"), "the home's");

  // It reads all three.
  const listed = await store.list(narrow);
  assert.deepEqual([listed.chat, listed.bot, listed.shared].map((files) => files.map((file) => file.path)), [
    ["/files/chat/draft.txt"], ["/files/bot/kb.txt"], ["/files/shared/Team/menu.txt"]
  ]);
  assert.equal(await fs.readFile((await store.existingFile(narrow, "/files/bot/kb.txt")).real, "utf8"), "the bot's");
  assert.equal(await fs.readFile((await store.existingFile(narrow, "/files/shared/Team/menu.txt")).real, "utf8"), "the home's");
  assert.deepEqual((await store.listFolder(narrow, "/files/shared/Team")).entries.map((entry) => entry.path), ["/files/shared/Team/menu.txt"]);

  // Every way of writing in the wider two is refused, 403 files_wider_needs_card naming the folder.
  const refused = (work, folder) => assert.rejects(work, (error) => {
    assert.deepEqual([error.statusCode, error.code, error.params], [403, "files_wider_needs_card", { folder }]);
    assert.equal(error.message, `This is a private chat, so its bots only read ${folder}: what they make stays in /files/chat. Putting it where more people can open it is for a person to do.`);
    return true;
  });
  for (const folder of ["/files/bot", "/files/shared"]) {
    await refused(store.resolve(narrow, `${folder}/new.txt`), folder);
    await refused(store.move(narrow, "/files/chat/draft.txt", `${folder}/draft.txt`), folder);
    await refused(store.makeFolder(narrow, `${folder}/New`), folder);
    await refused(store.existingFolder(narrow, folder), folder);
  }
  await refused(store.move(narrow, "/files/bot/kb.txt", "/files/chat/kb.txt"), "/files/bot");
  await refused(store.remove(narrow, "/files/shared/Team/menu.txt"), "/files/shared");
  await refused(store.existingFile(narrow, "/files/bot/kb.txt", { writing: true }), "/files/bot");
  await refused(store.existingFolder(narrow, "/files/shared/Team"), "/files/shared");
  // A chat whose kind isn't given counts as private, and so does a widened place once it's been sent or stored.
  await refused(store.resolve(store.placeFor({ homeId: 3, chatId: 12, botId: 7 }), "/files/bot/new.txt"), "/files/bot");
  await refused(store.resolve(JSON.parse(JSON.stringify(store.widened(narrow))), "/files/bot/new.txt"), "/files/bot");
  // Nothing in them changed; the chat's own folder it writes as ever.
  await store.makeFolder(narrow, "/files/chat/Drafts");
  await store.move(narrow, "/files/chat/draft.txt", "/files/chat/Drafts/draft.txt");
  assert.deepEqual([await fs.readdir(bot), await fs.readdir(shared), await fs.readdir(path.join(shared, "Team"))], [["kb.txt"], ["Team"], ["menu.txt"]]);

  // Widened, the same chat's place writes in all three.
  const wide = store.widened(narrow);
  await store.move(wide, "/files/chat/Drafts/draft.txt", "/files/bot/draft.txt");
  await store.move(wide, "/files/bot/draft.txt", "/files/shared/Team/draft.txt");
  await store.makeFolder(wide, "/files/bot/Pages");
  assert.equal((await store.existingFolder(wide, "/files/shared")).virtualPath, "/files/shared");
  await store.remove(wide, "/files/shared/Team/menu.txt");
  assert.deepEqual((await store.list(narrow)).shared.map((file) => file.path), ["/files/shared/Team/draft.txt"]);

  // In a Public chat, whose people are the home's, the bot writes there itself.
  const open = at(3, 14, 7, "public");
  await store.makeFolder(open, "/files/bot/Invoices");
  await store.move(open, "/files/shared/Team/draft.txt", "/files/bot/Invoices/draft.txt");
  assert.equal(await store.resolve(open, "/files/shared/new.txt"), path.join(dir, "homes", "3", "shared", "new.txt"));
  assert.equal((await store.existingFolder(open, "/files/bot")).virtualPath, "/files/bot");
  assert.deepEqual((await store.list(narrow)).bot.map((file) => file.path).sort(), ["/files/bot/Invoices/draft.txt", "/files/bot/kb.txt"]);
});

// Work another bot asked for (D-46) only reads the chat's folder and the home's, as its commands do (D-47, D-112 amended
// 2026-12-12): its place (asked) refuses every way of writing there, 403 files_asked_only_reads naming the folder, and
// writes in the bot's own folder as the chat allows. The mark is the store's own: it narrows the place it's given.
test("work another bot asked for only reads /files/chat and /files/shared, and writes /files/bot as its chat allows", async (context) => {
  const { store } = await tempStore(context);
  const open = at(3, 14, 7, "public");
  const { chat, bot, shared } = await store.prepare(open);
  await fs.writeFile(path.join(chat, "draft.txt"), "the chat's");
  await fs.mkdir(path.join(shared, "Team"));
  await fs.writeFile(path.join(shared, "Team", "menu.txt"), "the home's");
  const asked = store.asked(open);

  // It reads both.
  assert.equal(await fs.readFile((await store.existingFile(asked, "/files/chat/draft.txt")).real, "utf8"), "the chat's");
  assert.deepEqual((await store.listFolder(asked, "/files/shared/Team")).entries.map((entry) => entry.path), ["/files/shared/Team/menu.txt"]);

  const refused = (work, folder) => assert.rejects(work, (error) => {
    assert.deepEqual([error.statusCode, error.code, error.params], [403, "files_asked_only_reads", { folder }]);
    assert.equal(error.message, `This is work another bot asked for, so you only read ${folder}: nothing was changed there. Do the job without changing it, or say what's needed.`);
    return true;
  });
  for (const folder of ["/files/chat", "/files/shared"]) {
    await refused(store.resolve(asked, `${folder}/new.txt`), folder);
    await refused(store.makeFolder(asked, `${folder}/New`), folder);
    await refused(store.existingFolder(asked, folder), folder);
  }
  await refused(store.move(asked, "/files/chat/draft.txt", "/files/chat/renamed.txt"), "/files/chat");
  await refused(store.remove(asked, "/files/shared/Team/menu.txt"), "/files/shared");
  await refused(store.existingFile(asked, "/files/chat/draft.txt", { writing: true }), "/files/chat");
  assert.deepEqual([await fs.readdir(chat), await fs.readdir(path.join(shared, "Team"))], [["draft.txt"], ["menu.txt"]]);

  // The bot's own folder it writes in a Public chat; in a Private one it only reads it, as ever (files_wider_needs_card).
  await store.makeFolder(asked, "/files/bot/Invoices");
  assert.deepEqual(await fs.readdir(bot), ["Invoices"]);
  await assert.rejects(store.makeFolder(store.asked(at(3, 12, 7, "private")), "/files/bot/Drafts"), {
    statusCode: 403,
    code: "files_wider_needs_card",
    message: "This is a private chat, so its bots only read /files/bot: what they make stays in /files/chat. Putting it where more people can open it is for a person to do."
  });
  // The place it was given is as it was.
  await store.move(open, "/files/chat/draft.txt", "/files/chat/renamed.txt");
  assert.deepEqual(await fs.readdir(chat), ["renamed.txt"]);
});

// A deleted chat's files go with it: its folder, wherever the home keeps its files, and each of its bots' command
// outputs (by their chat_bots ids); another chat's folder, the bots' and the home's stay.
test("a deleted chat's folder and its bots' command outputs are removed, and nothing else", async (context) => {
  const { dir, store } = await tempStore(context);
  const gone = await store.prepare(at(3, 12, 7));
  const kept = await store.prepare(at(3, 13, 7));
  for (const folder of [gone.chat, kept.chat, gone.bot, gone.shared]) await fs.writeFile(path.join(folder, "file.txt"), "x");
  await fs.mkdir(path.join(gone.chat, "Deep", "er"), { recursive: true });
  await fs.writeFile(path.join(gone.chat, "Deep", "er", "x.txt"), "x");
  await store.removeChatFolder(3, 12);
  assert.equal(existsSync(gone.chat), false);
  for (const folder of [kept.chat, gone.bot, gone.shared]) assert.ok(existsSync(path.join(folder, "file.txt")), folder);
  await store.removeChatFolder("3", "12");
  for (const [homeId, chatId] of [[3, "12/.."], ["../3", 12], [3, null], [null, 12], [3, "x"]]) {
    await assert.rejects(store.removeChatFolder(homeId, chatId), { name: "Error", message: "A chat's folder needs its home and chat." }, `${homeId} ${chatId}`);
  }
  assert.ok(existsSync(path.join(kept.chat, "file.txt")));

  await fs.writeFile(path.join(await store.runsFolder(41), "17.log"), "whole output");
  await fs.writeFile(path.join(await store.runsFolder(42), "18.log"), "another chat's");
  await store.removeRunsFolder(41);
  assert.deepEqual((await store.runOutputs()).map(({ chatBotId, name }) => [chatBotId, name]), [["42", "18.log"]]);
  await store.removeRunsFolder("41");
  for (const bad of ["..", "42/..", null, "x"]) {
    await assert.rejects(store.removeRunsFolder(bad), { name: "Error", message: "Removing a bot's command outputs in a chat needs its chat_bots id." }, String(bad));
  }
  assert.deepEqual((await store.runOutputs()).map(({ chatBotId, name }) => [chatBotId, name]), [["42", "18.log"]]);
  // A computer's folder likewise: only its chat's id names one (a chat's computer, D-197).
  await fs.writeFile(path.join(await store.computerFolder(41), "profile.txt"), "x");
  await fs.writeFile(path.join(await store.computerFolder(42), "profile.txt"), "x");
  await store.removeComputerFolder(41);
  for (const bad of ["..", "42/..", null, "x"]) {
    await assert.rejects(store.removeComputerFolder(bad), { name: "Error", message: `A computer's folder needs its chat's id: got ${bad}.` }, String(bad));
  }
  assert.deepEqual(await store.computerIds(), ["42"]);

  // A home that keeps its files in its own storage (D-26): the chat's folder goes from there, and the removal is
  // sent on.
  const mount = path.join(dir, "mount");
  const settled = [];
  const own = createFileStore({ root: "", fallback: path.join(dir, "mercbot"), ownStorage: async () => mount, settle: async (homeId) => settled.push(String(homeId)), explain: async () => {} });
  const theirs = await own.prepare(at(5, 21, 7));
  await fs.writeFile(path.join(theirs.chat, "a.txt"), "x");
  await own.removeChatFolder(5, 21);
  assert.equal(existsSync(theirs.chat), false);
  assert.ok(existsSync(theirs.bot) && existsSync(theirs.shared));
  assert.deepEqual(settled, ["5"]);
});

test("the file browser reads one folder at a time, so a folder's old files show however many newer ones the rest has", async (context) => {
  const { dir, store } = await tempStore(context);
  const place = at(3, 12, 7);
  const { bot, shared } = await store.prepare(place);
  const stamp = async (file, minutesAgo) => {
    await fs.writeFile(file, "x");
    const time = new Date(Date.UTC(2026, 0, 1) - minutesAgo * 60000);
    await fs.utimes(file, time, time);
  };
  // 310 new files at the top of the home's folder; an older folder of three files, with one more folder inside.
  for (let index = 0; index < 310; index += 1) await stamp(path.join(shared, `new-${String(index).padStart(3, "0")}.txt`), index);
  await fs.mkdir(path.join(shared, "Old", "Deeper"), { recursive: true });
  for (const [name, minutesAgo] of [["a.txt", 10001], ["b.txt", 10002], ["c.txt", 10003]]) await stamp(path.join(shared, "Old", name), minutesAgo);
  await stamp(path.join(shared, "Old", "Deeper", "d.txt"), 20000);
  // The whole folder's newest 300, which the browser used to cut every folder view from, leave Old out.
  assert.ok(!(await store.list(place)).shared.some((file) => file.path.startsWith("/files/shared/Old/")));

  const top = await store.listFolder(place, "/files/shared");
  assert.equal(top.path, "/files/shared");
  assert.deepEqual(top.entries[0], { path: "/files/shared/Old", folder: true }, "folders first, however old");
  assert.equal(top.entries.length, 301);
  assert.equal(top.entries[1].path, "/files/shared/new-000.txt");
  assert.equal(top.entries.at(-1).path, "/files/shared/new-299.txt");
  assert.deepEqual([top.left, top.partial], [10, false]);
  const old = await store.listFolder(place, "/files/shared/Old/");
  assert.equal(old.path, "/files/shared/Old");
  assert.deepEqual(old.entries.map((entry) => entry.path), ["/files/shared/Old/Deeper", "/files/shared/Old/a.txt", "/files/shared/Old/b.txt", "/files/shared/Old/c.txt"]);
  assert.deepEqual(old.entries.slice(1).map((entry) => entry.size), [1, 1, 1]);
  assert.deepEqual((await store.listFolder(place, "/files/shared/Old/Deeper")).entries.map((entry) => entry.path), ["/files/shared/Old/Deeper/d.txt"]);

  // A folder that has gone is empty; a file, a link and anything outside the place's folders are not listed.
  assert.deepEqual((await store.listFolder(place, "/files/shared/Gone")).entries, []);
  await assert.rejects(store.listFolder(place, "/files/shared/new-000.txt"), { statusCode: 400, code: "files_not_folder", message: "That's a file, not a folder." });
  await assert.rejects(store.listFolder(place, "/files/shared/../../4/shared"), OUTSIDE);
  await assert.rejects(store.listFolder(store.homePlace(3), "/files/bot"), OUTSIDE);
  await fs.symlink(dir, path.join(shared, "Elsewhere"));
  assert.deepEqual((await store.listFolder(place, "/files/shared/Elsewhere")).entries, []);
  assert.ok(!(await store.listFolder(place, "/files/shared")).entries.some((entry) => entry.path === "/files/shared/Elsewhere"));

  // Every folder, for Move to…: the chat's only when the place is a chat's.
  await fs.mkdir(path.join(bot, "Invoices"));
  assert.deepEqual(await store.folderTree(place), { chat: [], bot: ["/files/bot/Invoices"], shared: ["/files/shared/Old", "/files/shared/Old/Deeper"] });
  assert.deepEqual(await store.folderTree(store.botPlace({ homeId: 3, botId: 7 })), { bot: ["/files/bot/Invoices"], shared: ["/files/shared/Old", "/files/shared/Old/Deeper"] });
});

test("a folder with more than 300 files lists its newest 300 and says how many are left out", async (context) => {
  const { store } = await tempStore(context);
  const { shared } = await store.prepare(at(3, 12, 7));
  // file-320 is the newest and file-001 the oldest. A folder is read in no particular order, so
  // only sorting before cutting keeps the newest 300.
  for (let index = 1; index <= 320; index += 1) {
    const file = path.join(shared, `file-${String(321 - index).padStart(3, "0")}.txt`);
    await fs.writeFile(file, "x");
    const time = new Date(Date.UTC(2026, 0, 1) - index * 60000);
    await fs.utimes(file, time, time);
  }
  const listed = await store.list(at(3, 12, 7));
  assert.equal(listed.shared.length, 300);
  assert.equal(listed.shared[0].path, "/files/shared/file-320.txt");
  assert.equal(listed.shared.at(-1).path, "/files/shared/file-021.txt");
  assert.deepEqual(listed.left, { shared: 20 });
  assert.deepEqual(listed.partial, []);
  assert.deepEqual((await store.list(at(4, 12, 7))).left, {}, "folders within the limit are whole");
});

// Files changed at the same moment (an unpacked archive, a copied folder) come by path after the newest first, so the
// order shown and the cut at 300 are the same on every read, however the disk hands the folder over.
test("files changed at the same moment are listed by path, whatever order the folder is read in", async (context) => {
  const { store } = await tempStore(context);
  const place = at(3, 12, 7);
  const { shared } = await store.prepare(place);
  const time = new Date(Date.UTC(2026, 0, 1));
  for (const name of ["a.txt", "b.txt", "c.txt"]) {
    await fs.writeFile(path.join(shared, name), "x");
    await fs.utimes(path.join(shared, name), time, time);
  }
  // The disk hands every folder over in reverse name order.
  const readdir = fs.readdir;
  const nameOf = (entry) => (typeof entry === "string" ? entry : entry.name);
  context.mock.method(fs, "readdir", async (...args) => (await readdir(...args)).sort((left, right) => nameOf(right).localeCompare(nameOf(left))));
  const paths = ["/files/shared/a.txt", "/files/shared/b.txt", "/files/shared/c.txt"];
  assert.deepEqual((await store.list(place)).shared.map((file) => file.path), paths, "the bots' listing");
  assert.deepEqual((await store.listFolder(place, "/files/shared")).entries.map((entry) => entry.path), paths, "the file browser");
});

test("a listing stops walking a folder at 5,000 entries and names it as partial", async (context) => {
  const { store } = await tempStore(context);
  const { shared } = await store.prepare(at(3, 12, 7));
  const deep = path.join(shared, "unpacked");
  await fs.mkdir(deep);
  for (let index = 0; index < 5100; index += 1) await fs.writeFile(path.join(deep, `f${index}.txt`), "");
  const listed = await store.list(at(3, 12, 7));
  assert.equal(listed.shared.length, 300);
  assert.deepEqual(listed.left, { shared: 4700 }, "the walk read 5,000 entries and no more");
  assert.deepEqual(listed.partial, ["shared"]);
});

// Copy to… and Move to… list a folder's sub-folders from the file browser's listing (MercbotPlacePicker.vue), and have
// no Find: a sub-folder cut off with the files past the first 5,000 could never be chosen nor gone into.
test("a folder of more than 5,000 files still lists every one of its sub-folders", async (context) => {
  const { store } = await tempStore(context);
  const place = at(3, 12, 7);
  const { shared } = await store.prepare(place);
  const big = path.join(shared, "Scans");
  await fs.mkdir(path.join(big, "zzz-Invoices"), { recursive: true });
  for (let index = 0; index < 5001; index += 1) await fs.writeFile(path.join(big, `f${index}.txt`), "");
  // The disk hands the folder over in name order, so the sub-folder comes after every file.
  const readdir = fs.readdir;
  const nameOf = (entry) => (typeof entry === "string" ? entry : entry.name);
  context.mock.method(fs, "readdir", async (...args) => (await readdir(...args)).sort((left, right) => nameOf(left).localeCompare(nameOf(right))));
  const listed = await store.listFolder(place, "/files/shared/Scans");
  assert.deepEqual(listed.entries[0], { path: "/files/shared/Scans/zzz-Invoices", folder: true });
  assert.deepEqual([listed.entries.length, listed.left, listed.partial], [301, 4700, true], "the newest 300 of the first 5,000 files, and more said");
});

test("a listing looks at a folder's files several at a time, never more than 32 at once per folder", async (context) => {
  const { store } = await tempStore(context);
  const place = at(3, 12, 7);
  const { bot, shared } = await store.prepare(place);
  await fs.mkdir(path.join(shared, "Team"));
  for (let index = 0; index < 80; index += 1) await fs.writeFile(path.join(shared, "Team", `f${index}.txt`), "x");
  await fs.writeFile(path.join(bot, "notes.txt"), "x");
  // Count, for each folder, how many looks at its files are under way at once: each is begun before any ends.
  const stat = fs.stat;
  const open = new Map();
  const most = new Map();
  context.mock.method(fs, "stat", async (file, ...rest) => {
    const folder = path.basename(path.dirname(file));
    open.set(folder, (open.get(folder) ?? 0) + 1);
    most.set(folder, Math.max(most.get(folder) ?? 0, open.get(folder)));
    try {
      return await stat(file, ...rest);
    } finally {
      open.set(folder, open.get(folder) - 1);
    }
  });
  const listed = await store.list(place);
  assert.deepEqual([listed.shared.length, listed.bot.length], [80, 1]);
  assert.deepEqual(Object.fromEntries(most), { everyone: 1, Team: 32 }, "32 of Team's 80 at once, never one after another nor all of them");
  most.clear();
  assert.equal((await store.listFolder(place, "/files/shared/Team")).entries.length, 80);
  assert.deepEqual(Object.fromEntries(most), { Team: 32 }, "in one folder too");
});

test("a configured folder without its marker is unavailable, so nothing lands on the local disk", async (context) => {
  const dir = await tempFolder(context, "mercbot-files-test-");
  const store = createFileStore({ root: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  assert.equal(await store.available(), false);
  await assert.rejects(store.prepare(at(3, 12, 7)), { statusCode: 503, code: "files_unavailable", message: "Files aren't available on this server right now." });
  await fs.writeFile(path.join(dir, ".mercbot-files"), "");
  assert.equal(await store.available(), true);
});

// A refusal the file browser shows says what the person can do about it, not only what's wrong.
test("moving onto a name that's taken, or deleting a folder that isn't empty, says what to do instead", async (context) => {
  const { dir, store } = await tempStore(context);
  const home = store.homePlace(3);
  await store.makeFolder(home, "/files/shared/Team");
  await store.makeFolder(home, "/files/shared/Archive");
  await store.prepare(home);
  await fs.writeFile(path.join(dir, "homes", "3", "shared", "Team", "notes.txt"), "notes");
  await assert.rejects(store.move(home, "/files/shared/Archive", "/files/shared/Team"), {
    statusCode: 409,
    code: "files_destination_taken",
    message: "There's already a file or folder called Team there. Choose another name."
  });
  await assert.rejects(store.remove(home, "/files/shared/Team"), {
    statusCode: 409,
    code: "files_folder_not_empty",
    message: "That folder isn't empty. Move or delete what's in it first."
  });
});
