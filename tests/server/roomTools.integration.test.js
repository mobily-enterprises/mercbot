import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createFileTransfer } from "../../packages/files/src/server/fileTransfer.js";
import { PERSONS_OWN_TOOLS } from "../../packages/bots/src/server/botTools.js";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { fileStoreIn, tempFolder } from "../support/tempFolder.mjs";

// manage's room and member actions (assistantTools.js, roomTools.js): a bot changes a room when the person asks, as them, through the same
// functions Classic's routes call (chatMembers.js), so who may is decided as there. What can be put back is done at once
// and said in a line whose Undo (`body.undo`) the page runs through Classic's routes, here through the functions those
// routes call; archiving, deleting and taking a person out are only ever a card. A stand-in for the model; no provider.
// The file's tests share one home: Anna its owner, Ben a member and Cara an admin, with the bots Chef and Pantry; each
// test makes its own rooms.

let calls = [];
const answers = [];
const sharedCleanups = [];
let world = null;

before(async () => {
  const cleanup = { after: (work) => sharedCleanups.push(work) };
  const store = fileStoreIn(await tempFolder(cleanup, "mercbot-room-tools-"));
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
      return { text: "OK.", transcript: [] };
    }
  });
  real.transfer = createFileTransfer({ files: { store, pages, media: { on: false } }, records: kit.records });
  const { homeId, people: [anna, ben, cara] } = await homeOfPeople(kit, ["Anna", "Ben", { name: "Cara", role: "admin" }]);
  const [chef, pantry] = await botsOf(kit, homeId, anna, ["Chef", "Pantry"]);
  world = { kit, homeId, anna, ben, cara, chef, pantry };
});
after(async () => {
  while (sharedCleanups.length) await sharedCleanups.pop()();
});

const as = (person) => memberOptions({ userId: person, homeId: world.homeId });
let rooms = 0;
/** A public room of its own for a test, made by `madeBy`, with Anna, Ben and Cara and the bots named (Chef first, leading). */
async function room(title, { madeBy = world.anna, bots = [world.chef] } = {}) {
  rooms += 1;
  const { knex } = world.kit;
  const { id, chatBotIds } = await seedChat(knex, {
    homeId: world.homeId, kind: "public", title: `${title} ${rooms}`, people: [world.anna, world.ben, world.cara], bots, madeBy
  });
  await knex("conversations").where({ id }).update({ lead_chat_bot_id: chatBotIds.get(String(bots[0])) });
  return { id, title: `${title} ${rooms}` };
}
/** `person` asks Chef in `chatId`, whose turn calls `tool` with `input`: what the tool answered. */
async function ask(person, chatId, tool, input) {
  const { kit, chef } = world;
  calls = [[tool, input]];
  const sent = await kit.turns.chat.sendMessage(chatId, { text: `<@bot:${chef}> please` }, as(person));
  await kit.turns.chat.reply(chatId, { afterMessageId: sent.messages.at(-1).id }, undefined, as(person));
  await kit.drain();
  return answers.at(-1);
}
const chatOf = async (chatId, person = world.ben) => (await world.kit.chats.get(chatId, as(person))).chat;
/** The newest line with an Undo in a chat: its words and its Undo. */
async function undoLine(chatId) {
  const line = await world.kit.knex("messages").where({ conversation_id: chatId, kind: "event" }).whereRaw("body->'undo' is not null").orderBy("id", "desc").first();
  return line ? { text: line.body.text, undo: line.body.undo, ...(line.body.forUserId ? { forUserId: line.body.forUserId } : {}) } : null;
}
/** The newest card in a chat. */
const newestCard = (chatId) => world.kit.knex("messages").where({ conversation_id: chatId, kind: "choice" }).orderBy("id", "desc").first();
/**
 * A line's Undo, as the page runs it (MercbotUndoChip.vue), through the functions Classic's routes call, as `person`. The
 * page's own mapping of a line to its route is tests/client/botUndo.vitest.js's.
 */
function runUndo(undo, person) {
  const { chats } = world.kit;
  const options = as(person);
  if (undo.op === "place") return chats.changePlace(undo.chatId, undo.changes, options);
  if (undo.op === "rename") return chats.change(undo.chatId, { title: undo.title }, options);
  if (undo.op === "joinIn") return chats.change(undo.chatId, { botsJoinIn: undo.on }, options);
  if (undo.op === "addBot") return chats.addBot(undo.chatId, undo.botId, options);
  if (undo.op === "leader") return chats.chooseLeader(undo.chatId, undo.botId, options);
  throw new Error(`No undo ${undo.op} here.`);
}

// The refusal itself, in its words and doing nothing, is botsWorkRefusals.test.js's, for each tool on this list.
test("manage is on the list of tools only the person's own turn may use", () => {
  assert.ok(PERSONS_OWN_TOOLS.includes("manage"));
});
test("muting a room is done at once, said with Undo, and its Undo unmutes it", async () => {
  const { id } = await room("Mute");
  const answer = await ask(world.ben, id, "manage", { action: "mute" });
  assert.equal(answer.status, "done");
  assert.equal((await chatOf(id)).place.muted, true);
  const line = await undoLine(id);
  assert.deepEqual(line, { text: "Muted this chat", undo: { op: "place", chatId: id, changes: { muted: false } }, forUserId: String(world.ben) });
  await runUndo(line.undo, world.ben);
  assert.equal((await chatOf(id)).place.muted, false);
});

test("putting away another room by its name hides it from the person's list, and its Undo brings it back", async () => {
  const here = await room("Asking");
  const other = await room("Elsewhere");
  await ask(world.ben, here.id, "manage", { action: "put_away", room: other.title });
  assert.equal((await chatOf(other.id)).place.hidden, true);
  assert.equal((await chatOf(here.id)).place.hidden, false, "the chat asked in is as it was");
  const line = await undoLine(here.id);
  assert.equal(line.text, `Put away “${other.title}”`);
  await runUndo(line.undo, world.ben);
  assert.equal((await chatOf(other.id)).place.hidden, false);
});

test("marking another room read clears its unread mark, and its Undo marks it unread again", async () => {
  const here = await room("Reading from");
  const other = await room("Unread");
  await world.kit.knex("chat_people").where({ conversation_id: other.id, user_id: world.ben }).update({ unread: true });
  await ask(world.ben, here.id, "manage", { action: "mark_read", room: other.title });
  assert.equal((await chatOf(other.id)).place.unread, false);
  await runUndo((await undoLine(here.id)).undo, world.ben);
  assert.equal((await chatOf(other.id)).place.unread, true);
});

test("its maker renames a room at once, and its Undo gives it its old name back", async () => {
  const { id, title } = await room("Old name", { madeBy: world.ben });
  await ask(world.ben, id, "manage", { action: "rename_room", name: "New name" });
  assert.equal((await chatOf(id)).title, "New name");
  const line = await undoLine(id);
  assert.deepEqual(line, { text: "Renamed this chat to “New name”", undo: { op: "rename", chatId: id, title } });
  await runUndo(line.undo, world.ben);
  assert.equal((await chatOf(id)).title, title);
});

test("an admin renames a room someone else started, as Classic lets them", async () => {
  const { id } = await room("Admins may", { madeBy: world.anna });
  const answer = await ask(world.cara, id, "manage", { action: "rename_room", name: "Renamed by Cara" });
  assert.equal(answer.status, "done");
  assert.equal((await chatOf(id)).title, "Renamed by Cara");
});

test("a member who didn't start the room is refused a rename in Classic's words, and nothing changes", async () => {
  const { id, title } = await room("Not Ben's", { madeBy: world.anna });
  const answer = await ask(world.ben, id, "manage", { action: "rename_room", name: "Ben's now" });
  assert.deepEqual(answer, { error: "Only the person who started this chat and the home's owners and admins can rename it." });
  assert.equal((await chatOf(id)).title, title);
  assert.equal(await undoLine(id), null, "no line is said");
});

test("switching join-in on is done at once, and its Undo switches it off again", async () => {
  const { id } = await room("Join in", { madeBy: world.ben });
  await ask(world.ben, id, "manage", { action: "join_in_on" });
  assert.equal((await chatOf(id)).botsJoinIn, true);
  const line = await undoLine(id);
  assert.deepEqual(line.undo, { op: "joinIn", chatId: id, on: false });
  await runUndo(line.undo, world.ben);
  assert.equal((await chatOf(id)).botsJoinIn, false);
});

test("archiving is a card that changes nothing until the person's yes, which archives the room as them", async () => {
  const here = await room("Archive from");
  const target = await room("Attic", { madeBy: world.ben });
  const answer = await ask(world.ben, here.id, "manage", { action: "archive_room", room: target.title });
  assert.equal(answer.status, "waiting_for_approval");
  const card = await newestCard(here.id);
  assert.deepEqual([card.body.action.id, card.body.for.id], ["archive_room", world.ben]);
  assert.equal(card.body.question, `Archive "${target.title}"? It becomes read-only for everyone in it, and its bots' recurring tasks there pause. It can be unarchived later.`);
  assert.equal((await chatOf(target.id)).archivedAt, null, "nothing is archived until the yes");
  await world.kit.turns.chat.answerChoice(here.id, String(card.id), ["Go ahead"], as(world.ben));
  assert.notEqual((await chatOf(target.id)).archivedAt, null);
});

test("deleting a room is a card naming what goes, and nothing is deleted before the yes", async () => {
  const here = await room("Delete from");
  const target = await room("Doomed", { madeBy: world.ben });
  const answer = await ask(world.ben, here.id, "manage", { action: "delete_room", room: target.title });
  assert.equal(answer.status, "waiting_for_approval");
  const card = await newestCard(here.id);
  assert.equal(card.body.question, `Delete "${target.title}" for everyone, with all its messages, files and computers? This can't be undone.`);
  assert.equal((await chatOf(target.id)).id, target.id, "the room is still there");
  await world.kit.turns.chat.answerChoice(here.id, String(card.id), ["Don't do it"], as(world.ben));
  assert.equal((await chatOf(target.id)).id, target.id, "a no deletes nothing");
});

test("a member who may not archive a room gets no card, only Classic's refusal", async () => {
  const { id } = await room("Anna's attic", { madeBy: world.anna });
  const answer = await ask(world.ben, id, "manage", { action: "archive_room" });
  assert.deepEqual(answer, { error: "Only the person who started this chat and the home's owners and admins can archive it." });
  assert.equal(await newestCard(id), undefined);
});

test("taking a bot out is done at once, and its Undo brings it back in", async () => {
  const { id } = await room("Two bots", { bots: [world.chef, world.pantry] });
  await ask(world.ben, id, "manage", { action: "take_bot_out", name: "pantry" });
  assert.deepEqual((await chatOf(id)).bots.map((bot) => bot.botId), [world.chef]);
  const line = await undoLine(id);
  assert.deepEqual(line, { text: "Took Pantry out of this chat", undo: { op: "addBot", chatId: id, botId: world.pantry } });
  await runUndo(line.undo, world.ben);
  assert.deepEqual((await chatOf(id)).bots.map((bot) => bot.botId).sort(), [world.chef, world.pantry].sort());
});

test("making a bot leader is done at once, and its Undo gives the lead back", async () => {
  const { id } = await room("Leaders", { bots: [world.chef, world.pantry] });
  await ask(world.ben, id, "manage", { action: "make_leader", name: "Pantry" });
  assert.equal((await chatOf(id)).leaderBotId, world.pantry);
  const line = await undoLine(id);
  assert.deepEqual(line, { text: "Pantry leads this chat now", undo: { op: "leader", chatId: id, botId: world.chef } });
  await runUndo(line.undo, world.ben);
  assert.equal((await chatOf(id)).leaderBotId, world.chef);
});

test("taking a person out is a card, and only its yes takes them out", async () => {
  const { id } = await room("People", { madeBy: world.ben });
  const answer = await ask(world.ben, id, "manage", { action: "take_person_out", name: "Cara" });
  assert.equal(answer.status, "waiting_for_approval");
  const card = await newestCard(id);
  assert.deepEqual([card.body.action.id, card.body.question], ["take_person_out", `Take Cara out of "People ${rooms}"?`]);
  assert.ok((await chatOf(id)).people.some((person) => person.userId === world.cara), "Cara is still in it");
  await world.kit.turns.chat.answerChoice(id, String(card.id), ["Go ahead"], as(world.ben));
  assert.ok(!(await chatOf(id)).people.some((person) => person.userId === world.cara));
});

test("a member who didn't start the room is refused taking a person out, with no card", async () => {
  const { id } = await room("Not Ben's people", { madeBy: world.anna });
  const answer = await ask(world.ben, id, "manage", { action: "take_person_out", name: "Cara" });
  assert.deepEqual(answer, { error: "Only the person who started this chat and the home's owners and admins can remove people from it." });
  assert.equal(await newestCard(id), undefined);
});
