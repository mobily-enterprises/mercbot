import assert from "node:assert/strict";
import test from "node:test";
import { claimedWork } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// A task Apps queued for a bot (backgroundRuns.js runAppTask, D-35) whose bot or seat is gone by the time it runs is
// refused, saying so, and no turn starts: its runner ends it, and nothing is posted. Against the disposable test
// database, with a scripted reply that notes each turn.

const GONE = { statusCode: 404, code: "bots_task_target_gone", message: "The bot or chat for this task no longer exists." };

/** Pat's bot in Pat's chat, and its tasks as the Apps job runner claims them. */
async function setup(context) {
  const turned = [];
  const kit = await startChatTurns(context, { reply: async () => (turned.push("reply"), { text: "Done.", transcript: [] }) });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [bot] = await botsOf(kit, homeId, pat, ["Watcher"]);
  const { id: chat, chatBotIds } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: bot } });
  const job = (kind, chatBotId) => claimedWork({
    workspace_id: homeId, kind, bot_id: bot, chat_bot_id: chatBotId, user_id: pat, watch_id: "1", title: "Task from Deals", prompt: "Look for new deals", attempts: 1
  });
  const messagesIn = async () => Number((await kit.knex("messages").where({ conversation_id: chat }).count("* as n").first()).n);
  return { ...kit, bot, seat: chatBotIds.get(bot), job, messagesIn, turned };
}

test("a watch's task whose bot's seat in its chat is gone is refused as having no bot or chat, and runs nothing", async (context) => {
  const { knex, turns, seat, job, messagesIn, turned } = await setup(context);
  await knex("chat_bots").where({ id: seat }).del();
  await assert.rejects(turns.runAppTask(job("watch", seat)), GONE);
  assert.deepEqual([turned, await messagesIn()], [[], 0]);
});

test("a button's task whose bot is gone is refused as having no bot or chat, and runs nothing", async (context) => {
  const { knex, turns, bot, job, messagesIn, turned } = await setup(context);
  await knex("chat_bots").where({ bot_id: bot }).del();
  await knex("bots").where({ id: bot }).del();
  await assert.rejects(turns.runAppTask(job("task", null)), GONE);
  assert.deepEqual([turned, await messagesIn()], [[], 0]);
});
