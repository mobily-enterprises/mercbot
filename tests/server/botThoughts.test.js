import assert from "node:assert/strict";
import test from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { generateReply } from "../../packages/bots/src/server/botAgent.js";
import { keepsThoughts } from "../../packages/bots/src/server/records/thoughtRepository.js";

// What a bot thinks at each step of a reply (D-178): the reply hands each step's reasoning on as the step finishes, and
// a copy keeps it outside production only.
const thinking = (reasoning) => new MockLanguageModelV4({
  doGenerate: async () => ({
    content: [...(reasoning ? [{ type: "reasoning", text: reasoning }] : []), { type: "text", text: "Done." }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
    warnings: []
  })
});
const ASKED = [{ id: "1", kind: "text", role: "user", authorUserId: "1", body: { text: "Tidy the list", authorName: "Pat" } }];

test("a reply hands on each step's reasoning, and nothing when the model gave none", async () => {
  const heard = [];
  const onReasoning = async (text) => heard.push(text);
  await generateReply({ id: "7", name: "Guide" }, ASKED, {}, "", "", { languageModel: thinking("The list has two milks: merge them."), reasoning: {}, onReasoning });
  await generateReply({ id: "7", name: "Guide" }, ASKED, {}, "", "", { languageModel: thinking(""), reasoning: {}, onReasoning });
  assert.deepEqual(heard, ["The list has two milks: merge them."]);
});

test("thoughts are kept in development, test and staging, never in production", () => {
  assert.deepEqual(["development", "test", "staging", "production"].map((APP_ENV) => keepsThoughts({ APP_ENV })), [true, true, true, false]);
});
