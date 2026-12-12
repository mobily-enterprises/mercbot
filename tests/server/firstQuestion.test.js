import assert from "node:assert/strict";
import test from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { writeFirstQuestion } from "../../packages/bots/src/server/botWriting.js";

// A new bot's first question card (botWriting.js): the model's answer is kept only with a question and at least 3
// options, of which at most 4 are shown. The model is a stand-in answering with `answer` as JSON.

/** A model that answers every call with `answer` as JSON. */
function writer(answer) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: JSON.stringify(answer) }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
      warnings: []
    })
  });
}

const BOT = Object.freeze({ name: "Juno" });

test("a first question with only 2 options is refused as incomplete", async () => {
  await assert.rejects(writeFirstQuestion(writer({ question: "What first?", options: ["Groceries", "Email"] }), BOT, { multi: false }), {
    message: "The first question came back incomplete."
  });
});

test("a first question with no question is refused as incomplete", async () => {
  await assert.rejects(writeFirstQuestion(writer({ question: "", options: ["Groceries", "Email", "Bills"] }), BOT, { multi: false }), {
    message: "The first question came back incomplete."
  });
});

test("a first question with 3 options keeps them all", async () => {
  assert.deepEqual(await writeFirstQuestion(writer({ question: "What first?", options: ["Groceries", "Email", "Bills"] }), BOT, { multi: true }), {
    question: "What first?",
    options: ["Groceries", "Email", "Bills"],
    multi: true
  });
});

test("a first question with 5 options keeps the first 4", async () => {
  const answer = { question: "What first?", options: ["Groceries", "Email", "Bills", "Travel", "News"] };
  assert.deepEqual(await writeFirstQuestion(writer(answer), BOT, { multi: false }), {
    question: "What first?",
    options: ["Groceries", "Email", "Bills", "Travel"],
    multi: false
  });
});
