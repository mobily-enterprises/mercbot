import assert from "node:assert/strict";
import test from "node:test";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { seedChat } from "../support/chatFixtures.mjs";

// Who may use a chat's smaller ways in (D-112): a voice call's record is written only by one of the chat's people, for
// a bot of that chat, its length capped at a day; the "/" picker names its chat in the query, not the address, so the
// chat routes' guard never sees it and the picker refuses a chat the person can't open itself; and a bot's rooms
// memory card (D-113) is read by everyone in its home and by no one in another. Against the disposable test database.

/** Anna, Ben and Carla's home: Chef in a public Kitchen of Anna and Ben's, and their private Plans; Other in neither. */
async function home(context) {
  const kit = await startChatTurns(context);
  const { knex } = kit;
  const { homeId, people: [anna, ben, carla] } = await homeOfPeople(kit, ["Anna", "Ben", "Carla"]);
  const [chef, other] = await botsOf(kit, homeId, anna, ["Chef", "Other"]);
  const kitchen = (await seedChat(knex, { homeId, kind: "public", title: "Kitchen", people: [anna, ben], bots: [chef] })).id;
  const plans = (await seedChat(knex, { homeId, kind: "private", title: "Plans", people: [anna, ben], bots: [chef] })).id;
  return { kit, knex, homeId, anna, ben, carla, chef, other, kitchen, plans, as: (person) => kit.as(person, homeId) };
}

test("a voice call is recorded only by one of the chat's people, for a bot in it, and lasts at most a day", async (context) => {
  const { kit, knex, carla, anna, chef, other, kitchen, as } = await home(context);
  const voice = (person, botId, seconds) => kit.turns.chat.recordVoiceCall(kitchen, botId, seconds, as(person));
  const lines = () => knex("messages").where({ conversation_id: kitchen, kind: "event" }).count({ n: "*" }).first();
  const before = Number((await lines()).n);

  await assert.rejects(voice(carla, chef, 60), { statusCode: 403, code: "bots_chat_join_first" }, "Carla reads the public room but isn't in it");
  await assert.rejects(voice(anna, other, 60), { statusCode: 404, code: "bots_bot_not_in_chat" }, "a bot of the home that isn't in the chat");
  assert.equal(Number((await lines()).n), before, "a refusal writes nothing");

  const { messages: [ordinary] } = await voice(anna, chef, 75);
  assert.deepEqual(ordinary.body, {
    text: "Voice conversation",
    icon: "voice",
    name: "1:15",
    detail: "A voice conversation of 1:15 just ended; what was said is in the messages above."
  });
  const { messages: [line] } = await voice(anna, chef, 10 ** 9);
  assert.equal(line.body.name, "1440:00", "a day at most, however long the page says");
});

test("the \"/\" picker refuses a chat the person can't open, which comes in its query where the routes' guard doesn't look", async (context) => {
  const { kit, carla, anna, plans, as } = await home(context);
  const elsewhere = await homeOfPeople(kit, ["Dora"]);
  const [dorasBot] = await botsOf(kit, elsewhere.homeId, elsewhere.people[0], ["Dora's bot"]);
  const dorasChat = (await seedChat(kit.knex, { homeId: elsewhere.homeId, kind: "private", title: "Dora's", people: elsewhere.people, bots: [dorasBot] })).id;

  await assert.rejects(kit.turns.skillsFor(plans, {}, as(carla)), { statusCode: 404, code: "bots_chat_not_found" }, "a private chat Carla isn't in");
  await assert.rejects(kit.turns.skillsFor(dorasChat, {}, as(anna)), { statusCode: 404, code: "bots_chat_not_found" }, "another home's chat");
  // Plans has two people, so none of Anna's own skills: the first five of Mercbot's, as the picker lists them.
  assert.deepEqual((await kit.turns.skillsFor(plans, {}, as(anna))).skills.map((skill) => skill.name), [
    "Coding and code hosting", "Working on the command line", "Your computer and browser", "Connecting apps", "Documents, spreadsheets and PDFs"
  ], "Anna, who is in it, is offered Mercbot's skills");
});

test("a bot's rooms memory card is read by everyone in its home, and another home's bot is not found", async (context) => {
  const { kit, knex, homeId, carla, anna, chef, as } = await home(context);
  await knex("rooms_memories").insert({ workspace_id: homeId, bot_id: chef, text: "## Kitchen\nOak was chosen.", tokens: 7, version: 1 });
  const elsewhere = await homeOfPeople(kit, ["Dora"]);
  const [dorasBot] = await botsOf(kit, elsewhere.homeId, elsewhere.people[0], ["Dora's bot"]);
  await knex("rooms_memories").insert({ workspace_id: elsewhere.homeId, bot_id: dorasBot, text: "## Dora's room\nCANARY-elsewhere", tokens: 9, version: 1 });

  const card = await kit.roomsMemory.roomsMemoryOf(chef, as(carla));
  assert.deepEqual([card.roomsMemory.text, card.roomsMemory.tokens], ["## Kitchen\nOak was chosen.", 7], "Carla, in no chat of Chef's, reads it");
  await assert.rejects(kit.roomsMemory.roomsMemoryOf(dorasBot, as(anna)), { statusCode: 404, code: "bots_bot_not_found" }, "another home's bot");
  await assert.rejects(kit.roomsMemory.roomsMemoryOf("1; drop", as(anna)), { statusCode: 404, code: "bots_bot_not_found" });
});
