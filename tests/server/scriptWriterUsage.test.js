import assert from "node:assert/strict";
import test from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { createMeter, createMeteredFetch, currentWork } from "../../packages/account/src/server/meter.js";
import { writeScriptRound } from "../../packages/bots/src/server/scriptWriter.js";
import { FREE_RECORDER } from "../support/freeRecorder.mjs";

// A round of the Builder's script writing (D-35) is an AI call of its own path (D-73, amended 7 Dec 2026): recorded as
// `script_writer`, in the Builder's turn and chat that asked for the script. The model's stand-in makes its call through
// the meter, as the bots' chat model does, on the work's own route.

const answer = async () => new Response(JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 2 } }), { headers: { "content-type": "application/json" } });

test("a script round is recorded as script_writer, in the Builder's turn and chat", async () => {
  const opened = [];
  const meter = createMeter({ recorder: { ...FREE_RECORDER, open: async (what) => (opened.push(what), { id: "1" }) } });
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      await createMeteredFetch({}, "deepinfra", { kind: "economy", purpose: currentWork() }, answer)("https://stand-in.invalid/v1/chat/completions", { method: "POST", body: "{}" });
      const text = JSON.stringify({ summary: "Counts", code: "function main() { return 1 }", tests: [] });
      return { content: [{ type: "text", text }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    }
  });
  // The Builder's turn in its own chat, building (D-59): the round runs inside it.
  const turn = { userId: "7", botId: "3", workspaceId: "2", chatId: "41", chatKind: "direct", turnId: "9001", work: "build", purpose: "build" };
  const draft = await meter.track(turn, () => writeScriptRound(model, "Count the notes.", meter));
  assert.equal(draft.summary, "Counts");
  assert.deepEqual(opened.map(({ work, chatId, chatKind, turnId, botId }) => ({ work, chatId, chatKind, turnId, botId })), [
    { work: "script_writer", chatId: "41", chatKind: "direct", turnId: "9001", botId: "3" }
  ]);
});
