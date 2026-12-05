import assert from "node:assert/strict";
import test from "node:test";
import { seedChat, seedMessages } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { statementsDuring } from "../support/queryCount.mjs";

// What one bot's reply costs the database as its home and chat grow (the data pass, 2026-12-06): its state note, tools
// and history read the chat's people, its bots, the home's bots and chats, and the chat's earlier messages, each in a
// fixed number of statements, so a reply in a busy room costs what one in a quiet room does. The model is the turns'
// reply stand-in, so the statements are the turn's own.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** The statements `work` sends, by the table each reads or writes first, and in all. */
async function byTable(knex, work) {
  const counts = { all: 0 };
  for (const { sql } of await statementsDuring(knex, work, /./u)) {
    const table = /(?:from|into|update)\s+"([a-z_]+)"/iu.exec(sql)?.[1] || "other";
    counts[table] = (counts[table] || 0) + 1;
    counts.all += 1;
  }
  return counts;
}

test("a bot's reply takes the same statements in a room of 2 people and 2 bots as in one of 12 people and 8 bots, with 300 earlier messages and 40 other rooms", async (context) => {
  const kit = await startChatTurns(context, { reply: async (bot) => ({ transcript: [], text: `${bot.name} here.` }) });
  /** A home of `people` and `bots` with a room of them all, `earlier` messages in it and `rooms` other rooms of its first person. */
  const room = async ({ people, bots, earlier, rooms }) => {
    const names = Array.from({ length: people }, (_, at) => `Person${at}`);
    const { homeId, people: ids } = await homeOfPeople(kit, names);
    const botIds = await botsOf(kit, homeId, ids[0], ["Ada", ...Array.from({ length: bots - 1 }, (_, at) => `Helper${at}`)]);
    const chat = (await seedChat(kit.knex, { homeId, title: "Plans", people: ids, bots: botIds })).id;
    await seedMessages(kit.knex, {
      homeId,
      chatId: chat,
      rows: Array.from({ length: earlier }, (_, at) => ({ userId: ids[at % ids.length], body: { text: `Line ${at} of the room` } }))
    });
    for (let at = 0; at < rooms; at += 1) await seedChat(kit.knex, { homeId, title: `Room ${at}`, people: [ids[0]], bots: [botIds[at % botIds.length]] });
    return { chat, options: kit.as(ids[0], homeId) };
  };
  /** Ada's second reply in the room: the first makes its rooms memory row, which any later reply finds. */
  const counted = async ({ chat, options }) => {
    const replyTo = async (text) => {
      const sent = await kit.turns.chat.sendMessage(chat, { text, clientId: text }, options);
      await kit.drain();
      let answer;
      const counts = await byTable(kit.knex, async () => {
        answer = await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, options);
        await kit.drain();
      });
      return { said: answer.messages.map((message) => message.body.text), counts };
    };
    await replyTo("Ada, hello");
    return replyTo("Ada, hello again");
  };
  const quiet = await counted(await room({ people: 2, bots: 2, earlier: 3, rooms: 0 }));
  const busy = await counted(await room({ people: 12, bots: 8, earlier: 300, rooms: 40 }));
  assert.deepEqual(quiet.said, ["Ada here."]);
  assert.deepEqual(busy.said, ["Ada here."]);
  assert.deepEqual(busy.counts, quiet.counts);
});
