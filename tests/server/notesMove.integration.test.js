import assert from "node:assert/strict";
import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { after, before } from "node:test";
import { moveNotes, runNotesMove, standaloneNotes } from "../../packages/bots/src/server/notesMove.js";
import { openStandaloneFiles } from "../../packages/files/src/server/standaloneFiles.js";
import { seedChat, seedChats, seedMessages } from "../support/chatFixtures.mjs";
import { homeOfPeople } from "../support/homes.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The one-off move of bots' old "X notes" files into their notes (D-305): on the test database, and a files folder of
// the test's own given to the store as MERCBOT_FILES_DIR (a shared volume, with its marker), no files bucket. A .docx
// is read by the office apps' sandbox, which a node test doesn't have: the notes moved here are .md and .txt files,
// and the .docx is the office apps' stand-in's that can't read it, to prove an unreadable file is left.

let knex = null;
let notes = null;
let systemContext = null;

before(async () => {
  knex = await connectTestDatabase();
  ({ notes, systemContext } = await standaloneNotes(knex));
});
after(async () => {
  await knex.destroy();
});

// The office apps when they can't read a document (no toolbox, or a file that isn't one).
const unreadable = Object.freeze({ textOf: async () => null });
const SENTENCE = "The build runs on the old runner. ";

/** The test's own files folder, as a shared volume (its marker in it), and the store a command opens on it. */
async function filesIn(t) {
  const dir = await tempFolder(t, "mercbot-notes-move-");
  await writeFile(path.join(dir, ".mercbot-files"), "shared\n");
  const files = await openStandaloneFiles({ env: testServerEnv({ MERCBOT_FILES_DIR: dir }), knex });
  t.after(() => files.stop());
  return { dir, store: files.store, storageOf: files.storageOf };
}

/** Writes a file in a chat's folder (`name` may be in a sub-folder); its real path. */
async function chatFile(dir, homeId, chatId, name, content) {
  const real = path.join(dir, "homes", String(homeId), "chats", String(chatId), name);
  await mkdir(path.dirname(real), { recursive: true });
  await writeFile(real, content);
  return real;
}

const exists = (real) => access(real).then(() => true, () => false);

/**
 * The Rossi home's old notes files: Coach's (a library template's) in a public room, Pip's (its home template's tag,
 * recipes) and an unreadable .docx in a private chat, and in a chat with two bots one Beta posted last and one nobody
 * can tell. Beside them, a file not named as notes and a notes file in a sub-folder, which are never touched.
 */
async function rossiHome(t) {
  const { dir, store, storageOf } = await filesIn(t);
  const { homeId, people: [anna, ben] } = await homeOfPeople({ knex, cleanup: t }, ["Anna", "Ben"]);
  const [template] = await knex("home_templates").insert({ workspace_id: homeId, tag: "recipes", description: "Recipes", instructions: "Cook." }).returning("id");
  const bot = async (name, fields = {}) => String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name, color: "#1E86FC", ...fields }).returning("id"))[0].id);
  const coach = await bot("Coach", { library_template: "coach" });
  const pip = await bot("Pip", { home_template_id: template.id });
  const alpha = await bot("Alpha");
  const beta = await bot("Beta");
  const room = (await seedChat(knex, { homeId, kind: "public", title: "Room", people: [anna, ben], bots: [coach] })).id;
  const kitchen = (await seedChat(knex, { homeId, kind: "private", title: "Kitchen", people: [anna], bots: [pip] })).id;
  const garden = (await seedChat(knex, { homeId, kind: "private", title: "Garden", people: [anna, ben], bots: [alpha, beta] })).id;
  const posted = (botId) => ({ kind: "files", botId, body: { files: [{ path: "/files/chat/Garden notes.txt", name: "Garden notes.txt" }] } });
  await seedMessages(knex, { homeId, chatId: garden, rows: [posted(alpha), posted(beta)] });
  // A document Coach made for someone, posted in the room: its template names its notes "Coding notes", so this isn't them.
  await seedMessages(knex, { homeId, chatId: room, rows: [{ kind: "files", botId: coach, body: { files: [{ path: "/files/chat/Meeting notes.md", name: "Meeting notes.md" }] } }] });
  const longLine = SENTENCE.repeat(16);
  const real = {
    coding: await chatFile(dir, homeId, room, "Coding notes.md", [
      "# Coding notes", "One line per fact, newest last.", "", "- Uses TypeScript", "- Deploys on Fridays", "* Prefers tabs",
      `- ${longLine}`, "- ok", "- 🎉🎉", "- Uses TypeScript", ""
    ].join("\n")),
    shopping: await chatFile(dir, homeId, room, "Shopping list.md", "- Milk\n"),
    older: await chatFile(dir, homeId, room, "Old/Coding notes.md", "- Kept in a folder\n"),
    recipes: await chatFile(dir, homeId, kitchen, "recipes-notes.txt", "Anna is vegetarian\r\nBen hates coriander\r\n"),
    docx: await chatFile(dir, homeId, kitchen, "Pip notes.docx", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])),
    garden: await chatFile(dir, homeId, garden, "Garden notes.txt", "- Tomatoes by the south wall\n"),
    mystery: await chatFile(dir, homeId, garden, "Mystery notes.md", "- Nobody knows\n"),
    meeting: await chatFile(dir, homeId, room, "Meeting notes.md", "- Agreed the budget\n")
  };
  return { homeId, store, storageOf, real, bots: { coach, pip, alpha, beta }, chats: { room, kitchen, garden } };
}

/** The move on the home's store, its report lines (this home's) and exit code; `storageOf` the files package's answer. */
async function run(home, write, storageOf = home.storageOf) {
  const lines = [];
  const code = await moveNotes({ knex, notes, systemContext, store: home.store, storageOf, apps: unreadable, write, print: (line) => lines.push(line) });
  return { code, lines: lines.filter((line) => line.startsWith(`home ${home.homeId}`)) };
}

/** The home's notes as [bot, chat, text, created by], oldest first. */
const notesOf = async (homeId) => (await knex("bot_notes").where({ workspace_id: homeId }).orderBy("id")
  .select("bot_id", "conversation_id", "text", "created_by")).map((row) => [String(row.bot_id), String(row.conversation_id), row.text, row.created_by]);

/** Which of the home's files are still there, by name. */
const stillThere = async (home) => Object.fromEntries(await Promise.all(Object.entries(home.real).map(async ([name, real]) => [name, await exists(real)])));

test("a dry run reads the notes files and changes nothing", async (t) => {
  const home = await rossiHome(t);
  const { code } = await run(home, false);
  assert.equal(code, 1, "three files would be left");
  assert.deepEqual(await notesOf(home.homeId), []);
  assert.deepEqual(Object.values(await stillThere(home)), [true, true, true, true, true, true, true, true]);
});

test("--write moves each file's notes to the bot that kept it, in that file's chat, and deletes the file", async (t) => {
  const home = await rossiHome(t);
  const { coach, pip, beta } = home.bots;
  const { room, kitchen, garden } = home.chats;
  const { code, lines } = await run(home, true);
  assert.equal(code, 1, "three files are left");
  assert.deepEqual(await notesOf(home.homeId), [
    [coach, room, "Uses TypeScript", null],
    [coach, room, "Deploys on Fridays", null],
    [coach, room, "Prefers tabs", null],
    [coach, room, SENTENCE.repeat(14).trim(), null],
    [pip, kitchen, "Anna is vegetarian", null],
    [pip, kitchen, "Ben hates coriander", null],
    [beta, garden, "Tomatoes by the south wall", null]
  ]);
  assert.deepEqual(await stillThere(home), {
    coding: false, shopping: true, older: true, recipes: false, docx: true, garden: false, mystery: true, meeting: true
  });
  assert.deepEqual(lines.sort(), [
    `home ${home.homeId}, chat ${garden}, /files/chat/Garden notes.txt: bot ${beta}, 1 note added, deleted`,
    `home ${home.homeId}, chat ${garden}, /files/chat/Mystery notes.md: left, can't tell whose notes these are`,
    `home ${home.homeId}, chat ${kitchen}, /files/chat/Pip notes.docx: left, it couldn't be read`,
    `home ${home.homeId}, chat ${kitchen}, /files/chat/recipes-notes.txt: bot ${pip}, 2 notes added, deleted`,
    `home ${home.homeId}, chat ${room}, /files/chat/Coding notes.md: bot ${coach}, 4 notes added, skipped 1 already noted, 2 too short, 1 line cut to 500 characters, deleted`,
    `home ${home.homeId}, chat ${room}, /files/chat/Meeting notes.md: left, can't tell whose notes these are`
  ].sort());
});

test("a second run adds nothing and deletes nothing more", async (t) => {
  const home = await rossiHome(t);
  await run(home, true);
  const moved = await notesOf(home.homeId);
  const left = await stillThere(home);
  const { lines } = await run(home, true);
  assert.deepEqual(await notesOf(home.homeId), moved);
  assert.deepEqual(await stillThere(home), left);
  assert.deepEqual(lines.sort(), [
    `home ${home.homeId}, chat ${home.chats.garden}, /files/chat/Mystery notes.md: left, can't tell whose notes these are`,
    `home ${home.homeId}, chat ${home.chats.kitchen}, /files/chat/Pip notes.docx: left, it couldn't be read`,
    `home ${home.homeId}, chat ${home.chats.room}, /files/chat/Meeting notes.md: left, can't tell whose notes these are`
  ].sort());
});

test("a home whose files are in its own storage, or being moved, is left as it is", async (t) => {
  const home = await rossiHome(t);
  await knex("file_storage").insert({ workspace_id: home.homeId, kind: "webdav", settings: JSON.stringify({}), move_status: null });
  assert.deepEqual((await run(home, true)).lines, [`home ${home.homeId}: left, it keeps its files in its own storage (webdav)`]);
  await knex("file_storage").where({ workspace_id: home.homeId }).update({ kind: "mercbot", move_status: "running" });
  const moving = await run(home, true);
  assert.deepEqual(moving.lines, [`home ${home.homeId}: left, its files are being moved to other storage; run this again once the move ends`]);
  assert.equal(moving.code, 1);
  assert.deepEqual(await notesOf(home.homeId), []);
  assert.deepEqual(Object.values(await stillThere(home)), [true, true, true, true, true, true, true, true]);
});

test("a home's storage is the files package's answer, not a read of its table", async (t) => {
  const home = await rossiHome(t);
  const asked = [];
  const storageOf = async (homeIds) => {
    asked.push(homeIds.filter((homeId) => homeId === String(home.homeId)));
    return new Map([[String(home.homeId), { kind: "webdav", moveStatus: null }]]);
  };
  const { lines } = await run(home, true, storageOf);
  assert.deepEqual(lines, [`home ${home.homeId}: left, it keeps its files in its own storage (webdav)`]);
  assert.deepEqual(asked, [[String(home.homeId)]], "asked once, for every chat's home together");
  assert.deepEqual(await notesOf(home.homeId), []);
  assert.deepEqual(Object.values(await stillThere(home)), [true, true, true, true, true, true, true, true]);
});

// PostgreSQL takes at most 65,535 values in one statement: the homes are asked about in reads of their own, so a copy with
// more homes than that is answered for every one of them.
test("where homes keep their files is answered for more homes than one statement holds", async (t) => {
  const home = await rossiHome(t);
  await knex("file_storage").insert({ workspace_id: home.homeId, kind: "webdav", settings: JSON.stringify({}), move_status: null });
  const others = Array.from({ length: 70_000 }, (_, index) => String(1_000_000_000 + index));
  const storage = await home.storageOf([...others, String(home.homeId)]);
  assert.deepEqual([...storage], [[String(home.homeId), { kind: "webdav", moveStatus: null }]]);
});

test("the move's statements grow only by each file's own write, at 3 files and at 30", async (t) => {
  const { dir, store, storageOf } = await filesIn(t);
  const countAt = async (fileCount) => {
    const { homeId, people: [anna] } = await homeOfPeople({ knex, cleanup: t }, ["Anna"]);
    const [coach] = (await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Coach", color: "#1E86FC", library_template: "coach" }).returning("id")).map((row) => String(row.id));
    const chats = await seedChats(knex, homeId, Array.from({ length: fileCount }, (_, at) => ({ kind: at % 2 ? "public" : "private", title: `Chat ${at}`, people: [anna], bots: [coach] })));
    for (const chatId of chats) await chatFile(dir, homeId, chatId, "Coding notes.md", `- Fact of chat ${chatId}\n`);
    const writing = await queriesDuring(knex, () => moveNotes({ knex, notes, systemContext, store, storageOf, apps: unreadable, write: true, print: () => {} }));
    // One file's own write, alone: its notes added under the bot's lock.
    const [chatId] = await seedChats(knex, homeId, [{ kind: "private", title: "One more", people: [anna], bots: [coach] }]);
    const one = await queriesDuring(knex, () => notes.addMany({ botId: coach, chatId, texts: ["One more fact"] }, 100, { context: systemContext("count").forWorkspace(homeId) }));
    assert.equal((await knex("bot_notes").where({ bot_id: coach }).count({ n: "*" }))[0].n, String(fileCount + 1), "every file's note moved");
    return { writing, one };
  };
  const few = await countAt(3);
  const many = await countAt(30);
  assert.equal(many.one, few.one);
  assert.equal(many.writing - few.writing, 27 * few.one, "27 more files, 27 more of a file's own write");
});

test("with a files bucket, the command refuses a working copy that isn't an empty folder of its own, naming the fix", async (t) => {
  const dir = await tempFolder(t, "mercbot-notes-move-bucket-");
  const bucket = {
    MERCBOT_FILES_S3_BUCKET: "files", MERCBOT_FILES_S3_REGION: "eu-west-1", MERCBOT_FILES_S3_ENDPOINT: "http://127.0.0.1:9",
    MERCBOT_FILES_S3_ACCESS_KEY_ID: "id", MERCBOT_FILES_S3_SECRET_ACCESS_KEY: "secret", MERCBOT_FILES_PASSPHRASE: "passphrase"
  };
  await writeFile(path.join(dir, "a server's file"), "kept\n");
  const fix = /set MERCBOT_FILES_DIR to an empty folder of this command's own, never a server's/u;
  await assert.rejects(openStandaloneFiles({ env: testServerEnv({ ...bucket, MERCBOT_FILES_DIR: dir }), knex }), fix);
  await assert.rejects(openStandaloneFiles({ env: testServerEnv(bucket), knex }), fix);
});

// A bot holds at most 100 notes: a file adds its newest lines up to the bot's room, and the next file of the same bot,
// in the same run, counts what the first added. The dry run's plan says so as the write does.
test("a bot's notes stop at 100: a file adds its newest lines up to that, and its next file adds nothing", async (t) => {
  const { dir, store, storageOf } = await filesIn(t);
  const { homeId, people: [anna] } = await homeOfPeople({ knex, cleanup: t }, ["Anna"]);
  const [coach] = (await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Coach", color: "#1E86FC", library_template: "coach" }).returning("id")).map((row) => String(row.id));
  const [held, first, second] = await seedChats(knex, homeId, ["Held", "First", "Second"].map((title) => ({ kind: "private", title, people: [anna], bots: [coach] })));
  const context = systemContext("seed").forWorkspace(homeId);
  await notes.addMany({ botId: coach, chatId: held, texts: Array.from({ length: 98 }, (_, at) => `Held fact ${at + 1}`) }, 100, { context });
  await chatFile(dir, homeId, first, "Coding notes.md", "- Fact one\n- Fact two\n- Fact three\n- Fact four\n");
  await chatFile(dir, homeId, second, "Coding notes.md", "- Fact five\n");
  const home = { homeId, store, storageOf };

  const plan = await run(home, false);
  assert.deepEqual(plan.lines, [
    `home ${homeId}, chat ${first}, /files/chat/Coding notes.md: bot ${coach}, 2 notes to add, skipped 2 past the bot's 100 notes, would be deleted`,
    `home ${homeId}, chat ${second}, /files/chat/Coding notes.md: bot ${coach}, 0 notes to add, skipped 1 past the bot's 100 notes, would be deleted`
  ]);
  const moved = await run(home, true);
  assert.deepEqual(moved.lines, [
    `home ${homeId}, chat ${first}, /files/chat/Coding notes.md: bot ${coach}, 2 notes added, skipped 2 past the bot's 100 notes, deleted`,
    `home ${homeId}, chat ${second}, /files/chat/Coding notes.md: bot ${coach}, 0 notes added, skipped 1 past the bot's 100 notes, deleted`
  ]);
  assert.deepEqual((await notesOf(homeId)).filter(([, chatId]) => chatId !== String(held)), [
    [coach, String(first), "Fact three", null],
    [coach, String(first), "Fact four", null]
  ]);
});

test("the command refuses any argument but --write, printing how it's used, and opens nothing", async () => {
  const warned = [];
  const opened = [];
  const code = await runNotesMove({ argv: ["--wirte"], env: testServerEnv(), print: () => {}, warn: (line) => warned.push(line), openFiles: async (options) => (opened.push(options), null) });
  assert.equal(code, 2);
  assert.deepEqual(warned, ["Usage: npm run notes:move [-- --write]"]);
  assert.deepEqual(opened, []);
});
