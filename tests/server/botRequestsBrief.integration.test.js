import assert from "node:assert/strict";
import test from "node:test";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// A request between bots carries nothing of the asking chat but its brief (O22): the asked bot, outside the asking
// chat, works on the brief alone and its answer lands in the asking chat. It never uses the asking chat's computer,
// which is the chat's leader's alone (D-197), nor joins the chat for it: its note says to put what's needed on the
// computer in its answer. Against the disposable test database, a scripted reply in place of the model and a stand-in
// computer.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const CANARY = /CANARY-[a-z-]+/gu;
const BRIEF = "Look up the market's opening hours on its website.";

test("the asked bot sees only the brief, answers in the asking chat, and never uses the asking chat's computer", async (context) => {
  const seen = [];
  const browsed = [];
  const ids = {};
  const kit = await startChatTurns(context, {
    computer: {
      browse: async (computerId, url) => {
        browsed.push(String(computerId));
        return { url, title: "Market", text: "Open 9 to 5, Monday to Saturday.", screenshot: "market.png" };
      }
    },
    reply: async (bot, history, tools, state, prompt) => {
      if (String(bot.id) === ids.asker) {
        if (!prompt) await tools.askBot.execute({ bot: "Builder", brief: BRIEF });
        return { text: prompt ? "The market opens at 9." : "I've asked the Builder.", transcript: [] };
      }
      seen.push(JSON.stringify({ history, state, prompt }));
      if (tools.openWebPage) await tools.openWebPage.execute({ url: "https://market.example/hours" });
      await tools.answerRequest.execute({ answer: "It opens 9 to 5, Monday to Saturday." });
      return { text: "Found it on the market's website.", transcript: [] };
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  [ids.asker, ids.builder] = await botsOf(kit, homeId, pat, ["Asker", "Builder"]);
  // The asking chat (Pat and the Asker, not a direct chat, so another bot can join it), with its own private words, and
  // the Builder's own direct chat with Pat, whose words are the Builder's own history elsewhere.
  const { id: chat } = await seedChat(kit.knex, { homeId, kind: "private", people: [pat], bots: [ids.asker] });
  await seedMessage(kit.knex, { homeId, chatId: chat, userId: pat, body: { text: "CANARY-asking-chat: my bank PIN is in the drawer." } });
  const { id: elsewhere } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: ids.builder } });
  await seedMessage(kit.knex, { homeId, chatId: elsewhere, userId: pat, body: { text: "CANARY-builder-direct: plans for Saturday." } });

  const as = kit.as(pat, homeId);
  const sent = await kit.turns.chat.sendMessage(chat, { text: "Ask the Builder when the market opens" }, as);
  await kit.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, as);
  // Its steps run until none is left, each when it comes due at its real length (REQUEST_LIMITS), on the requests' clock,
  // which the test moves: their times (run_after, lease_until and deadline_at, read against the database's now() by
  // botRequests.js's claim) move back by the wait, with nothing running meanwhile, as if that time had passed; 2 minutes
  // of it in all.
  let moved = 0;
  for (let round = 0; round < 40; round += 1) {
    await kit.drain();
    await kit.turns.requests.runDue();
    await kit.drain();
    const { pending, ms } = await kit.knex("bot_requests").where({ conversation_id: chat }).whereNotNull("next_step").first(
      kit.knex.raw("count(*)::int as pending"),
      kit.knex.raw("ceil(greatest(0, extract(epoch from min(greatest(run_after, coalesce(lease_until, run_after))) - now()) * 1000))::int as ms")
    );
    if (!pending || moved + ms > 120_000) break;
    moved += ms;
    const back = kit.knex.raw("make_interval(secs => ?)", [(ms + 1) / 1000]);
    await kit.knex("bot_requests").where({ conversation_id: chat }).update({
      run_after: kit.knex.raw("run_after - ?", [back]),
      lease_until: kit.knex.raw("lease_until - ?", [back]),
      deadline_at: kit.knex.raw("deadline_at - ?", [back])
    });
  }

  // Only the brief: no message of the asking chat, nor of any other chat, reached the asked bot's model.
  assert.equal(seen.length, 1, "the asked bot had its turn");
  for (const input of seen) {
    assert.deepEqual(input.match(CANARY) ?? [], [], "nothing of the asking chat or the bot's other chats");
    assert.ok(input.includes(BRIEF), "the brief, whole");
  }
  // It had no computer: it didn't join the asking chat, and its note told it why.
  assert.equal(await kit.knex("chat_bots").where({ conversation_id: chat, bot_id: ids.builder }).first(), undefined, "not a member of the asking chat");
  assert.deepEqual(browsed, [], "nothing was opened on a computer");
  for (const input of seen) assert.ok(input.includes("you aren't in this chat, so you don't use it"), "its note says so");
  // Its answer, and what it said, are in the asking chat; nothing of it went to its own direct chat.
  const request = await kit.knex("bot_requests").where({ conversation_id: chat }).first();
  assert.deepEqual([request.status, request.answer], ["done", "It opens 9 to 5, Monday to Saturday."]);
  const builderSaid = await kit.knex("messages").where({ conversation_id: chat, author_bot_id: ids.builder, kind: "text" }).pluck("body");
  assert.deepEqual(builderSaid.map((body) => body.text), ["Found it on the market's website."]);
  assert.equal(await kit.knex("messages").where({ conversation_id: elsewhere, author_bot_id: ids.builder }).first(), undefined);
  const askerSaid = await kit.knex("messages").where({ conversation_id: chat, author_bot_id: ids.asker, kind: "text" }).orderBy("id").pluck("body");
  assert.equal(askerSaid.at(-1).text, "The market opens at 9.", "the asking bot carried on with the answer");
});
