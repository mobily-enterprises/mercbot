import assert from "node:assert/strict";
import test from "node:test";
import { seedChat } from "../support/chatFixtures.mjs";
import { homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// Blocking a person in a home (D-227): the blocked person can't start a direct chat with the one who blocked them, nor
// write in the one they have, and their "@" and notifications don't reach them, while the blocker can still write to
// them and both stay in the rooms they share. A person's list is their own and their home's: blocking yourself or
// someone who isn't in the home is refused, and unblocking undoes it all. Against the disposable test database; no bot
// is asked to answer.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** A home of Anna, Ben and Carla, and the turns. */
async function setup(context) {
  const kit = await startChatTurns(context);
  const { homeId, people: [anna, ben, carla] } = await homeOfPeople(kit, ["Anna", "Ben", "Carla"]);
  const as = (person) => kit.as(person, homeId);
  /** `person` writes `text` in a chat; the message as stored. */
  const say = async (chatId, person, text) => (await kit.turns.chat.sendMessage(chatId, { text }, as(person))).messages.at(-1);
  const place = async (chatId, person) => (await kit.chats.get(chatId, as(person))).chat.place;
  const queuedFor = async (chatId) => (await kit.knex("push_queue").where({ chat_id: chatId }).select("user_id")).map((row) => String(row.user_id)).sort();
  return { ...kit, homeId, anna, ben, carla, as, say, place, queuedFor };
}

const BLOCKED = { statusCode: 409, code: "bots_person_blocked", message: "You can't message this person." };

test("someone blocked can't start a direct chat with, or write to, the one who blocked them, who can still write to them", async (context) => {
  const { chats, anna, ben, carla, as, say } = await setup(context);
  const { chat: pair } = await chats.personDirect(ben, as(anna));
  await say(pair.id, ben, "Hi Anna");

  assert.deepEqual(await chats.block(ben, as(anna)), { blocked: [ben] });
  await assert.rejects(say(pair.id, ben, "Anna?"), BLOCKED, "not in the chat they have");
  await assert.rejects(chats.personDirect(anna, as(ben)), BLOCKED, "nor by starting one");
  assert.equal((await say(pair.id, anna, "Please stop.")).body.text, "Please stop.", "the blocker still writes to them");
  assert.ok((await chats.personDirect(carla, as(ben))).chat.id, "and the blocked person writes to everyone else");

  assert.deepEqual(await chats.unblock(ben, as(anna)), { blocked: [] });
  assert.equal((await say(pair.id, ben, "Sorry.")).body.text, "Sorry.", "unblocking undoes it");
});

test("someone blocked mentioning the one who blocked them leaves no \"@\" and no notification for them, but does for others", async (context) => {
  const { knex, chats, homeId, anna, ben, carla, as, say, place, queuedFor } = await setup(context);
  const kitchen = (await seedChat(knex, { homeId, kind: "public", title: "Kitchen", people: [anna, ben, carla] })).id;
  await chats.block(ben, as(anna));

  const said = await say(kitchen, ben, `<@person:${anna}> <@person:${carla}> oak or walnut?`);
  assert.deepEqual(said.body.mentionedPeople.map((person) => person.id), [anna, carla], "the message still names them as written");
  assert.deepEqual([(await place(kitchen, anna)).mentioned, (await place(kitchen, carla)).mentioned], [false, true]);
  assert.deepEqual(await queuedFor(kitchen), [carla], "only Carla is notified");

  // Both stay in the room they share, and Anna's own messages reach Ben as before.
  await say(kitchen, anna, `<@person:${ben}> walnut.`);
  assert.equal((await place(kitchen, ben)).mentioned, true);
});

test("a person's blocks are theirs and their home's: not themselves, not a stranger, and none another person can read", async (context) => {
  const { chats, anna, ben, carla, as, homeId, knex, cleanup } = await setup(context);
  await assert.rejects(chats.block(anna, as(anna)), { statusCode: 400, code: "bots_block_self" });
  const { people: [stranger] } = await homeOfPeople({ knex, cleanup }, ["Zed"]);
  await assert.rejects(chats.block(stranger, as(anna)), { statusCode: 404, code: "bots_person_not_found" });
  await assert.rejects(chats.block("not-an-id", as(anna)), { statusCode: 404, code: "bots_person_not_found" });

  await chats.block(ben, as(anna));
  await chats.block(ben, as(anna));
  assert.deepEqual(await chats.blocked(as(anna)), [ben], "blocking twice keeps one");
  assert.deepEqual(await chats.blocked(as(carla)), [], "Carla's list is her own");
  assert.deepEqual(await chats.blockedPeople(as(anna)), { blocked: [ben], people: [{ id: ben, name: "Ben" }] }, "Settings names them");
  assert.equal(Number((await knex("person_blocks").where({ workspace_id: homeId }).count("id as n").first()).n), 1);
});

test("a message's notifications read who blocked its author once, however many people it reaches", async (context) => {
  const { knex, chats, homeId, anna, ben, carla, as, say } = await setup(context);
  const small = (await seedChat(knex, { homeId, kind: "public", title: "Small", people: [anna, ben] })).id;
  const big = (await seedChat(knex, { homeId, kind: "public", title: "Big", people: [anna, ben, carla] })).id;
  await chats.block(ben, as(anna));
  await chats.block(ben, as(carla));
  const one = await queriesDuring(knex, () => say(small, ben, `<@person:${anna}> one`));
  const two = await queriesDuring(knex, () => say(big, ben, `<@person:${anna}> <@person:${carla}> two`));
  assert.equal(two, one, "mentioning two people who blocked the author costs what one does");
});
