import assert from "node:assert/strict";
import test from "node:test";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// A hand-over the person skips (botCards.js settleHandover, D-14): its card says so, its bot answers in fixed words that
// the page is still open, its seat no longer waits on it, and the chat's computer may sleep again when idle (D-197).
// Against the disposable test database, in Pat's own chat with Pat's bot.

const TASK = "Sign in to the bank";

/** Pat's bot in Pat's chat, its hand-over waiting on Pat (its card and its seat's waiting task), skipped by Pat. */
async function skipped(context) {
  const holds = [];
  const kit = await startChatTurns(context, { computer: { hold: async (computerId, held) => holds.push([computerId, held]) } });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [bot] = await botsOf(kit, homeId, pat, ["Banker"]);
  const { id: chat, chatBotIds } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: bot } });
  const seat = chatBotIds.get(bot);
  const card = await seedMessage(kit.knex, { homeId, chatId: chat, botId: bot, kind: "handover", body: { task: TASK, status: "pending", for: { id: pat, name: "Pat" } } });
  await kit.knex("chat_bots").where({ id: seat }).update({ waiting_task: TASK });
  const answer = await kit.turns.chat.settleHandover(chat, card, "skipped", kit.as(pat, homeId));
  return { ...kit, bot, chat, seat, card, holds, answer };
}

test("a skipped hand-over is marked skipped, and its bot says in fixed words that it's left and the page still open", async (context) => {
  const { knex, bot, chat, card, answer } = await skipped(context);
  const said = "No problem, I've left that: \"Sign in to the bank\" isn't done. The page is still open on my computer, so just ask " +
    "whenever you want to pick it up again.";
  assert.deepEqual(answer.messages.map((message) => [message.id, message.kind, message.role, message.authorBotId, message.body.status ?? message.body.text]), [
    [card, "handover", "bot", bot, "skipped"],
    [answer.messages[1].id, "text", "bot", bot, said]
  ]);
  const rows = await knex("messages").where({ conversation_id: chat }).orderBy("id").select("body");
  assert.deepEqual(rows.map((row) => row.body.status ?? row.body.text), ["skipped", said]);
});

test("a skipped hand-over no longer waits on its bot's seat", async (context) => {
  const { knex, seat } = await skipped(context);
  assert.equal((await knex("chat_bots").where({ id: seat }).first()).waiting_task, null);
});

test("a skipped hand-over lets the chat's computer sleep again when idle", async (context) => {
  const { chat, holds } = await skipped(context);
  assert.deepEqual(holds, [[chat, false]]);
});

test("a reply that hands its screen over holds the chat's computer awake, the computer being the chat's (D-197)", async (context) => {
  const holds = [];
  const kit = await startChatTurns(context, {
    computer: { status: async () => ({ state: "awake" }), screenshot: async () => null, hold: async (computerId, held) => holds.push([computerId, held]) },
    reply: async (_bot, _history, tools) => {
      await tools.askForHelp.execute({ task: TASK });
      return { text: "Over to you: sign in, then tell me.", transcript: [] };
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [bot, other] = await botsOf(kit, homeId, pat, ["Banker", "Other"]);
  // A room with two bots first, so the chat's id and its bot's seat's differ.
  await seedChat(kit.knex, { homeId, kind: "private", people: [pat], bots: [bot, other], madeBy: pat });
  const { id: chat, chatBotIds } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: bot } });
  assert.notEqual(String(chatBotIds.get(bot)), String(chat));
  const sent = await kit.turns.chat.sendMessage(chat, { text: "Open my bank" }, kit.as(pat, homeId));
  await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, kit.as(pat, homeId));
  await kit.drain();
  assert.deepEqual(holds, [[String(chat), true]]);
});
