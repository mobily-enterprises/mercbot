import assert from "node:assert/strict";
import test, { after } from "node:test";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { seedChats } from "../support/chatFixtures.mjs";
import { chatService } from "../support/chatService.mjs";
import { newHome } from "../support/homes.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Mark all seen (amazing mode's While you were away, plan item 15): every waiting room the person names is marked read
// in one request (POST /chats/read { chatIds }), under their own rights: their own places alone, in rooms they may read,
// each unread one read and its "@" cleared, and their other pages told once, of the rooms that changed. One UPDATE
// marks them all, so thirty rooms cost what one does. Against the disposable test database.

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** A home of Anna and Ben, with `count` rooms of theirs unread for Anna (one with her "@" too), and the service. */
async function waitingRooms(context, count) {
  const parts = await startChatRecords(knex, context);
  const [anna, ben] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  const { homeId } = await newHome({ knex, cleanup: context }, anna, { members: [ben], name: "Rossi", slug: "read-many" });
  const rooms = await seedChats(knex, homeId, Array.from({ length: count }, (_, at) => ({ title: `Room ${at}`, people: [anna, ben] })));
  await knex("chat_people").whereIn("conversation_id", rooms).update({ unread: true });
  await knex("chat_people").where({ conversation_id: rooms[0], user_id: anna }).update({ mentioned_at: new Date() });
  const service = chatService(parts);
  return { ...service, anna, ben, homeId, rooms, asAnna: memberOptions({ userId: anna, homeId }) };
}

const placesOf = async (rooms, userId) => (await knex("chat_people").whereIn("conversation_id", rooms).where({ user_id: userId })
  .select("unread", "mentioned_at")).map((place) => [place.unread, place.mentioned_at]);

test("Mark all seen reads every room named for the person alone, clears its \"@\", and tells their pages once", async (context) => {
  const { chats, heard, anna, homeId, rooms, asAnna } = await waitingRooms(context, 3);
  heard.length = 0;
  // A room already read is named too: it changes nothing and isn't told.
  await knex("chat_people").where({ conversation_id: rooms[2], user_id: anna }).update({ unread: false });

  assert.deepEqual(await chats.markReadMany([rooms[0], rooms[1], rooms[1], rooms[2]], asAnna), { ok: true });
  assert.deepEqual(await placesOf(rooms, anna), [[false, null], [false, null], [false, null]], "each read, the \"@\" gone");
  assert.deepEqual((await knex("chat_people").whereIn("conversation_id", rooms).whereNot({ user_id: anna }).pluck("unread")),
    [true, true, true], "Ben's places are his own: still unread");
  // The news names the rooms' home, as every chat's does: a page of another home of hers leaves it alone.
  assert.deepEqual(heard, [{ keys: [anna], type: "chat", chatIds: [rooms[0], rooms[1]].sort((a, b) => a - b), change: "read", homeId }],
    "her pages hear once, of the rooms that changed");

  await chats.markReadMany(rooms, asAnna);
  assert.equal(heard.length, 1, "nothing left to read tells no one");
});

test("Mark all seen takes up to 200 room ids, and leaves the rooms of another home alone", async (context) => {
  const { chats, anna, rooms, asAnna } = await waitingRooms(context, 1);
  const other = await waitingRooms(context, 1);
  await chats.markReadMany([...rooms, ...other.rooms], asAnna);
  assert.deepEqual((await placesOf(other.rooms, anna)).map(([unread]) => unread), [true], "her place in another home stays unread");

  for (const wrong of [undefined, "1", [], Array.from({ length: 201 }, (_, at) => String(at + 1))]) {
    await assert.rejects(chats.markReadMany(wrong, asAnna), { statusCode: 400, code: "bots_chats_read_invalid" });
  }
  assert.deepEqual(await placesOf(rooms, anna), [[false, null]]);
});

test("marking another person's chats read changes none of their places", async (context) => {
  const { chats, heard, ben, homeId, asAnna } = await waitingRooms(context, 1);
  // Ben's private room, and a public one of his Anna isn't in: both waiting for him, with his "@".
  const bens = await seedChats(knex, homeId, [{ kind: "private", title: "Ben's own", people: [ben] }, { title: "Ben's room", people: [ben] }]);
  const mentioned = new Date("2026-12-20T09:00:00Z");
  await knex("chat_people").whereIn("conversation_id", bens).update({ unread: true, mentioned_at: mentioned });
  heard.length = 0;

  assert.deepEqual(await chats.markReadMany(bens, asAnna), { ok: true });
  assert.deepEqual(await placesOf(bens, ben), [[true, mentioned], [true, mentioned]], "his places still wait for him");
  assert.deepEqual(heard, [], "no one is told");
});

test("marking thirty rooms read costs what marking one does", async (context) => {
  const one = await waitingRooms(context, 1);
  const thirty = await waitingRooms(context, 30);
  const single = await queriesDuring(knex, () => one.chats.markReadMany(one.rooms, one.asAnna));
  const many = await queriesDuring(knex, () => thirty.chats.markReadMany(thirty.rooms, thirty.asAnna));
  assert.equal(many, single);
  assert.deepEqual((await placesOf(thirty.rooms, thirty.anna)).filter(([unread]) => unread), []);
});
