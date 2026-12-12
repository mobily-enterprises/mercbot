import assert from "node:assert/strict";
import test, { after } from "node:test";
import { ADD_LIMIT } from "../../packages/bots/src/server/records/chatRepository.js";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { newHome, newPeople } from "../support/homes.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The chat records' limits and refusals that no flow reaches every day (D-112): a new chat starts with at most 200
// people and 200 bots (New room), a home's everyone chat seats more than that in pages of 200, a person's direct chat
// with a bot that's gone or archived is never made (an app's notice, appMessages.js), and a person's message is never
// written by appendEach, which marks a message unread for everyone in its chat.

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** A home of its own with `count` people (the first its owner) and the bots named, removed with the test. */
async function home(context, count, bots = {}) {
  const kit = { knex, cleanup: context };
  const people = await newPeople(kit, Array.from({ length: count }, (_, index) => `Person ${index}`));
  const { homeId } = await newHome(kit, people[0], { members: people.slice(1), name: "Limits", slug: "limits" });
  const botIds = {};
  for (const [name, columns] of Object.entries(bots)) {
    botIds[name] = String((await knex("bots").insert({ workspace_id: homeId, made_by: people[0], name, color: "#1E86FC", ...columns }).returning("id"))[0].id);
  }
  return { homeId, people, bots: botIds, asOwner: memberOptions({ userId: people[0], homeId, role: "owner" }) };
}

const chatsIn = async (homeId) => Number((await knex("conversations").where({ workspace_id: homeId }).count("* as n").first()).n);

test("a new chat of 201 people, its maker among them, is refused, and no chat is made", async (context) => {
  const { records } = await startChatRecords(knex, context);
  const { homeId, people, asOwner } = await home(context, ADD_LIMIT + 1);
  await assert.rejects(records.chats.create({ title: "Crowd", people: people.slice(1) }, asOwner), {
    statusCode: 400,
    code: "bots_chat_too_many",
    message: "A chat starts with up to 200 people and 200 bots."
  });
  assert.equal(await chatsIn(homeId), 0);
});

test("a new chat with 201 bots is refused, and no chat is made", async (context) => {
  const { records } = await startChatRecords(knex, context);
  const { homeId, asOwner } = await home(context, 1);
  const bots = Array.from({ length: ADD_LIMIT + 1 }, (_, index) => String(index + 1));
  await assert.rejects(records.chats.create({ title: "Crowd", bots }, asOwner), {
    statusCode: 400,
    code: "bots_chat_too_many",
    message: "A chat starts with up to 200 people and 200 bots."
  });
  assert.equal(await chatsIn(homeId), 0);
});

test("a new chat of 200 people, its maker among them, is made with all of them", async (context) => {
  const { records } = await startChatRecords(knex, context);
  const { people, asOwner } = await home(context, ADD_LIMIT);
  const chat = await records.chats.create({ title: "Full", people: people.slice(1) }, asOwner);
  assert.deepEqual((await knex("chat_people").where({ conversation_id: chat.id }).pluck("user_id")).map(String).sort(), [...people].sort());
});

test("a home's everyone chat seats 250 members in the statements it takes for 3, and one more page's insert", async (context) => {
  const { records } = await startChatRecords(knex, context);
  // The first seating reads the table's unique indexes once for the process (JSKIT, for onConflict): not the rows' cost.
  const warm = await home(context, 2);
  await records.chats.makeEveryoneChat({ title: "Warm" }, warm.asOwner);

  const made = async (count) => {
    const { homeId, people, asOwner } = await home(context, count);
    const { answer: chat, queries } = await queriesAndAnswer(knex, () => records.chats.makeEveryoneChat({ title: "Everyone" }, asOwner));
    const seated = (await knex("chat_people").where({ conversation_id: chat.id }).pluck("user_id")).map(String).sort();
    assert.deepEqual(seated, [...people].sort(), `every one of the ${count} members is in it`);
    assert.equal(await chatsIn(homeId), 1);
    return queries;
  };
  const few = await made(3);
  const many = await made(250);
  // The members are seated after the chat is made, each page of 200 in its insert's own transaction (BEGIN, insert,
  // COMMIT): a page that failed leaves the rest to the next change of the home's people (syncMembers).
  assert.equal(many, few + 3, `250 members take the statements 3 do (${few}), and the next page of 200's insert in its transaction`);
});

test("a person's direct chat with an archived bot is refused, naming it, and no chat is made", async (context) => {
  const { records, systemContext } = await startChatRecords(knex, context);
  const { homeId, people, bots } = await home(context, 2, { Pulse: { archived_at: new Date() } });
  const asHome = { context: systemContext("an app's notice to the home's members").forWorkspace(homeId) };
  await assert.rejects(records.chats.directsWith(bots.Pulse, people, asHome), {
    statusCode: 409,
    code: "bots_bot_archived",
    message: "Pulse is archived. Resume it to continue."
  });
  assert.equal(await chatsIn(homeId), 0);
});

test("a person's direct chat with a bot that isn't there is refused, and no chat is made", async (context) => {
  const { records, systemContext } = await startChatRecords(knex, context);
  const { homeId, people, bots } = await home(context, 1, { Gone: {} });
  await knex("bots").where({ id: bots.Gone }).del();
  const asHome = { context: systemContext("an app's notice to the home's members").forWorkspace(homeId) };
  await assert.rejects(records.chats.directsWith(bots.Gone, people, asHome), { statusCode: 404, code: "bots_bot_not_found", message: "Bot not found." });
  assert.equal(await chatsIn(homeId), 0);
});

test("appendEach refuses a person's message, which only append writes, and writes nothing", async (context) => {
  const { records, systemContext } = await startChatRecords(knex, context);
  const { homeId, people, bots } = await home(context, 1, { Chef: {} });
  const asHome = { context: systemContext("an app's notice to the home's members").forWorkspace(homeId) };
  const chats = await records.chats.directsWith(bots.Chef, people, asHome);
  const chatId = chats.get(people[0]);
  await assert.rejects(records.messages.appendEach([
    { chatId, kind: "text", role: "bot", authorBotId: bots.Chef, body: { text: "Hello" } },
    { chatId, kind: "text", role: "user", body: { text: "Hi" } }
  ], asHome), {
    name: "TypeError",
    message: "messages.appendEach() writes bots' messages and Mercbot's lines; a person's goes through append()."
  });
  assert.deepEqual(await knex("messages").where({ conversation_id: chatId }).pluck("id"), []);
});
