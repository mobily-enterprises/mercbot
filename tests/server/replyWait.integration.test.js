import assert from "node:assert/strict";
import test from "node:test";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { moduleClock } from "../support/moduleClock.mjs";

// A page waits up to 20 seconds for a bot's reply (botReplies.js REPLY_WAIT_MS, D-15); a reply still going then is
// pending to the page and finishes on its own, posted in the chat, where the page's next ask finds it. The wait runs
// on a clock the test moves (backgroundWork.js settledWithin's), at its real length. Against the disposable test
// database, with a stand-in reply that holds until the test lets it go.

test("a reply still going after 20 seconds is pending to the page, and is posted in the chat once it finishes", async (context) => {
  const clock = moduleClock(context, "packages/bots/src/server/backgroundWork.js");
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let started;
  const replying = new Promise((resolve) => (started = resolve));
  const kit = await startChatTurns(context, {
    reply: async () => {
      started();
      await held;
      return { text: "Here's the plan for Saturday.", transcript: [] };
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [ada] = await botsOf(kit, homeId, pat, ["Ada"]);
  const { id: chat } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: ada } });
  const as = kit.as(pat, homeId);
  const sent = await kit.turns.chat.sendMessage(chat, { text: "Plan Saturday for us." }, as);
  const asked = sent.messages.at(-1).id;

  let answered = null;
  const asking = kit.turns.chat.reply(chat, { afterMessageId: asked }, undefined, as).then((answer) => (answered = answer));
  const turn = async () => new Promise((resolve) => setImmediate(resolve));
  try {
    await replying;
    const waiting = await clock.passTimeout(19999);
    assert.equal(waiting.length, 1, "a millisecond short of 20 seconds, the page still waits");
    await turn();
    assert.equal(answered, null);
    await clock.advance(1);
    await turn();
    assert.deepEqual(answered, { pending: true }, "at 20 seconds the reply is pending");
  } finally {
    // The reply goes on, held or not, so nothing is left waiting on it.
    release();
  }
  await asking;
  await kit.drain();
  const posted = await kit.knex("messages").where({ conversation_id: chat, kind: "text", role: "bot" }).select("author_bot_id", "body");
  assert.deepEqual(posted.map((row) => [String(row.author_bot_id), row.body.text, row.body.answers]), [[ada, "Here's the plan for Saturday.", Number(asked)]]);
  const again = await kit.turns.chat.reply(chat, { afterMessageId: asked }, undefined, as);
  assert.deepEqual(again.messages.map((message) => message.body.text), ["Here's the plan for Saturday."], "the page's next ask finds it");
});
