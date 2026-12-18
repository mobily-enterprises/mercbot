import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// A bot's new note keeps the other chats its facts came from (D-305, amended 2026-12-18): every chat the turn that
// noted it was shown, through "since then", recall, read_chat and the notes it read (and those notes' own sources),
// never the turn's own chat. Against the disposable test database, with a scripted reply in place of the model.

/**
 * Chiara and Julian's home, with Chef in their private Kitchen. Each of Chef's turns there does what `act` does with
 * its tools, then notes "The party is on Saturday".
 */
async function kitchenOf(context) {
  let doing = async () => {};
  const kit = await startChatTurns(context, {
    checkClaims: null,
    writeMemory: async () => "",
    reply: async (_bot, _history, tools) => {
      await doing(tools);
      await tools.remember.execute({ text: "The party is on Saturday" });
      return { text: "Noted.", transcript: [] };
    }
  });
  const { homeId, people: [chiara, julian] } = await homeOfPeople(kit, ["Chiara", "Julian"]);
  const [chef] = await botsOf(kit, homeId, chiara, ["Chef"]);
  const kitchen = await seedChat(kit.knex, { homeId, kind: "private", title: "Kitchen", people: [chiara, julian], bots: [chef] });
  const as = kit.as(chiara, homeId);

  /** Chiara asks Chef in Kitchen, whose turn does `act`: the sources of the note it made, as stored. */
  async function noteSources(act = async () => {}) {
    doing = act;
    const sent = await kit.turns.chat.sendMessage(kitchen.id, { text: "Chef, when is the party?", clientId: `s-${randomUUID()}` }, as);
    await kit.turns.chat.reply(kitchen.id, { afterMessageId: sent.messages.at(-1).id }, undefined, as);
    await kit.drain();
    const [note] = await kit.knex("bot_notes").where({ bot_id: chef, text: "The party is on Saturday" }).select("source_chat_ids");
    return note.source_chat_ids.map(String);
  }
  return { kit, homeId, chiara, julian, chef, kitchen, noteSources };
}

test("a note made after \"since then\" showed another chat's lines keeps that chat, and not its own", async (context) => {
  const { kit, homeId, chiara, julian, chef, noteSources } = await kitchenOf(context);
  const plans = await seedChat(kit.knex, { homeId, kind: "private", title: "Weekend plans", people: [chiara, julian], bots: [chef] });
  await seedMessage(kit.knex, { homeId, chatId: plans.id, userId: julian, body: { text: "The party is on Saturday at six", authorName: "Julian" } });
  assert.deepEqual(await noteSources(), [plans.id]);
});

test("a note made after recall answered another chat's line keeps that chat", async (context) => {
  const { kit, homeId, julian, noteSources } = await kitchenOf(context);
  // A public room Chef isn't in, which only recall everywhere reaches.
  const garden = await seedChat(kit.knex, { homeId, title: "Garden", people: [julian] });
  await seedMessage(kit.knex, { homeId, chatId: garden.id, userId: julian, body: { text: "Saturday's party has a cake", authorName: "Julian" } });
  assert.deepEqual(await noteSources((tools) => tools.recall.execute({ words: "party cake", everywhere: true })), [garden.id]);
});

test("a note made in a turn that read another note keeps that note's sources", async (context) => {
  const { kit, homeId, chiara, julian, chef, kitchen, noteSources } = await kitchenOf(context);
  // A private chat of Chiara and Julian with nothing said in it since: only the older note brings it.
  const quiet = await seedChat(kit.knex, { homeId, kind: "private", title: "Quiet", people: [chiara, julian] });
  await kit.knex("bot_notes").insert({ workspace_id: homeId, bot_id: chef, conversation_id: kitchen.id, text: "Julian bakes", source_chat_ids: [quiet.id] });
  assert.deepEqual(await noteSources(), [quiet.id]);
});

test("a note made in a turn that was shown no other chat keeps none", async (context) => {
  const { noteSources } = await kitchenOf(context);
  assert.deepEqual(await noteSources(), []);
});
