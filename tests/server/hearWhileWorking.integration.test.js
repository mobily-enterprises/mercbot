import assert from "node:assert/strict";
import test from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { startChatTurns } from "../support/botDoubles.mjs";
import { testBot } from "../support/homes.mjs";
import { memberOptions } from "../support/botRecords.mjs";

// What the person writes while a reply works reaches the bot with its next tool result (D-48, as
// Claude Code takes messages mid-task), and isn't answered a second time afterwards. Against the
// disposable test database, with a scripted reply standing in for the model.

test("a message sent mid-reply reaches the bot at its next step", async (context) => {
  const knex = await connectTestDatabase();
  const userId = (await knex("users").orderBy("id").first())?.id;
  const bot = await testBot(knex, userId, { name: `Hear ${Date.now().toString(36)}` });
  context.after(async () => {
    await knex("bots").where({ id: bot.id }).del();
    await knex.destroy();
  });
  const results = [];
  let passes = 0;
  let service = null;
  const as = (person) => memberOptions({ userId: person, homeId: bot.workspace_id });
  const kit = await startChatTurns(context, {
    reply: async (_bot, _history, tools) => {
      passes += 1;
      results.push(await tools.getGoal.execute({}));
      await service.chat.sendMessage(bot.conversation_id, { text: "Actually make it blue, not red", clientId: `m-${Date.now()}` }, as(userId));
      results.push(await tools.getGoal.execute({}));
      results.push(await tools.getGoal.execute({}));
      return { text: "Done, in blue.", transcript: [] };
    }
  });
  service = kit.turns;
  const sent = await service.chat.sendMessage(bot.conversation_id, { text: "Make the banner red", clientId: `s-${Date.now()}` }, as(userId));
  await service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
  // The drain also waits for what the reply starts as it ends, so a second reply would be counted below.
  await kit.drain(10000);

  assert.equal(results[0].personWrote, undefined, "nothing new yet");
  assert.equal(results[1].personWrote, "While you were working, the person wrote: \"Actually make it blue, not red\". Take it into account " +
    "now: if it changes what they want, change course; if it's a new request, deal with it in this reply too.", "the next tool result carries it, whole");
  assert.equal(results[1].goal, null, "the result itself is kept");
  assert.equal(results[2].personWrote, undefined, "said once");
  assert.equal(passes, 1, "and it doesn't get a reply of its own afterwards");
  const mid = await knex("messages").where({ conversation_id: bot.conversation_id, role: "user", kind: "text" }).orderBy("id", "desc").first();
  const reply = await knex("messages").where({ conversation_id: bot.conversation_id, role: "bot", kind: "text" }).orderBy("id", "desc").first();
  assert.equal(reply.body.answers, Number(mid.id));
});
