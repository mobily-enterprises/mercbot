import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { createStagehandModel } from "../../packages/computer/src/server/stagehandModel.js";
import { testServerEnv } from "../support/testEnv.mjs";

// Stagehand's browser steps (D-269) send its own fixed prompt for each kind of step, the same in every home, so a
// provider routes them together under a key of their own (D-274), never the bots' shared start's. The provider is a
// stand-in fetch that keeps each request body.

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const ENV = testServerEnv({ AI_PREMIUM_PROVIDER: "together", AI_PREMIUM_API_KEY: "stand-in-key" });
const answer = () => Response.json({ choices: [{ message: { role: "assistant", content: "done" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } });

test("browser steps of one kind carry one key of their own, whatever the page, and aren't recorded as sending the shared start", async () => {
  const sent = [];
  globalThis.fetch = async (_input, init) => (sent.push(JSON.parse(init.body)), answer());
  const opened = [];
  const recorder = { open: async (call) => (opened.push(call), { id: String(opened.length) }), finish: async () => {} };
  const model = createStagehandModel(ENV, (call) => call());
  const step = (systemPrompt, words) => model.generate({ systemPrompt, messages: [{ role: "user", content: [{ type: "text", text: words }] }] });
  await createMeter({ recorder }).track({ userId: "1", workspaceId: "2" }, async () => {
    await step("You are a browser automation assistant. Act.", "Home one's page: click Send");
    await step("You are a browser automation assistant. Act.", "Home two's page: click Save");
    await step("You are a browser automation assistant. Extract.", "Read the price");
  });
  const keys = sent.map((body) => body.prompt_cache_key);
  assert.match(keys[0], /^mercbot-browser-step-[0-9a-f]{24}$/u);
  assert.equal(keys[1], keys[0], "the same kind of step in two homes: one group");
  assert.notEqual(keys[2], keys[0], "another kind of step: a group of its own");
  assert.deepEqual(opened.map((call) => call.sharedStart), [undefined, undefined, undefined]);
});
