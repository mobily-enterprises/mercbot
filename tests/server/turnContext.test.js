import assert from "node:assert/strict";
import test from "node:test";
import { createTool } from "@jskit-ai/agent/server";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import { generateReply } from "../../packages/bots/src/server/botAgent.js";

// Room inside one long turn (D-48), in a bot's own reply (botAgent.js generateReply, on JSKIT's runLoop): past a size,
// the oldest tool results give way to a note in what the model is sent, never the newest twenty, and what was left out
// stays left out; the calls stay, and the reply's stored steps keep every result whole. The stand-in model runs a
// command 24 times, each answering 200,000 characters (some 50,000 tokens), then answers.
const BOT = { id: "7", name: "Shelly" };
const ASKED = [{ id: "1", kind: "text", role: "user", authorUserId: "1", body: { text: "Read the whole log, part by part.", authorName: "Pat" } }];
const RUNS = 24;
const OUTPUT = "x".repeat(200_000);
const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } };

/** Each tool result in a prompt the model was sent, in order: "whole", or "short" once it gave way to its note. */
const results = (prompt) => prompt.filter((message) => message.role === "tool")
  .flatMap((message) => message.content.filter((part) => part.type === "tool-result"))
  .map((part) => (JSON.stringify(part.output).includes("left out") ? "short" : "whole"));

test("a bot's long turn leaves its oldest tool results out of the model's requests, never the newest twenty, and stores them whole", async () => {
  const sent = [];
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      sent.push(results(prompt));
      const content = sent.length <= RUNS
        ? [{ type: "tool-call", toolCallId: `c${sent.length}`, toolName: "runCommand", input: JSON.stringify({ script: `sed -n ${sent.length}p log` }) }]
        : [{ type: "text", text: "I read all of it." }];
      return { content, finishReason: { unified: sent.length <= RUNS ? "tool-calls" : "stop", raw: "" }, usage, warnings: [] };
    }
  });
  const runCommand = createTool({ id: "run_command", description: "Run a script.", inputSchema: z.object({ script: z.string() }), execute: async () => OUTPUT });
  const reply = await generateReply(BOT, ASKED, { runCommand }, "", "", { languageModel: model, reasoning: {} });

  assert.equal(reply.text, "I read all of it.");
  assert.equal(sent.length, RUNS + 1);
  // Past twenty results each request gives way one more of the oldest; one given way stays so.
  const whole = (count) => Array(count).fill("whole");
  const short = (count) => Array(count).fill("short");
  assert.deepEqual(sent[20], whole(20), "twenty results, all of them whole");
  assert.deepEqual(sent[21], [...short(1), ...whole(20)]);
  assert.deepEqual(sent[RUNS], [...short(RUNS - 20), ...whole(20)], "the last request: the four oldest left out, the newest twenty whole");
  const calls = reply.transcript.filter((step) => step.role === "assistant").flatMap((step) => step.content).filter((part) => part.type === "tool-call");
  assert.equal(calls.length, RUNS, "every call stays");
  assert.deepEqual(results(reply.transcript), whole(RUNS), "the reply's stored steps keep every result whole");
});
