import assert from "node:assert/strict";
import test from "node:test";
import { askingChat } from "../support/botRequestChats.mjs";

// Asking another bot of the home (botRequests.js ask, D-46, D-108), refused before any request is made: one the home
// has no bot of that name for, and an archived one. Against the disposable test database, with a scripted reply in
// place of the model that asks once and keeps what its tool answered.

/** Pat's chat with Asker, whose turn asks the bot `name(f)` once; what its ask_bot answered, and the chat's requests. */
async function asking(context, name, before = async () => {}) {
  const answers = [];
  const f = await askingChat(context, ["Asker", "Ledger"], {
    reply: async (_current, _history, tools) => {
      answers.push(await tools.askBot.execute({ bot: name(f), brief: "Work out the March totals." }));
      return { text: "Tried.", transcript: [] };
    }
  });
  await before(f);
  await f.ask("Get Ledger to work out the March totals");
  await f.drain();
  const requests = await f.knex("bot_requests").where({ conversation_id: f.chat });
  const cards = await f.knex("messages").where({ conversation_id: f.chat, kind: "bot_request" });
  return { f, answers, requests, cards };
}

test("asking a bot the home has no bot of that name for is refused, and no request is made", async (context) => {
  const { answers, requests, cards } = await asking(context, () => "Nobody");
  assert.deepEqual(answers, [{ error: "There's no other bot called \"Nobody\" in this home." }]);
  assert.deepEqual([requests.length, cards.length], [0, 0]);
});

test("asking an archived bot is refused, saying who can resume it, and no request is made", async (context) => {
  const { f, answers, requests, cards } = await asking(context, (kit) => kit.name("Ledger"), (kit) =>
    kit.knex("bots").where({ id: kit.bots.Ledger.id }).update({ archived_at: kit.knex.fn.now() }));
  assert.deepEqual(answers, [{
    error: `${f.name("Ledger")} is archived, so it can't be asked. Whoever made it, or an owner or admin, can resume it under Archived bots in Bots.`
  }]);
  assert.deepEqual([requests.length, cards.length], [0, 0]);
});
