import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { createFileTransfer } from "../../packages/files/src/server/fileTransfer.js";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// A bot's transfer_file (D-120): copying or moving a file to another place is always a card for the person the bot works
// for, and nothing changes until they say yes; then it's the same transfer as the file browser's, as them and
// confirmed. Nobody else answers the card. move_file only moves and renames inside one folder. A stand-in for the
// model; no provider. The file's tests share one home: Anna and Ben, with Chef in their private chat Plans, and Ben's
// public room Lobby; each test makes the files it moves.

// What each turn's stand-in model calls, and what the tool answered.
let calls = [];
const answers = [];
const sharedCleanups = [];
let world = null;

before(async () => {
  const cleanup = { after: (work) => sharedCleanups.push(work) };
  const store = fileStoreIn(await tempFolder(cleanup, "mercbot-transfer-card-"));
  // The transfer is built on the turns' own records once they're started.
  const real = {};
  const transfer = {
    places: (...args) => real.transfer.places(...args),
    chatNamed: (...args) => real.transfer.chatNamed(...args),
    transfer: (...args) => real.transfer.transfer(...args)
  };
  const pages = { pathChanged: async () => {}, pathsChanged: async () => {}, copied: async () => {} };
  const kit = await startChatTurns(cleanup, {
    files: { store, pages, transfer },
    reply: async (_bot, _history, tools) => {
      for (const [tool, input] of calls) answers.push(await tools[tool].execute(input));
      calls = [];
      return { text: "Asked.", transcript: [] };
    }
  });
  real.transfer = createFileTransfer({ files: { store, pages, media: { on: false } }, records: kit.records });
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  const [chef] = await botsOf(kit, homeId, anna, ["Chef"]);
  const plans = await seedChat(kit.knex, { homeId, kind: "private", title: "Plans", people: [anna, ben], bots: [chef] });
  const lobby = await seedChat(kit.knex, { homeId, kind: "public", title: "Lobby", people: [ben] });
  world = { kit, store, homeId, anna, ben, plans, lobby };
});
after(async () => {
  while (sharedCleanups.length) await sharedCleanups.pop()();
});

const as = (person) => memberOptions({ userId: person, homeId: world.homeId });
const chatPlace = (chatId) => world.store.widened(world.store.placeFor({ homeId: world.homeId, chatId }));
/** A file's text in a chat's place, or null when it isn't there. */
const read = async (chatId, at) => fs.readFile(await world.store.resolve(chatPlace(chatId), at, { reading: true }), "utf8").catch(() => null);
/** Writes `text` at `at` in Plans' place. */
const write = async (at, text) => {
  const file = await world.store.resolve(chatPlace(world.plans.id), at);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
/** Anna asks Chef in Plans, whose turn calls `tools`; the newest card there. */
const ask = async (tools) => {
  const { kit, plans, anna } = world;
  calls = tools;
  const sent = await kit.turns.chat.sendMessage(plans.id, { text: "Chef?" }, as(anna));
  await kit.turns.chat.reply(plans.id, { afterMessageId: sent.messages.at(-1).id }, undefined, as(anna));
  await kit.drain();
  return kit.knex("messages").where({ conversation_id: plans.id, kind: "choice" }).orderBy("id", "desc").first();
};
/** The newest event said in Plans: its text and detail. */
const lastEvent = async () => {
  const said = await world.kit.knex("messages").where({ conversation_id: world.plans.id, kind: "event" }).orderBy("id", "desc").first();
  return [said.body.text, said.body.detail];
};
const answer = (card, choice, person = world.anna) => world.kit.turns.chat.answerChoice(world.plans.id, String(card.id), [choice], as(person));

test("move_file stays inside one folder: to another it points at transfer_file, and nothing moves", async () => {
  await write("/files/chat/stay.txt", "Stay");
  await ask([["moveFile", { from: "/files/chat/stay.txt", to: "/files/shared/stay.txt" }]]);
  assert.deepEqual(answers.at(-1), {
    error: "move_file only moves and renames inside one of the folders. To put it in another folder or another room, use transfer_file, which asks the person first."
  });
  assert.deepEqual([await read(world.plans.id, "/files/chat/stay.txt"), await read(world.plans.id, "/files/shared/stay.txt")], ["Stay", null]);
});

test("transfer_file asks its person on a card, and changes nothing until the yes", async () => {
  await write("/files/chat/plan.txt", "Rome in May");
  const card = await ask([["transferFile", { mode: "move", from: { path: "/files/chat/plan.txt" }, to: { folder: "/files/shared" } }]]);
  assert.equal(answers.at(-1).status, "waiting_for_approval");
  assert.deepEqual([card.body.action.id, card.body.question, card.body.for.id], ["transfer_file", "Move plan.txt from this chat to Home files?", world.anna]);
  assert.equal(await read(world.plans.id, "/files/chat/plan.txt"), "Rome in May", "nothing changes until the yes");
  assert.equal(await read(world.plans.id, "/files/shared/plan.txt"), null);
});

test("someone else in the chat can't answer the card, and nothing moves", async () => {
  await write("/files/chat/annas.txt", "Anna's");
  const card = await ask([["transferFile", { mode: "move", from: { path: "/files/chat/annas.txt" }, to: { folder: "/files/shared" } }]]);
  // Ben is in the chat, but the card is Anna's.
  await assert.rejects(answer(card, "Go ahead", world.ben), { statusCode: 403, code: "bots_waiting_for_other" });
  assert.deepEqual([await read(world.plans.id, "/files/chat/annas.txt"), await read(world.plans.id, "/files/shared/annas.txt")], ["Anna's", null]);
});

test("its person's yes moves the file, though the chat is private, and says where it went", async () => {
  await write("/files/chat/moved.txt", "Moved here");
  const card = await ask([["transferFile", { mode: "move", from: { path: "/files/chat/moved.txt" }, to: { folder: "/files/shared" } }]]);
  // The card asked Anna where it goes.
  await answer(card, "Go ahead");
  assert.deepEqual([await read(world.plans.id, "/files/chat/moved.txt"), await read(world.plans.id, "/files/shared/moved.txt")], [null, "Moved here"]);
  assert.deepEqual(await lastEvent(), ["Moved", "moved.txt is now in Home files, at /files/shared/moved.txt."]);
});

test("\"Don't do it\" on a copy into a room by its name copies nothing", async () => {
  await write("/files/shared/declined.txt", "Declined");
  const card = await ask([["transferFile", { mode: "copy", from: { path: "/files/shared/declined.txt" }, to: { folder: "/files/chat", room: "lobby" } }]]);
  assert.equal(card.body.question, "Copy declined.txt from Home files to \"lobby\"?");
  await answer(card, "Don't do it");
  assert.equal(await read(world.lobby.id, "/files/chat/declined.txt"), null);
});

// A room's files change only by its people (D-74 amended 2026-12-23): her yes copies nothing into a room she only reads.
test("a copy into a room by its name, a room its person can open though she isn't in it, is refused on the yes, and nothing is copied", async () => {
  await write("/files/shared/copied.txt", "Copied");
  const card = await ask([["transferFile", { mode: "copy", from: { path: "/files/shared/copied.txt" }, to: { folder: "/files/chat", room: "Lobby" } }]]);
  await answer(card, "Go ahead");
  assert.deepEqual(await lastEvent(), ["That didn't work", "Join this room to change its files."]);
  assert.deepEqual([await read(world.lobby.id, "/files/chat/copied.txt"), await read(world.plans.id, "/files/shared/copied.txt")], [null, "Copied"]);
});

test("a room nobody can name here is said on the yes, and nothing is copied", async () => {
  await write("/files/shared/attic.txt", "Attic");
  const card = await ask([["transferFile", { mode: "copy", from: { path: "/files/shared/attic.txt" }, to: { folder: "/files/chat", room: "Attic" } }]]);
  await answer(card, "Go ahead");
  assert.deepEqual(await lastEvent(), ["That didn't work", "There's no room or chat called \"Attic\" here."]);
  assert.equal(await read(world.lobby.id, "/files/chat/attic.txt"), null);
});

test("a file that isn't there gets no card, and the bot is told", async () => {
  const before = await world.kit.knex("messages").where({ conversation_id: world.plans.id, kind: "choice" }).orderBy("id", "desc").first();
  const newest = await ask([["transferFile", { mode: "copy", from: { path: "/files/chat/none.txt" }, to: { folder: "/files/shared" } }]]);
  assert.deepEqual(answers.at(-1), { error: "/files/chat/none.txt isn't there. list_files shows the files." });
  assert.equal(newest?.id, before?.id, "no new card");
});

test("a folder named with a slash after it is that folder, by its name on the card", async () => {
  await fs.mkdir(await world.store.resolve(chatPlace(world.plans.id), "/files/chat/Reports"), { recursive: true });
  const card = await ask([["transferFile", { mode: "copy", from: { path: "/files/chat/Reports/" }, to: { folder: "/files/shared" } }]]);
  assert.equal(card.body.question, "Copy Reports from this chat to Home files?");
});

test("a top folder named with a slash after it isn't one to move", async () => {
  await ask([["transferFile", { mode: "copy", from: { path: "/files/chat/" }, to: { folder: "/files/shared" } }]]);
  assert.deepEqual(answers.at(-1), { error: "Name a file or folder, not one of the folders themselves." });
});
