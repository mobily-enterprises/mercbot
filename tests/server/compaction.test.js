import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { SUMMARY_LIMITS as LIMITS, cutPoint, transcriptText } from "@jskit-ai/agent/server";
import { MockLanguageModelV4 } from "ai/test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { generateReply, toModelHistory } from "../../packages/bots/src/server/botAgent.js";
import { createBotHistory } from "../../packages/bots/src/server/botHistory.js";
import { createChatModel } from "../../packages/bots/src/server/model.js";
import { testServerEnv } from "../support/testEnv.mjs";

// Compaction's pure parts: where to cut, what the summariser reads, and how a reply replays an
// earlier one's tool calls.
const turn = (id, text) => ({ id: String(id), kind: "text", role: "user", body: { text } });
const answer = (id, text, transcript) => ({ id: String(id), kind: "text", role: "bot", body: { text, ...(transcript ? { transcript } : {}) } });

test("the latest turns stay word for word, fewer when they're big", () => {
  const messages = [turn(1, "a"), answer(2, "b"), turn(3, "c"), answer(4, "d"), turn(5, "e"), answer(6, "f"), turn(7, "g"), answer(8, "h")];
  const small = messages.map(() => 10);
  assert.equal(cutPoint(messages, small, { ...LIMITS, keepTurns: 2 }), 4, "keeps the last two turns");
  assert.equal(cutPoint(messages, small, { ...LIMITS, keepTurns: 10 }), 2, "always leaves the first turn to summarise");
  const bigLast = [10, 10, 10, 10, 10, 10, 10, 5000];
  assert.equal(cutPoint(messages, bigLast, { ...LIMITS, keepTurns: 3, keepTokens: 1000 }), 6, "at least the last turn, even when it's big");
  assert.equal(cutPoint([turn(1, "only")], [10], LIMITS), 0, "a single turn has nothing to summarise");
  assert.equal(cutPoint([answer(1, "x"), answer(2, "y")], [10, 10], LIMITS), 0, "no turn boundary, no cut");
});

test("a reply's transcript is replayed as stored: its note, its reasoning, its calls in the model's order and its results whole", () => {
  const transcript = [
    { role: "user", content: "Current state, from the system. It is the truth; earlier messages may be out of date:\n- Their time zone: Europe/London." },
    {
      role: "assistant",
      content: [
        { type: "reasoning", text: "Opening it.", providerOptions: { anthropic: { signature: "sig" } } },
        // As jsonb gives it back, keys in its own order; the model wrote them as inputJson keeps them.
        { type: "tool-call", toolCallId: "c1", toolName: "openWebPage", input: { url: "https://example.com", acknowledgement: "Opening it." }, inputJson: '{"acknowledgement":"Opening it.","url":"https://example.com"}' }
      ]
    },
    { role: "tool", content: [{ type: "tool-result", toolCallId: "c1", toolName: "openWebPage", output: { type: "text", value: "x".repeat(20000) } }] },
    { role: "assistant", content: [{ type: "text", text: "The page says hello." }] }
  ];
  const history = toModelHistory([turn(1, "Open it"), answer(2, "The page says hello.", transcript)]);
  assert.equal(history.length, 5, "the person's message and the reply's four messages");
  assert.equal(history[1].content, transcript[0].content, "the state note it was written after, in its place");
  assert.deepEqual(history[2].content[0], transcript[1].content[0], "its reasoning, with the provider's options");
  assert.equal(JSON.stringify(history[2].content[1].input), '{"acknowledgement":"Opening it.","url":"https://example.com"}', "the call's arguments in the model's order");
  assert.equal("inputJson" in history[2].content[1], false, "sent as a tool call is, without what kept its order");
  assert.equal(history[3].content[0].output.value, "x".repeat(20000), "a result whole, as it was sent");
  const routine = toModelHistory([{ id: "3", kind: "text", role: "bot", body: { text: "Done", trigger: "Routine: check the price", transcript: [{ role: "assistant", content: "Done" }] } }]);
  assert.deepEqual(routine.map((message) => message.role), ["user", "assistant"], "a routine run replays the prompt that started it");

  const text = transcriptText(history);
  assert.match(text, /^Person: Open it$/mu);
  assert.match(text, /Bot used openWebPage\(\{"acknowledgement":"Opening it\.","url":"https:\/\/example\.com"\}\)/u);
  assert.match(text, /Result of openWebPage: x{100}/u);
  assert.ok(!text.includes("x".repeat(900)), "the summariser reads results shortened");
});

test("a reply reads at most 120,000 tokens of its chat, the oldest giving way with a note", async () => {
  let prompt = null;
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      prompt = options.prompt;
      return { content: [{ type: "text", text: "14 March." }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    }
  });
  // Four days of 35,000 tokens: 140,000, past 120,000; three are 105,000.
  const day = (n) => turn(n + 1, `Day ${n}. ${"More detail. ".repeat(Math.ceil((35000 * 4) / 13))}`);
  await generateReply({ id: "7", name: "Memo" }, [0, 1, 2, 3].map(day), {}, "", "", { languageModel: model, reasoning: {} });
  const said = prompt.filter((message) => message.role === "user").map((message) => message.content.map((part) => part.text).join(""));
  assert.deepEqual(said.filter((text) => text.startsWith("Day ")).map((text) => text.slice(0, 6)), ["Day 1.", "Day 2.", "Day 3."], "the first day gave way");
  assert.match(prompt[0].content, /The earliest part of this conversation isn't shown/u, "and the bot is told");
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("two chats' summaries carry one key of their own, after the same system text", async () => {
  // A summary's system text is the same in every home (D-274): its calls are routed together under mercbot-chat-summary-.
  const sent = [];
  globalThis.fetch = async (_input, init) => {
    sent.push(JSON.parse(init.body));
    return Response.json({
      id: `stand-in-${sent.length}`, object: "chat.completion", created: 1, model: "stand-in",
      choices: [{ index: 0, message: { role: "assistant", content: "SUMMARY" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
    });
  };
  const opened = [];
  const meter = createMeter({ recorder: { open: async (call) => (opened.push(call), { id: String(opened.length) }), finish: async () => {} } });
  let hooks = null;
  const records = { messages: {}, chats: {}, directory: {}, agent: { createRuns: () => ({}), createSummaries: (options) => ((hooks = options), {}) } };
  const model = createChatModel(testServerEnv({ AI_ECONOMY_PROVIDER: "deepinfra", AI_ECONOMY_API_KEY: "stand-in-key", AI_PREMIUM_PROVIDER: "together", AI_PREMIUM_API_KEY: "stand-in-key" }));
  createBotHistory({ records, systemContext: () => ({}), model, meter, notices: null, background: () => {} });
  for (const [home, text] of [["1", "Pat: Book the venue."], ["2", "Ana: Plan the trip."]]) {
    assert.equal(await meter.track({ userId: null, botId: "7", workspaceId: home, work: "background" }, () => hooks.summarize({ previous: "", text })), "SUMMARY");
  }
  assert.equal(sent.length, 2, "one call for each");
  const [first, second] = sent;
  assert.equal(first.messages[0].role, "system");
  assert.equal(second.messages[0].content, first.messages[0].content, "the same system text for both, byte for byte");
  assert.match(first.prompt_cache_key, /^mercbot-chat-summary-[0-9a-f]{24}$/u);
  assert.equal(second.prompt_cache_key, first.prompt_cache_key, "one key for both");
  assert.deepEqual(opened.map((call) => call.sharedStart), [undefined, undefined], "never recorded as sending the bots' shared start");
});
