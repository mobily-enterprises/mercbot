import assert from "node:assert/strict";
import test, { after } from "node:test";
import { pushRecipients } from "../../packages/bots/src/server/records/pushQueueRepository.js";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { newHome } from "../support/homes.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A line Mercbot posts for one person (plan item 17: where he took them, the card he opened, their preference changes,
// their own room settings; `body.forUserId`) is kept with whom it is for (messages.for_user_id) and seen by that person
// alone: another person's reads of the chat (its pages, what changed since, around a message, Find in chat) never
// answer it, it marks the room unread for nobody else and notifies nobody else; the chat's bots still read it, as
// what happened in the chat. Against the disposable test database.

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** A room of Anna and Ben with their bot Chef, a line said to both, then a line for Anna alone. */
async function roomWithALineForAnna(context) {
  const { records } = await startChatRecords(knex, context);
  const [anna, ben] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  const { homeId } = await newHome({ knex, cleanup: context }, anna, { members: [ben], name: "Rossi", slug: "lines-for-one" });
  const chef = String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Chef", color: "#1E86FC" }).returning("id"))[0].id);
  const room = (await seedChat(knex, { homeId, kind: "public", title: "Kitchen", people: [anna, ben], bots: [chef] })).id;
  const asAnna = memberOptions({ userId: anna, homeId });
  const asBen = memberOptions({ userId: ben, homeId });
  const since = await records.messages.changeHorizon(asBen);
  const [shared] = await records.messages.append(room, [{ role: "user", kind: "text", body: { text: "Recipes later?" } }], asBen);
  await records.chats.markRead(room, shared.id, asAnna);
  const [line] = await records.messages.append(room, [{ role: "bot", kind: "event", authorBotId: chef,
    body: { text: "Went to “Recipes”", detail: "Went to “Recipes”", forUserId: anna } }], asAnna);
  return { records, anna, ben, chef, homeId, room, asAnna, asBen, since, shared, line };
}

const ids = (messages) => messages.map((message) => String(message.id));

test("a line for one person is kept with whom it is for, and only they read it in the chat", async (context) => {
  const { records, anna, room, asAnna, asBen, since, shared, line } = await roomWithALineForAnna(context);
  assert.equal(String((await knex("messages").where({ id: line.id }).first("for_user_id")).for_user_id), anna);
  assert.equal((await knex("messages").where({ id: shared.id }).first("for_user_id")).for_user_id, null, "a line for everyone is no one's");

  const { messages: hers } = await records.messages.timeline(room, {}, asAnna);
  const { messages: his } = await records.messages.timeline(room, {}, asBen);
  assert.deepEqual([ids(hers), ids(his)], [[shared.id, line.id], [shared.id]], "the chat's page");
  assert.deepEqual([ids(await records.messages.catchUp(room, since, asAnna)), ids(await records.messages.catchUp(room, since, asBen))],
    [[shared.id, line.id], [shared.id]], "what changed since");
  const around = async (options) => ids((await records.messages.messagesAround(room, shared.id, { before: 5, after: 5 }, options)).after);
  assert.deepEqual([await around(asAnna), await around(asBen)], [[line.id], []], "around a message");
  const later = String(Number(line.id) + 1);
  assert.deepEqual([(await records.messages.findBefore(room, "Recipes”", later, asAnna)).count, (await records.messages.findBefore(room, "Recipes”", later, asBen)).count],
    [1, 0], "Find in chat");
});

test("a line for one person marks the room unread and notifies for nobody else, and the chat's bots still read it", async (context) => {
  const { records, anna, ben, chef, homeId, room, line } = await roomWithALineForAnna(context);
  const unread = Object.fromEntries((await knex("chat_people").where({ conversation_id: room }).select("user_id", "unread"))
    .map((place) => [String(place.user_id), place.unread]));
  assert.equal(unread[ben], false, "Ben's place stays read");
  assert.equal(await knex("push_queue").where({ chat_id: room, user_id: ben, message_id: line.id }).first(), undefined, "nothing queued for Ben");

  const people = [{ userId: anna, muted: false }, { userId: ben, muted: false }];
  const forAnna = [{ role: "bot", kind: "event", authorUserId: null, body: { text: "Went to “Recipes”", forUserId: anna } }];
  assert.deepEqual(pushRecipients(forAnna, people, { work: "chat", personId: anna, direct: true }), [{ userId: anna, kind: "messages" }],
    "even in two people's direct chat, only the one it's for");

  const reader = { context: records.readers.forBot({ homeId, botId: chef, chatId: room, askerId: ben }) };
  assert.ok(ids((await records.messages.timeline(room, {}, reader)).messages).includes(line.id), "the bots read what happened in the chat");
});

test("a read for nobody (a system context's, around a message) answers the lines for everyone, none for one person", async (context) => {
  const { records, homeId, room, shared, line } = await roomWithALineForAnna(context);
  const { systemContext } = await startChatRecords(knex, context);
  const inHome = { context: systemContext("read the messages around a message").forWorkspace(homeId) };
  const found = await records.messages.messagesAround(room, shared.id, { before: 5, after: 5 }, inHome);
  assert.deepEqual([String(found.message.id), ids(found.after)], [shared.id, []], "around the message, without Anna's line");
  assert.ok(line.id, "Anna's line is there to leave out");
});

test("what a person's page is answered since its last message, and the chat list's preview, leave out another's line", async (context) => {
  const { records, room, asAnna, asBen, shared, line } = await roomWithALineForAnna(context);
  assert.deepEqual([ids(await records.messages.messagesAfter(room, shared.id, asAnna)), ids(await records.messages.messagesAfter(room, shared.id, asBen))],
    [[line.id], []], "the reply route's answer since the page's last message");
  assert.equal(await records.messages.messageIn(room, line.id, asBen), null, "a quote or a press of the line by its id finds none");
  assert.equal(String((await records.messages.messageIn(room, line.id, asAnna)).id), line.id, "hers finds it");
  const [preview] = await records.messages.latestPerConversation([room], asBen);
  assert.equal(String(preview.id), shared.id, "the list previews the line for everyone");
});

test("a notification for a line said to everyone and then one for another person is about the line said to everyone", async (context) => {
  const { records, anna, ben, chef, room, asAnna } = await roomWithALineForAnna(context);
  const [said, forAnna] = await records.messages.append(room, [
    { role: "bot", kind: "text", authorBotId: chef, body: { text: "Ben, dinner's at eight.", mentionedPeople: [{ id: ben, name: "Ben" }] } },
    { role: "bot", kind: "event", authorBotId: chef, body: { text: "Opened the people card", detail: "Opened the people card", forUserId: anna } }
  ], asAnna);
  const queued = await knex("push_queue").where({ chat_id: room, user_id: ben }).pluck("message_id");
  assert.deepEqual(queued.map(String), [String(said.id)], `Ben's notification is about what was said to him, never ${forAnna.id}`);
});
