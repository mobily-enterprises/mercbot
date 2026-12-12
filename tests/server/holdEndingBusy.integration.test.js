import assert from "node:assert/strict";
import test from "node:test";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// D-153: a held computer's warning turn (holdWarning.js) runs on the bot's one reply at a time in its chat. While the
// bot is still replying there, the warning waits: holdEnding answers false, so the computer asks again, and no turn
// runs meanwhile. Against the disposable test database, with a scripted reply.

const TASK = "Check and send the 7 post drafts";

test("a held computer's warning waits while its bot is still replying in the chat, so the computer asks again", async (context) => {
  const passes = [];
  const kit = await startChatTurns(context, {
    reply: async (_bot, _history, _tools, _state, prompt) => {
      passes.push(prompt);
      return { text: "Kept.", transcript: [] };
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [bot] = await botsOf(kit, homeId, pat, ["Poster"]);
  const { id: chat, chatBotIds } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: bot } });
  const seat = chatBotIds.get(bot);
  await seedMessage(kit.knex, { homeId, chatId: chat, botId: bot, kind: "handover", body: { task: TASK, status: "pending", for: { id: pat, name: "Pat" } } });
  await kit.knex("chat_bots").where({ id: seat }).update({ waiting_task: TASK });
  // The bot's reply in the chat, running now: its run claimed, its heartbeat fresh.
  await kit.knex("agent_runs").insert({ conversation_id: seat, bot_id: bot, user_id: pat });
  const place = { chatBotId: seat, chatId: chat, botId: bot, botName: "Poster", chatKind: "private", workspaceId: homeId };

  assert.equal(await kit.turns.holdEnding({ computerId: chat, place }), false);
  await kit.drain();
  assert.deepEqual(passes, [], "no warning turn ran");
  assert.deepEqual(await kit.knex("messages").where({ conversation_id: chat, role: "bot", kind: "text" }).select("id"), []);
  const run = await kit.knex("agent_runs").where({ conversation_id: seat }).first("bot_id", "user_id");
  assert.deepEqual([String(run.bot_id), String(run.user_id)], [bot, pat], "the reply's run is still the reply's");
});
