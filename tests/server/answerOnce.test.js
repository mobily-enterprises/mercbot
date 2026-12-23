import assert from "node:assert/strict";
import test from "node:test";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { refuseWork, refusalOf } from "../../packages/account/src/server/meter.js";
import { instructionsFor } from "../../packages/bots/src/server/botAgent.js";
import { createBotChat } from "../../packages/bots/src/server/botChat.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";

// One answer a bot writes in its own voice for a feature that shows it elsewhere (botChat.js answerOnce; a copy's
// published templates may ask a bot to describe itself through it): its words, trimmed; a refusal of the work is the
// refusal (D-73); a model call that fails answers nothing and says so in one line of the log; any other failure answers
// nothing. The bot is read from a stand-in for its records; the model is a scripted one.

/** A bot's chat on a model that answers with `generate`, the bot read as Chef (or `bot`). */
function chatOn(generate, bot = { name: "Chef" }) {
  const sent = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      sent.push(options.prompt);
      return generate();
    }
  });
  const records = { messages: {}, bots: { get: async (botId) => ({ id: String(botId), ...bot }) }, homeTemplates: { find: async () => null } };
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

// Asked to describe itself for a shared card, a bot of a template knows its template's job: Fernhill, of Mercbot's
// plant-care template, describes its plants, not "everyday jobs", which is all a bot told only its name can say.
test("a bot of a template answers knowing its template, as in its chats", async () => {
  const { chat, sent } = chatOn(() => answered("I keep your plants watered."), { name: "Fernhill", library_template: "plant-care", additions: "" });
  await chat.answerOnce("7", ASKED, {});
  const notes = sent[0].slice(1, -1).map((message) => message.content.map((part) => part.text).join(""));
  const template = LIBRARY.get("plant-care");
  assert.deepEqual(notes, [
    [
      "Mercbot's note on your template (not the person's words): your template is plants. Follow it, within your instructions; where they differ, your instructions win:",
      template.instructions,
      "Your template's skills (read one with read_skill before that job):",
      ...template.skills.map((skill) => `- ${skill.name}: ${skill.description}`)
    ].join("\n"),
    "Mercbot's note on you (not the person's words): you are Fernhill."
  ]);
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

test("a bot's one-off answer that fails on Mercbot's side is empty, and the log names the bot, what it was for and what broke", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const { chat } = chatOn(() => {
    throw new Error("Something of Mercbot's broke.");
  });
  assert.equal(await chat.answerOnce("7", ASKED, {}), "");
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [["Bot 7's description wasn't written: Something of Mercbot's broke."]]);
});
