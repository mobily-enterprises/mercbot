import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { seedChat, seedChats, seedMessage, seedMessages } from "../support/chatFixtures.mjs";
import { createBotHistory } from "../../packages/bots/src/server/botHistory.js";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A bot's new note keeps the other chats its facts came from (D-305, amended 2026-12-18): every chat the turn that
// noted it was shown, through "since then", recall, read_chat and the notes it read (and those notes' own sources),
// never the turn's own chat, and every chat its earlier replies in the chat were shown, which it still reads (replayed,
// or folded into the chat's summary). Against the disposable test database, with a scripted reply in place of the model.

/**
 * Ana and Ben's home, with Chef in their private Kitchen. Each of Chef's turns there does what it is given to do
 * with its tools: noteSources' turn then notes "The party is on Saturday".
 */
async function kitchenOf(context) {
  let doing = async () => {};
  const kit = await startChatTurns(context, {
    checkClaims: null,
    writeMemory: async () => "",
    reply: async (_bot, _history, tools) => {
      await doing(tools);
      return { text: "Noted.", transcript: [] };
    }
  });
  const { homeId, people: [ana, ben] } = await homeOfPeople(kit, ["Ana", "Ben"]);
  const [chef] = await botsOf(kit, homeId, ana, ["Chef"]);
  const kitchen = await seedChat(kit.knex, { homeId, kind: "private", title: "Kitchen", people: [ana, ben], bots: [chef] });
  const as = kit.as(ana, homeId);

  /** Ana asks Chef in Kitchen, whose turn does `act`, and nothing more. */
  async function turn(act = async () => {}) {
    doing = act;
    const sent = await kit.turns.chat.sendMessage(kitchen.id, { text: "Chef, when is the party?", clientId: `s-${randomUUID()}` }, as);
    await kit.turns.chat.reply(kitchen.id, { afterMessageId: sent.messages.at(-1).id }, undefined, as);
    await kit.drain();
  }

  /** Ana asks Chef in Kitchen, whose turn does `act` and then notes the party: the sources of that note, as stored. */
  async function noteSources(act = async () => {}) {
    await turn(async (tools) => {
      await act(tools);
      await tools.remember.execute({ text: "The party is on Saturday" });
    });
    const [note] = await kit.knex("bot_notes").where({ bot_id: chef, text: "The party is on Saturday" }).select("source_chat_ids");
    return note.source_chat_ids.map(String);
  }
  return { kit, homeId, ana, ben, chef, kitchen, as, turn, noteSources };
}

/** A public room Chef isn't in, which only recall everywhere reaches, with one line about the party. */
async function gardenOf({ kit, homeId, ben }) {
  const garden = await seedChat(kit.knex, { homeId, title: "Garden", people: [ben] });
  await seedMessage(kit.knex, { homeId, chatId: garden.id, userId: ben, body: { text: "Saturday's party has a cake", authorName: "Ben" } });
  return garden;
}

const recallCake = (tools) => tools.recall.execute({ words: "party cake", everywhere: true });

test("a note made after \"since then\" showed another chat's lines keeps that chat, and not its own", async (context) => {
  const { kit, homeId, ana, ben, chef, noteSources } = await kitchenOf(context);
  const plans = await seedChat(kit.knex, { homeId, kind: "private", title: "Weekend plans", people: [ana, ben], bots: [chef] });
  await seedMessage(kit.knex, { homeId, chatId: plans.id, userId: ben, body: { text: "The party is on Saturday at six", authorName: "Ben" } });
  assert.deepEqual(await noteSources(), [plans.id]);
});

test("a note made after recall answered another chat's line keeps that chat", async (context) => {
  const kitchen = await kitchenOf(context);
  const garden = await gardenOf(kitchen);
  assert.deepEqual(await kitchen.noteSources(recallCake), [garden.id]);
});

test("a note made in a turn that read another note keeps that note's sources", async (context) => {
  const { kit, homeId, ana, ben, chef, kitchen, noteSources } = await kitchenOf(context);
  // A private chat of Ana and Ben with nothing said in it since: only the older note brings it.
  const quiet = await seedChat(kit.knex, { homeId, kind: "private", title: "Quiet", people: [ana, ben] });
  await kit.knex("bot_notes").insert({ workspace_id: homeId, bot_id: chef, conversation_id: kitchen.id, text: "Ben bakes", source_chat_ids: [quiet.id] });
  assert.deepEqual(await noteSources(), [quiet.id]);
});

test("a note made in a turn that was shown no other chat keeps none", async (context) => {
  const { noteSources } = await kitchenOf(context);
  assert.deepEqual(await noteSources(), []);
});

test("a note made the turn after a recall in the same chat keeps the recalled chat", async (context) => {
  const kitchen = await kitchenOf(context);
  const garden = await gardenOf(kitchen);
  await kitchen.turn(recallCake);
  assert.deepEqual(await kitchen.noteSources(), [garden.id]);
});

test("a note made after the reply that recalled was folded into the chat's summary still keeps the recalled chat", async (context) => {
  const kitchen = await kitchenOf(context);
  const garden = await gardenOf(kitchen);
  await kitchen.turn(recallCake);
  const [{ newest }] = await kitchen.kit.knex("messages").where({ conversation_id: kitchen.kitchen.id }).max({ newest: "id" });
  await kitchen.kit.knex("agent_summaries").insert({ conversation_id: kitchen.kitchen.id, covers_up_to: newest, summary: "Chef found the cake.", messages: 2 });
  assert.deepEqual(await kitchen.noteSources(), [garden.id]);
});

test("a chat keeps every other chat its replies were shown, each reply adding its own to the earlier ones", async (context) => {
  const { kit, homeId, chef, kitchen, as, noteSources } = await kitchenOf(context);
  const [garden, porch] = await seedChats(kit.knex, homeId, [{ title: "Garden" }, { title: "Porch" }]);
  // Two replies, each shown one chat, written one after the other: the second adds Porch to the chat's Garden.
  for (const shown of [garden, porch]) {
    await kit.records.messages.append(kitchen.id, [{ role: "bot", kind: "text", authorBotId: chef, body: { text: "Noted.", shownChats: [shown] } }], as);
  }
  const [{ newest }] = await kit.knex("messages").where({ conversation_id: kitchen.id }).max({ newest: "id" });
  await kit.knex("agent_summaries").insert({ conversation_id: kitchen.id, covers_up_to: newest, summary: "Chef noted two things.", messages: 2 });
  assert.deepEqual((await noteSources()).sort(), [garden, porch].sort());
});

test("a finished command's follow-up, which reads the chat's latest words only, keeps the chats those replies were shown", async () => {
  const rows = [
    { id: "8", kind: "text", role: "bot", author_bot_id: "3", created_at: "2026-12-18T10:01:00Z", body: { text: "The cake is in the garden.", transcript: [], shownChats: ["21"] } },
    { id: "7", kind: "text", role: "user", author_user_id: "5", created_at: "2026-12-18T10:00:00Z", body: { text: "Where is the cake?" } }
  ];
  const records = {
    messages: { recentText: async () => rows },
    chats: { names: async () => new Map([["5", "Ana"]]) },
    directory: { botNames: async () => new Map([["3", "Chef"]]) },
    agent: { createRuns: () => ({}), createSummaries: () => ({}) }
  };
  const history = createBotHistory({ records, systemContext: () => ({}), model: null, meter: null, notices: null, background: () => {} });
  const { history: read } = await history.recentHistory({ chat_id: "1" }, {});
  assert.deepEqual(read.map((message) => message.body), [{ text: "Where is the cake?" }, { text: "The cake is in the garden.", shownChats: ["21"] }]);
});

test("a bot's reply keeps the chats it was shown, and the reply as people read it doesn't carry them", async (context) => {
  const kitchen = await kitchenOf(context);
  const garden = await gardenOf(kitchen);
  await kitchen.turn(recallCake);
  const [stored] = await kitchen.kit.knex("messages").where({ conversation_id: kitchen.kitchen.id, role: "bot" }).select("body");
  const { messages } = await kitchen.kit.turns.chat.messages(kitchen.kitchen.id, {}, kitchen.as);
  assert.deepEqual(
    { stored: stored.body.shownChats, read: messages.filter((message) => message.role === "bot").map((message) => Object.hasOwn(message.body, "shownChats")) },
    { stored: [garden.id], read: [false] }
  );
});

test("a turn takes the same statements after 5 earlier replies, each shown another chat, as after 200", async (context) => {
  /** The statements of one turn in a Kitchen where Chef said `replies` things before, each shown a chat of its own. */
  async function statementsAfter(replies) {
    const { kit, homeId, chef, kitchen, turn } = await kitchenOf(context);
    const shown = await seedChats(kit.knex, homeId, Array.from({ length: replies }, (_, at) => ({ title: `Room ${at}` })));
    await seedMessages(kit.knex, { homeId, chatId: kitchen.id, rows: shown.map((chatId) => ({ botId: chef, body: { text: "Noted.", authorName: "Chef", shownChats: [chatId] } })) });
    return queriesDuring(kit.knex, () => turn(async (tools) => tools.remember.execute({ text: "The party is on Saturday" })));
  }
  assert.equal(await statementsAfter(200), await statementsAfter(5));
});
