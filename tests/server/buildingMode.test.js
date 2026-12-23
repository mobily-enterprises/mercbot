import assert from "node:assert/strict";
import test from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { generateReply } from "../../packages/bots/src/server/botAgent.js";
import { writeScriptRound } from "../../packages/bots/src/server/scriptWriter.js";
import { BUILDING_OUTPUT_TOKENS, BUILDING_QUIET_MINUTES, buildingUntil, isBuilding, makesApps } from "../../packages/bots/src/server/building.js";

// Making an app (D-324): the Builder's own turn making it marks its chat until 20 quiet minutes on; while marked, a reply
// reads up to 700,000 tokens of the chat instead of 120,000, and the chat isn't summarised (botHistory.js chatHistory).

test("a chat is making an app until its mark, and stops once the chat has been quiet past it", () => {
  const now = Date.parse("2026-12-21T07:00:00Z");
  const chat = { building_until: buildingUntil(now) };
  assert.equal(isBuilding(chat, now + (BUILDING_QUIET_MINUTES - 1) * 60000), true);
  assert.equal(isBuilding(chat, now + (BUILDING_QUIET_MINUTES + 1) * 60000), false);
  assert.equal(isBuilding({ building_until: null }, now), false);
});

test("only the Builder's own turn building, or in an app's chat, makes an app; never a routine's or a card's reply", () => {
  const turn = { personsTurn: true, routineRun: false, afterCard: false, isBuilder: true, builds: true, chat: {} };
  assert.equal(makesApps(turn), true);
  assert.equal(makesApps({ ...turn, builds: false, chat: { app_id: "5" } }), true, "an app's chat");
  assert.equal(makesApps({ ...turn, builds: false }), false, "a room");
  assert.equal(makesApps({ ...turn, afterCard: true }), false, "the reply to a card just answered");
  assert.equal(makesApps({ ...turn, routineRun: true }), false);
  assert.equal(makesApps({ ...turn, isBuilder: false }), false);
});

test("a reply in a chat making an app reads all of a 300,000-token chat, where the usual 120,000 tokens read its last messages", async () => {
  const sent = [];
  const model = new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      // The chat's messages the prompt carries, by their numbers.
      sent.push([...JSON.stringify(prompt).matchAll(/(\d+) x{20000}/gu)].map((match) => Number(match[1])));
      return { content: [{ type: "text", text: "Done." }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    }
  });
  // About 300,000 tokens of chat: 60 messages of 20,000 characters (about 5,000 tokens) each.
  const timeline = Array.from({ length: 60 }, (_, index) => ({
    id: String(index + 1), kind: "text", role: "user", authorUserId: "1", body: { text: `${index} ${"x".repeat(20000)}`, authorName: "Pat" }
  }));
  const bot = { id: "7", name: "Builder" };
  await generateReply(bot, timeline, {}, "", "", { languageModel: model, reasoning: {} });
  await generateReply(bot, timeline, {}, "", "", { languageModel: model, reasoning: {}, building: true });
  const [usual, building] = sent;
  // The usual 120,000 tokens hold the chat's last 23 messages (37 to 59); making an app, all 60.
  assert.deepEqual([usual, building], [Array.from({ length: 23 }, (_, index) => 37 + index), Array.from({ length: 60 }, (_, index) => index)]);
});

test("a step in a chat making an app may write 128,000 tokens, where other replies' steps stop at 32,000", async () => {
  const asked = [];
  const model = new MockLanguageModelV4({
    doGenerate: async ({ maxOutputTokens }) => {
      asked.push(maxOutputTokens);
      return { content: [{ type: "text", text: "Done." }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    }
  });
  const bot = { id: "7", name: "Builder" };
  const timeline = [{ id: "1", kind: "text", role: "user", authorUserId: "1", body: { text: "Make it bigger", authorName: "Pat" } }];
  await generateReply(bot, timeline, {}, "", "", { languageModel: model, reasoning: {} });
  await generateReply(bot, timeline, {}, "", "", { languageModel: model, reasoning: {}, building: true, modelSettings: { maxOutputTokens: BUILDING_OUTPUT_TOKENS } });
  assert.deepEqual(asked, [32000, 128000]);
});

test("the script writer, building work only, may write 128,000 tokens a round", async () => {
  const asked = [];
  const model = new MockLanguageModelV4({
    doGenerate: async ({ maxOutputTokens }) => {
      asked.push(maxOutputTokens);
      const text = JSON.stringify({ summary: "Adds one.", code: "function main(x) { return x + 1 }", tests: [] });
      return { content: [{ type: "text", text }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    }
  });
  await writeScriptRound(model, "Add one.", { track: (_place, work) => work() });
  assert.deepEqual(asked, [BUILDING_OUTPUT_TOKENS]);
});
