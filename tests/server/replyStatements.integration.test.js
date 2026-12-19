import assert from "node:assert/strict";
import test from "node:test";
import { seedChat } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { statementsDuring } from "../support/queryCount.mjs";

// What one bot's reply to a person costs the database, on the disposable test database: the rows a turn reads again
// and again (its run, its chat's seats and people, their names and its bots) read once where the turn already has them,
// and passed on, and the home's saved logins and secrets found by their fingerprints in two reads (the fingerprints,
// and the items with none yet), so their values never show in its reply (D-263);
// the home's tone is read once for the turn's state note (D-276), as are the bot's notes (D-305), and its hand-off
// thread from this chat once (O22). Before it posts, the chat is locked and its person's standing read under the lock,
// with its run, so a reply for someone who has left is dropped rather than posted (R4): a fixed few statements a reply.
// The model is the turns' reply stand-in, so the statements are the turn's own.

const TABLES = ["agent_runs", "chat_bots", "users", "chat_people", "bots", "home_tones", "bot_requests", "bot_notes", "vault_fingerprints", "vault_items"];

/** The statements `work` sends, by the table each reads or writes, for TABLES, and in all. */
async function byTable(knex, work) {
  const list = await statementsDuring(knex, work, /./u);
  const counts = Object.fromEntries(TABLES.map((table) => [table, 0]));
  for (const { sql } of list) {
    const table = /(?:from|into|update)\s+"([a-z_]+)"/iu.exec(sql)?.[1];
    if (table in counts) counts[table] += 1;
  }
  return { ...counts, all: list.length };
}

test("a bot's reply to a person in a chat of one person and one bot, and the work it leaves, take 116 statements: 17 on its run, 9 on the chat's seats, 6 on names, 10 on its people, 7 on bots, 1 on the home's tone, 1 on the bot's notes, 3 on hand-offs, one of them its thread from the chat, and 2 on the Vault", async (context) => {
  const kit = await startChatTurns(context, { reply: async (bot) => ({ transcript: [], text: `${bot.name} here.` }) });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  const chat = (await seedChat(kit.knex, { homeId, people: [pat], bots: [ada] })).id;
  const options = kit.as(pat, homeId);
  const replyTo = async (text) => {
    const sent = await kit.turns.chat.sendMessage(chat, { text, clientId: text }, options);
    await kit.drain();
    let answer;
    const counts = await byTable(kit.knex, async () => {
      answer = await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, options);
      await kit.drain();
    });
    return { answer, counts };
  };
  // The first reply makes the bot's rooms memory row; the second is any reply after it.
  await replyTo("Hello");
  const { answer, counts } = await replyTo("Hello again");
  assert.deepEqual(answer.messages.map((message) => message.body.text), ["Ada here."]);
  assert.deepEqual(counts, { agent_runs: 17, chat_bots: 9, users: 6, chat_people: 10, bots: 7, home_tones: 1, bot_requests: 3, bot_notes: 1, vault_fingerprints: 1, vault_items: 1, all: 116 });
});
