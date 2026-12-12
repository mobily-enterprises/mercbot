import assert from "node:assert/strict";
import test from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { createJoiningIn } from "../../packages/bots/src/server/joiningIn.js";
import { seedChat, seedMessages } from "../support/chatFixtures.mjs";
import { FREE_RECORDER, botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// Bots join in when useful (D-129, joiningIn.js): a bot decides on a person's message only while it is among the chat's
// 12 latest text messages. Once the chat has moved past it, the bot stays quiet without asking the
// model. Against the disposable test database, with a stand-in model that always answers REPLY and counts its calls.

/**
 * A room of Pat and Kim with Pat's bot Studio, its messages Pat's "Message 0" and then `newer` more of Kim's, and the
 * joining in on the test's records, its model counting the decisions it was asked for.
 */
async function roomWith(context, newer) {
  const calls = [];
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      calls.push("decision");
      return {
        content: [{ type: "text", text: "REPLY" }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: []
      };
    }
  });
  const meter = { ...createMeter({ recorder: FREE_RECORDER }), pausedMessage: async () => null };
  const kit = await startChatTurns(context, { meter, model });
  const { homeId, people: [pat, kim] } = await homeOfPeople(kit, ["Pat", "Kim"]);
  const [studio] = await botsOf(kit, homeId, pat, ["Studio"]);
  const { id: chatId } = await seedChat(kit.knex, { homeId, people: [pat, kim], bots: [studio], botsJoinIn: true });
  const rows = [{ userId: pat, body: { text: "Message 0", authorName: "Pat" } },
    ...Array.from({ length: newer }, (_, index) => ({ userId: kim, body: { text: `Message ${index + 1}`, authorName: "Kim" } }))];
  const [decidedOn] = await seedMessages(kit.knex, { homeId, chatId, rows });
  const joiningIn = createJoiningIn({ records: kit.records, meter, model });
  const seat = { id: studio, name: "Studio", chat_id: chatId, workspace_id: homeId, user_id: pat };
  const decide = () => joiningIn.replies(seat, decidedOn, [{ bot_id: studio, name: "Studio" }]);
  return { decide, calls };
}

test("a message with 12 newer ones after it is no longer decided on, and the model isn't asked", async (context) => {
  const { decide, calls } = await roomWith(context, 12);
  assert.equal(await decide(), false);
  assert.deepEqual(calls, []);
});

test("a message with 11 newer ones after it is still among the 12 latest, and is decided on", async (context) => {
  const { decide, calls } = await roomWith(context, 11);
  assert.equal(await decide(), true, "the stand-in answered REPLY");
  assert.deepEqual(calls, ["decision"]);
});
