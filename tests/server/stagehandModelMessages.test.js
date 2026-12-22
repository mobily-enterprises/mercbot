import assert from "node:assert/strict";
import test from "node:test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { createStagehandModel } from "../../packages/computer/src/server/stagehandModel.js";
import { FREE_RECORDER } from "../support/freeRecorder.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Stagehand's model (stagehandModel.js, D-45): Stagehand's messages go to the premium AI as OpenAI-style chat, and its
// answer comes back in Stagehand's own form. The provider is a stand-in fetch that keeps each request's body and answers
// what the test gives it.

const ENV = testServerEnv({ AI_PREMIUM_PROVIDER: "together", AI_PREMIUM_API_KEY: "stand-in-key" });

/** Stagehand's model on a stand-in provider answering `reply` (a Response), each request's body kept in `sent`. */
function modelAnswering(context, reply) {
  const sent = [];
  context.mock.method(globalThis, "fetch", async (_input, init) => {
    sent.push(JSON.parse(init.body));
    return reply();
  });
  const model = createStagehandModel(ENV, (call) => call());
  const generate = (params) => createMeter({ recorder: FREE_RECORDER }).track({ userId: "1", workspaceId: "2" }, () => model.generate(params));
  return { sent, generate };
}

const PRICE_SCHEMA = { type: "object", properties: { price: { type: "string" } }, required: ["price"] };

/** One step of Stagehand's, mixed: a picture, a tool call and its results, plain text, tools and a schema to answer in. */
const MIXED = Object.freeze({
  systemPrompt: "You read pages for the user.",
  responseFormat: { schema: PRICE_SCHEMA },
  temperature: 0,
  stopSequences: ["END"],
  messages: [
    { role: "user", content: [{ type: "text", text: "What does the cart cost?" }, { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" }] },
    { role: "assistant", content: [{ type: "text", text: "Opening the cart." }, { type: "tool_use", id: "call-1", name: "click", input: { selector: "#cart" } }] },
    { role: "user", content: [{ type: "tool_result", toolUseId: "call-1", content: [{ type: "text", text: "Clicked." }] }] },
    { role: "assistant", content: [{ type: "tool_use", id: "call-2", name: "scroll" }] },
    { role: "user", content: [{ type: "tool_result", toolUseId: "call-2", structuredContent: { scrolled: true } }, { type: "text", text: "Now read it." }, { type: "text", text: "Only the total." }] }
  ],
  tools: [
    { name: "click", description: "Clicks an element.", inputSchema: { type: "object", properties: { selector: { type: "string" } } } },
    { name: "scroll", inputSchema: { type: "object" } }
  ],
  toolChoice: { mode: "auto" }
});

const answered = (body) => () => Response.json(body);

test("Stagehand's step is sent as chat: its schema in the system message, pictures as data URLs, tool calls and results as the provider's", async (context) => {
  const { sent, generate } = modelAnswering(context, answered({ choices: [{ message: { content: "{\"price\":\"€12\"}" }, finish_reason: "stop" }] }));
  await generate(MIXED);
  const [{ model, messages, tools, tool_choice: toolChoice, response_format: responseFormat, temperature, stop, thinking }] = sent;
  assert.deepEqual({ model, temperature, stop, thinking, responseFormat, toolChoice }, {
    model: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
    temperature: 0,
    stop: ["END"],
    thinking: { type: "disabled" },
    responseFormat: { type: "json_object" },
    toolChoice: "auto"
  });
  assert.deepEqual(messages, [
    { role: "system", content: `You read pages for the user.\n\nReply with a single JSON object that matches this JSON schema:\n${JSON.stringify(PRICE_SCHEMA)}` },
    { role: "user", content: [{ type: "text", text: "What does the cart cost?" }, { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } }] },
    { role: "assistant", content: "Opening the cart.", tool_calls: [{ id: "call-1", type: "function", function: { name: "click", arguments: "{\"selector\":\"#cart\"}" } }] },
    { role: "tool", tool_call_id: "call-1", content: "Clicked." },
    { role: "assistant", content: null, tool_calls: [{ id: "call-2", type: "function", function: { name: "scroll", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "call-2", content: "{\"scrolled\":true}" },
    { role: "user", content: "Now read it.\nOnly the total." }
  ]);
  assert.deepEqual(tools, [
    { type: "function", function: { name: "click", description: "Clicks an element.", parameters: { type: "object", properties: { selector: { type: "string" } } } } },
    { type: "function", function: { name: "scroll", description: "", parameters: { type: "object" } } }
  ]);
});

test("a reply in a fenced JSON block with a tool call comes back as text, a tool use, the step's JSON, its stop reason and tokens", async (context) => {
  const reply = "```json\n{\"price\":\"€12\"}\n```";
  const { generate } = modelAnswering(context, answered({
    choices: [{ message: { content: reply, tool_calls: [{ id: "call-9", function: { name: "click", arguments: "{\"selector\":\"#pay\"}" } }] }, finish_reason: "tool_calls" }],
    usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150, prompt_cache_hit_tokens: 100 }
  }));
  assert.deepEqual(await generate(MIXED), {
    role: "assistant",
    content: [{ type: "text", text: reply }, { type: "tool_use", id: "call-9", name: "click", input: { selector: "#pay" } }],
    stopReason: "toolUse",
    usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150, cachedInputTokens: 100 },
    outputFormat: "json_schema",
    structuredContent: { price: "€12" }
  });
});

test("an empty reply cut at its length comes back as empty text that ran out of tokens, without usage the provider didn't give", async (context) => {
  const { generate } = modelAnswering(context, answered({ choices: [{ message: { content: "" }, finish_reason: "length" }] }));
  assert.deepEqual(await generate({ messages: [{ role: "user", content: [{ type: "text", text: "Read the page." }] }] }), {
    role: "assistant",
    content: [{ type: "text", text: "" }],
    stopReason: "maxTokens",
    usage: undefined,
    outputFormat: "text"
  });
});

test("a step the provider refused fails with its name, status and the first 300 characters it said", async (context) => {
  const said = `Overloaded: ${"x".repeat(400)}`;
  const { generate } = modelAnswering(context, () => new Response(said, { status: 503 }));
  await assert.rejects(generate({ messages: [{ role: "user", content: [{ type: "text", text: "Read the page." }] }] }), {
    message: `Together AI request failed (503): ${said.slice(0, 300)}`
  });
});
