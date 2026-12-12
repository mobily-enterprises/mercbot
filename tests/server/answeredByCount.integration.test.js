import assert from "node:assert/strict";
import test from "node:test";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { seedChat, seedMessage, seedMessages } from "../support/chatFixtures.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";

// A page that asks again for the bots' replies to a message every bot already answered (botReplies.js replyIn, D-19):
// nobody is asked twice, and what was said since is the answer. Which bots answered is one read however many bots the
// chat has (answeredBy), so asking costs the same statements with 2 bots as with 12, and it reads the replies of the
// bots asked about alone. Against the disposable test database; the bots' replies are written straight to it, and a
// stand-in for the model fails if anyone is asked.

test("asking again for replies every bot already gave reads which answered once, the same statements for 2 bots as for 12", async (context) => {
  const kit = await startChatTurns(context, {
    reply: async (bot) => assert.fail(`${bot.name} was asked to reply again.`)
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  /** Pat's chat with `count` bots, Pat's message and each bot's reply to it; the statements of asking again, and its answer. */
  const askedAgain = async (count) => {
    const bots = await botsOf(kit, homeId, pat, Array.from({ length: count }, (_, at) => `Bot ${count}-${at + 1}`));
    const { id: chat } = await seedChat(kit.knex, { homeId, kind: "private", people: [pat], bots });
    const asked = await seedMessage(kit.knex, { homeId, chatId: chat, userId: pat, body: { text: "Ideas for Saturday?", authorName: "Pat" } });
    await seedMessages(kit.knex, { homeId, chatId: chat, rows: bots.map((botId, at) => ({ botId, body: { text: `Idea ${at + 1}.`, answers: Number(asked) } })) });
    const { answer, queries } = await queriesAndAnswer(kit.knex, () => kit.turns.chat.reply(chat, { afterMessageId: asked }, undefined, kit.as(pat, homeId)));
    return { queries, said: answer.messages.map((message) => [message.authorBotId, message.body.text]), bots };
  };
  const few = await askedAgain(2);
  const many = await askedAgain(12);
  assert.deepEqual(few.said, few.bots.map((botId, at) => [botId, `Idea ${at + 1}.`]), "what each of the 2 said is the answer");
  assert.deepEqual(many.said, many.bots.map((botId, at) => [botId, `Idea ${at + 1}.`]), "what each of the 12 said is the answer");
  assert.equal(many.queries, few.queries, "the same statements for 12 bots as for 2");
});

test("asking again for the reply of the one bot a message called reads that bot's replies alone, not the other bots'", async (context) => {
  const kit = await startChatTurns(context, {
    reply: async (bot) => assert.fail(`${bot.name} was asked to reply again.`)
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const bots = await botsOf(kit, homeId, pat, Array.from({ length: 12 }, (_, at) => `Caller ${at + 1}`));
  const { id: chat } = await seedChat(kit.knex, { homeId, kind: "private", people: [pat], bots });
  // Pat calls the first bot; it answered, and the eleven others spoke after it, each reply having seen Pat's message.
  const asked = await seedMessage(kit.knex, { homeId, chatId: chat, userId: pat, body: { text: `<@bot:${bots[0]}> ideas for Saturday?`, authorName: "Pat" } });
  await seedMessages(kit.knex, { homeId, chatId: chat, rows: bots.map((botId, at) => ({ botId, body: { text: `Idea ${at + 1}.`, answers: Number(asked) } })) });
  // The rows the read of which bots answered (body.answers) sends back.
  let replyRows = 0;
  const counted = (response, query) => {
    if (/->> 'answers'/u.test(String(query?.sql || ""))) replyRows += Array.isArray(response) ? response.length : response?.rows?.length ?? 0;
  };
  kit.knex.on("query-response", counted);
  context.after(() => kit.knex.removeListener("query-response", counted));
  const answer = await kit.turns.chat.reply(chat, { afterMessageId: asked }, undefined, kit.as(pat, homeId));
  assert.deepEqual(answer.messages.map((message) => message.body.text), bots.map((_, at) => `Idea ${at + 1}.`), "what was said since is the answer");
  assert.equal(replyRows, 1, "the called bot's reply, and none of the eleven others'");
});
