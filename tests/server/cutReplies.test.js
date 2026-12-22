import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { chatModel, createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { MockLanguageModelV4 } from "ai/test";
import { createMeter, createMeteredFetch, refusalOf } from "../../packages/account/src/server/meter.js";
import { generateReply, instructionsFor } from "../../packages/bots/src/server/botAgent.js";

// A reply the provider stops part-way (its length limit, or an answer that broke off) is marked `cut`, so the turn
// writes it again (botReplies.js, CUT_CHECK); one that ended isn't. And a bot is told to say a chat it can't read here
// stays private, never that it doesn't exist.
const answering = (text, unified) => new MockLanguageModelV4({
  doGenerate: async () => ({
    content: [{ type: "text", text }],
    finishReason: { unified, raw: unified },
    usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
    warnings: []
  })
});
const BOT = { id: "7", name: "Guide" };
const ASKED = [{ id: "1", kind: "text", role: "user", authorUserId: "1", body: { text: "Summarise our private chat", authorName: "Pat" } }];
const replyOn = (model) => generateReply(BOT, ASKED, {}, "", "", { languageModel: model, reasoning: {} });

test("a reply the provider stopped part-way is cut; one that ended isn't", async () => {
  for (const reason of ["length", "error", "other", "unknown"]) {
    const out = await replyOn(answering("What I do have on record is the state of the por", reason));
    assert.equal(out.cut, true, reason);
    assert.equal(out.text, "What I do have on record is the state of the por");
  }
  for (const reason of ["stop", "content-filter"]) {
    assert.equal((await replyOn(answering("All done.", reason))).cut, undefined, reason);
  }
});

// A step that ran into the output limit while still thinking (DeepSeek reasoned 32,000 tokens and wrote nothing, chat
// 180, 21 Dec 2026) is unfinished, as running out of steps or time is: it carries on by itself instead of asking the
// person to say "carry on". JSKIT's loop counted it as a finished answer with no words until @jskit-ai/agent 0.1.14,
// which counts it as unfinished (jskit-ai#521).
const thinkingOnly = () => new MockLanguageModelV4({
  doGenerate: async () => ({
    content: [{ type: "reasoning", text: "Hmm, the ring or the chip? Hmm." }],
    finishReason: { unified: "length", raw: "length" },
    usage: { inputTokens: { total: 1 }, outputTokens: { total: 32000 } },
    warnings: []
  })
});

test("that comes from JSKIT's own agent loop (0.1.14), not a patch of it", () => {
  const agent = JSON.parse(readFileSync(new URL("../../node_modules/@jskit-ai/agent/package.json", import.meta.url), "utf8"));
  const [major, minor, patch] = agent.version.split(".").map(Number);
  assert.ok(major > 0 || minor > 1 || patch >= 14, `@jskit-ai/agent ${agent.version} is older than 0.1.14`);
  const patches = new URL("../../patches/", import.meta.url);
  assert.deepEqual(existsSync(patches) ? readdirSync(patches).filter((name) => name.startsWith("@jskit-ai+agent")) : [], []);
});

test("a reply that ran into the output limit while still thinking is unfinished, so it carries on", async () => {
  const out = await generateReply(BOT, ASKED, {}, "", "", { languageModel: thinkingOnly(), reasoning: {}, carriesOn: true });
  assert.equal(out.unfinished, "my thinking ran past the most I write in one go");
  assert.equal(out.cut, undefined);
});

// As it happened again on 21 Dec 2026: a first step said a line and read a skill, then the next thought past the limit.
test("a reply whose later step thought past the limit is unfinished, whatever an earlier step said", async () => {
  let calls = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async () => (calls++ === 0
      ? {
        content: [{ type: "text", text: "I'll start by reading the skill." }, { type: "tool-call", toolCallId: "1", toolName: "look", input: "{}" }],
        finishReason: { unified: "tool-calls", raw: "tool_calls" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
        warnings: []
      }
      : {
        content: [{ type: "reasoning", text: "Hmm, one table or two? Hmm." }],
        finishReason: { unified: "length", raw: "length" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 32000 } },
        warnings: []
      })
  });
  const look = createTool({ id: "look", description: "Look.", inputSchema: z.object({}), execute: async () => ({ ok: true }) });
  const out = await generateReply(BOT, ASKED, { look }, "", "", { languageModel: model, reasoning: {}, carriesOn: true });
  assert.equal(out.unfinished, "my thinking ran past the most I write in one go");
  assert.equal(out.cut, undefined);
});

// A reply whose call its recorder opened for a shorter reply than it asked for (a copy's recorder may, meter.js) and
// that limit cut ends the way refused work ends, with the recorder's notice (botReplies' pausedTurn says it): whether
// the model wrote nothing visible, thinking first, or part of an answer. Through the meter and the provider's client,
// as a bot's model calls it, on a stand-in provider.
const CAP_REACHED = Object.freeze({ message: "This home's work is paused.", code: "work_paused", notice: "(Paused: the reply was cut.)" });
const capping = (mostOutput) => ({
  open: async () => ({ id: "1", mostOutput, whenCapReached: CAP_REACHED }),
  finish: async () => {}
});
/** A bot's reply on a provider that answers `message` and `reason`, its calls opened by `recorder`; the tokens each asked for. */
async function replyThrough(recorder, message, reason) {
  const asked = [];
  const send = async (_input, init) => {
    asked.push(JSON.parse(init.body).max_tokens);
    const answer = {
      id: "r", object: "chat.completion", created: 1, model: "m",
      choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: reason }],
      usage: { prompt_tokens: 9, completion_tokens: 256 }
    };
    return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
  };
  const model = chatModel({ apiKey: "k", model: "m", baseURL: "https://provider.test/v1", fetch: createMeteredFetch({}, "together", {}, send) });
  const reply = await createMeter({ recorder }).track({ userId: "1", botId: BOT.id }, () => replyOn(model)).catch((error) => error);
  return { reply, asked };
}
const THINKING_ONLY = Object.freeze({ content: null, reasoning_content: "The person wants a summary, so first I" });
const HALF = Object.freeze({ content: "What I do have on record is the state of the por" });

test("a reply its recorder's shorter limit cut before any visible text ends with the recorder's notice", async () => {
  const { reply, asked } = await replyThrough(capping(256), THINKING_ONLY, "length");
  assert.deepEqual(refusalOf(reply), { message: CAP_REACHED.message, notice: CAP_REACHED.notice });
  assert.deepEqual(asked, [256], "asked for no more than its recorder opened it for, once");
});

test("a reply its recorder's shorter limit cut part-way through an answer ends with the recorder's notice, not the half reply", async () => {
  const { reply } = await replyThrough(capping(256), HALF, "length");
  assert.deepEqual(refusalOf(reply), { message: CAP_REACHED.message, notice: CAP_REACHED.notice });
});

test("a reply its recorder shortened that finished keeps its words", async () => {
  const { reply } = await replyThrough(capping(256), { content: "All done." }, "stop");
  assert.equal(refusalOf(reply), null);
  assert.deepEqual([reply.text, reply.cut], ["All done.", undefined]);
});

test("a reply cut at a limit its recorder didn't shorten is cut, as ever", async () => {
  const { reply, asked } = await replyThrough(capping(undefined), HALF, "length");
  assert.equal(refusalOf(reply), null);
  assert.deepEqual([reply.text, reply.cut], [HALF.content, true]);
  assert.deepEqual(asked, [32000], "asked for the loop's own limit");
});

// What the bot says is the model's; the instructions are Mercbot's, so they are what this checks.
test("a bot's instructions say a chat it can't read here stays private, never that it doesn't exist, and to offer a summary there", () => {
  assert.match(instructionsFor(BOT), /never say it doesn't exist[^.]*: say it stays private to the people in it[^.]*offer to summarise it there/u);
});
