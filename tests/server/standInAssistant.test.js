import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { startStandInModel } from "../../tools/standInModel.mjs";

// The stand-in model plays Mercbot as the person's assistant (manage, assistantTools.js; the Amazing! plan's items 19, 37
// and 42), for the browser journeys that walk go_to, show_card and propose_bots through the server's own tools: asked
// "Take me to <place>", "Show me <a card>" or "Hire a bot for <work>", a bot offered manage calls it, then says what came
// of it. Anything show_card doesn't open isn't asked of the tool. Through its HTTP API, as the app calls it.

let standIn;
before(async () => {
  standIn = await startStandInModel();
});
after(() => standIn?.stop());

const CALL = { role: "assistant", content: "", tool_calls: [{ id: "call_1", type: "function", function: { name: "manage", arguments: "{}" } }] };
const answer = (result) => ({ role: "tool", tool_call_id: "call_1", content: JSON.stringify(result) });

/** The stand-in's next step after `messages`, with manage offered (or none, `offered` false). */
async function step(messages, { offered = true } = {}) {
  const tools = offered ? [{ type: "function", function: { name: "manage", parameters: { type: "object" } } }] : [{ type: "function", function: { name: "recall", parameters: { type: "object" } } }];
  const response = await fetch(`${standIn.url}/premium/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "stand-in", tools, messages: [{ role: "system", content: "You are Mercbot." }, ...messages] })
  });
  const { content, tool_calls: calls } = (await response.json()).choices[0].message;
  return calls ? calls.map((toolCall) => [toolCall.function.name, JSON.parse(toolCall.function.arguments)]) : content;
}
const asked = (words) => step([{ role: "user", content: words }]);

test("asked to be taken somewhere, it calls go_to with the place, and a home as a home", async () => {
  assert.deepEqual([await asked("Pat: Take me to Launch party."), await asked("Take me to the home Rossi family")], [
    [["manage", { action: "go_to", name: "Launch party" }]],
    [["manage", { action: "go_to", name: "Rossi family", target: "home" }]]
  ]);
});

test("asked to be shown a card, it calls show_card with the card: a Settings section, Find's words, a bot's card, a named one", async () => {
  assert.deepEqual(await Promise.all(["Show me my general settings", "Show me Find flour", "Show me Penny's card", "Show me the people"].map(asked)), [
    [["manage", { action: "show_card", target: "settings:general" }]],
    [["manage", { action: "show_card", target: "find", text: "flour" }]],
    [["manage", { action: "show_card", target: "bot", name: "Penny" }]],
    [["manage", { action: "show_card", target: "people" }]]
  ]);
});

test("asked for a bot for some work, it calls propose_bots with the templates whose tag the words name, and its line", async () => {
  assert.deepEqual(await asked("Hire a bot for receipts and expenses"), [
    ["manage", { action: "propose_bots", templates: ["expense-receipt-tidy"], text: "A bot for your receipts and expenses" }]
  ]);
});

test("asks the tool nothing it doesn't open, nor where manage isn't offered", async () => {
  const plain = "This copy runs on a stand-in model, which only plays the bot templates' first steps.";
  assert.deepEqual([await asked("Show me ready-made sets"), await step([{ role: "user", content: "Take me to Launch party" }], { offered: false })], [plain, plain]);
});

test("after the tool, says it's done, or the tool's refusal word for word", async () => {
  const words = { role: "user", content: "Take me to Nowhere" };
  assert.deepEqual([
    await step([words, CALL, answer({ status: "done" })]),
    await step([words, CALL, answer({ error: "There's no room, bot, person, app or home called \"Nowhere\" that the person can open. Say so." })])
  ], ["Done: it's there for you.", "There's no room, bot, person, app or home called \"Nowhere\" that the person can open. Say so."]);
});
