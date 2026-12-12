import assert from "node:assert/strict";
import test from "node:test";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { refuseWork, refusalOf } from "../../packages/account/src/server/meter.js";
import { instructionsFor } from "../../packages/bots/src/server/botAgent.js";
import { createBotChat } from "../../packages/bots/src/server/botChat.js";

// One answer a bot writes in its own voice for a feature that shows it elsewhere (botChat.js answerOnce; Mercbot Online's
// published templates ask a bot to describe itself through it): its words, trimmed; a refusal of the work is the
// refusal (D-73); a model call that fails answers nothing and says so in one line of the log; any other failure answers
// nothing. The bot is read from a stand-in for its records; the model is a scripted one.

/** A bot's chat on a model that answers with `generate`, the bot read as Chef. */
function chatOn(generate) {
  const sent = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      sent.push(options.prompt);
      return generate();
    }
  });
  const records = { messages: {}, bots: { get: async (botId) => ({ id: String(botId), name: "Chef" }) } };
  return { chat: createBotChat({ records, model }), sent };
}

const answered = (text) => ({
  content: [{ type: "text", text }],
  finishReason: { unified: "stop", raw: "stop" },
  usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
  warnings: []
});
const ASKED = { question: "Describe yourself in one line.", purpose: "description" };

test("a bot's one-off answer is its words in its own voice, trimmed", async () => {
  const { chat, sent } = chatOn(() => answered("  I cook dinners for the week.  "));
  assert.equal(await chat.answerOnce("7", ASKED, {}), "I cook dinners for the week.");
  const [prompt] = sent;
  assert.deepEqual([prompt[0].role, prompt[0].content], ["system", instructionsFor()], "a bot's instructions as its system text");
  const last = prompt.at(-1);
  assert.deepEqual([last.role, last.content.map((part) => part.text).join("")], ["user", "Describe yourself in one line."], "the question last");
});

test("a bot's one-off answer refused before it starts is the refusal", async () => {
  const { chat } = chatOn(() => {
    throw refuseWork("Bots are paused in this home.", { code: "ai_paused" });
  });
  await assert.rejects(chat.answerOnce("7", ASKED, {}), (error) => {
    assert.deepEqual(refusalOf(error), { message: "Bots are paused in this home.", notice: "Bots are paused in this home." });
    assert.equal(error.code, "ai_paused");
    return true;
  });
});

test("a bot's one-off answer whose model call fails is empty, and the log names the bot, what it was for and why", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const { chat } = chatOn(() => {
    throw new APICallError({ message: "The key was refused.", url: "https://api.example/v1", requestBodyValues: {}, statusCode: 401, isRetryable: false });
  });
  assert.equal(await chat.answerOnce("7", ASKED, {}), "");
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [["Bot 7's description wasn't written: its model call failed (status 401): The key was refused."]]);
});

test("a bot's one-off answer that fails on Mercbot's side is empty, and logs nothing", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const { chat } = chatOn(() => {
    throw new Error("Something of Mercbot's broke.");
  });
  assert.equal(await chat.answerOnce("7", ASKED, {}), "");
  assert.deepEqual(warned.mock.calls, []);
});
