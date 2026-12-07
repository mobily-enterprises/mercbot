import assert from "node:assert/strict";
import test from "node:test";
import { currentWork } from "../../packages/account/src/server/meter.js";
import { createBotsService } from "../../packages/bots/src/server/botsService.js";
import { serviceDoubles } from "../support/botDoubles.mjs";
import { claimedWork, memberOptions, startBotParts } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testBot } from "./testHome.js";

// Each kind of work says what it is, which decides what the model runs on (D-59). Each bot is in its direct chat with
// the person (testBot, D-112). Against the disposable test database, with a scripted reply that notes the work it ran as.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("chats, the Builder and background work each run as their own kind", async (context) => {
  const knex = await connectTestDatabase();
  const userId = (await knex("users").first())?.id;
  const bot = await testBot(knex, userId, { name: `Worker ${Date.now().toString(36)}` });
  const builder = await testBot(knex, userId, { name: `Builder ${Date.now().toString(36)}` });
  const cleanup = cleanupStack(context);
  cleanup.after(async () => {
    await knex("bots").whereIn("id", [bot.id, builder.id]).del();
    await knex.destroy();
  });
  const seen = [];
  // Routines and Apps tasks run in the bots' system context, as a job for the person in the bot's home.
  const parts = await startBotParts(knex, cleanup);
  const as = (person) => memberOptions({ userId: person, homeId: bot.workspace_id });
  const bots = createBotsService(serviceDoubles({
    knex,
    ...parts,
    approvals: { decide: async () => "allow" },
    apps: { apps: { builder: async () => ({ id: String(builder.id) }), queueTask: async () => {} } },
    reply: async () => {
      seen.push(currentWork());
      return { text: "Done.", transcript: [{ role: "assistant", content: "Done." }] };
    }
  }));
  const ranAs = async (run) => {
    seen.length = 0;
    await run();
    await bots.drain(10000);
    return seen[0];
  };
  const chatWith = async (who) => {
    const sent = await bots.chat.sendMessage(who.conversation_id, { text: "Hello", clientId: `w-${Date.now()}-${who.id}` }, as(userId));
    await bots.chat.reply(who.conversation_id, { afterMessageId: sent.messages.at(-1).id }, undefined, as(userId));
  };
  const routineOf = async (who) => claimedWork((await knex("bot_routines").insert({
    workspace_id: who.workspace_id, chat_bot_id: who.chat_bot_id, made_by: userId, name: "Check", schedule: "Every hour", instructions: "Check",
    cron: "0 * * * *", timezone: "UTC", next_run_at: knex.fn.now()
  }).returning("*"))[0]);
  // A queued job as the Apps job runner claims it (apps.jobs), in the bot's home: a watch run's and a finished command's
  // in the bot's chat, a button's hand-off for the presser.
  const job = (kind) => claimedWork({
    workspace_id: bot.workspace_id, kind, bot_id: bot.id, chat_bot_id: kind === "task" ? null : bot.chat_bot_id, user_id: userId, watch_id: "1",
    title: "Task from Test", prompt: "Do it"
  });

  assert.equal(await ranAs(() => chatWith(bot)), "chat");
  assert.equal(await ranAs(() => chatWith(builder)), "build", "people wait for an app anyway");
  assert.equal(await ranAs(async () => bots.runRoutine(await routineOf(bot))), "background");
  assert.equal(await ranAs(async () => bots.runRoutine(await routineOf(builder))), "background", "a routine stays one on the Builder too");
  assert.equal(await ranAs(() => bots.runAppTask(job("watch"))), "background");
  assert.equal(await ranAs(() => bots.runAppTask(job("shell"))), "background");
  assert.equal(await ranAs(() => bots.runAppTask(job("task"))), "chat", "someone just pressed the button");
  assert.equal(currentWork(), "chat", "nothing leaks out");
});

// D-59 (amended 7 Dec 2026): only the Builder's own one-to-one chat, where it makes apps, runs as "build"; its turns in a
// room, in an app's chat inside the app (D-147) and in the welcome chat (its onboarding still under way) are chat work,
// on the chat route every bot's turns take, so they share the start (D-274).
test("the Builder builds only in its own one-to-one chat; in a room, an app's chat and the welcome chat it runs as chat", async (context) => {
  const knex = await connectTestDatabase();
  const userId = (await knex("users").first())?.id;
  const builder = await testBot(knex, userId, { name: `Builder ${Date.now().toString(36)}` });
  const homeId = builder.workspace_id;
  const room = await seedChat(knex, { homeId, kind: "public", title: "Plans", people: [userId], bots: [builder.id] });
  const appChat = await seedChat(knex, { homeId, kind: "private", people: [userId], bots: [builder.id], madeBy: userId });
  await knex("conversations").where({ id: appChat.id }).update({ bot_app_id: "app-42", title: "Deals" });
  const cleanup = cleanupStack(context);
  cleanup.after(async () => {
    await knex("conversations").whereIn("id", [room.id, appChat.id]).del();
    await knex("bots").where({ id: builder.id }).del();
    await knex.destroy();
  });
  const seen = [];
  const parts = await startBotParts(knex, cleanup);
  const as = memberOptions({ userId, homeId });
  const bots = createBotsService(serviceDoubles({
    knex,
    ...parts,
    approvals: { decide: async () => "allow" },
    apps: { apps: { builder: async () => ({ id: String(builder.id) }), queueTask: async () => {} }, appBots: { forTurn: async () => null } },
    reply: async () => {
      seen.push(currentWork());
      return { text: "Done.", transcript: [{ role: "assistant", content: "Done." }] };
    }
  }));
  const ranIn = async (chatId) => {
    seen.length = 0;
    const sent = await bots.chat.sendMessage(chatId, { text: "Hello", clientId: `b-${Date.now()}-${chatId}` }, as);
    await bots.chat.reply(chatId, { afterMessageId: sent.messages.at(-1).id }, undefined, as);
    await bots.drain(10000);
    return seen[0];
  };

  assert.equal(await ranIn(builder.conversation_id), "build", "its own chat, where it makes apps");
  assert.equal(await ranIn(room.id), "chat", "a room");
  assert.equal(await ranIn(appChat.id), "chat", "an app's chat inside the app");
  await knex("conversations").where({ id: builder.conversation_id }).update({ onboarding_step: "about" });
  assert.equal(await ranIn(builder.conversation_id), "chat", "the welcome chat, its onboarding under way");
});
