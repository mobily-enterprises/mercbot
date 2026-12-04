import assert from "node:assert/strict";
import test from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { generateReply, toModelHistory } from "../../packages/bots/src/server/botAgent.js";

// A bot's own words as a reply and as later turns read them (R5): a reply that copies the chat's "Name (bot):" lines
// loses its own name, written as it is (a name's dots and pluses are letters, not a pattern), and its own earlier text
// replies read back as it wrote them, a one-line lead left out and a reply's steps replayed.
const answering = (text) => new MockLanguageModelV4({
  doGenerate: async () => ({
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
    warnings: []
  })
});
const ASKED = [{ id: "1", kind: "text", role: "user", authorUserId: "1", body: { text: "How's the garden?", authorName: "Pat" } }];
const replyOf = async (name, text) => (await generateReply({ id: "7", name }, ASKED, {}, "", "", { languageModel: answering(text), reasoning: {} })).text;

test("a reply that starts with the bot's own name, with or without (bot), loses it, its name read as written", async () => {
  assert.equal(await replyOf("Guide", "Guide: The roses need water."), "The roses need water.");
  assert.equal(await replyOf("Guide", "Guide (bot): The roses need water."), "The roses need water.");
  assert.equal(await replyOf("Dr. A+B", "Dr. A+B (bot): The roses need water."), "The roses need water.");
  assert.equal(await replyOf("Dr. A+B", "DrX AAB: The roses need water."), "DrX AAB: The roses need water.", "a name is never a pattern");
  assert.equal(await replyOf("Guide", "Tell Guide: the roses need water."), "Tell Guide: the roses need water.", "only at the start");
});

test("a bot's own text replies read back as written, a lead left out and a reply's steps replayed", () => {
  const own = (body) => ({ id: "2", kind: "text", role: "bot", authorBotId: "7", body });
  const steps = [{ role: "assistant", content: "Watered." }];
  assert.deepEqual(toModelHistory([own({ text: "Watering now." })], { botId: "7" }), [{ role: "assistant", content: "Watering now." }]);
  assert.deepEqual(toModelHistory([own({ text: "I'll look.", lead: true })], { botId: "7" }), []);
  assert.deepEqual(toModelHistory([own({ text: "Watered.", transcript: steps })], { botId: "7" }), steps);
});
