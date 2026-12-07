import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { startStandInModel } from "../../tools/standInModel.mjs";

// The stand-in model plays a bot asked for one web step (D-281, tests/e2e/ask-card.spec.ts): "Use the web page to <step>"
// takes it with use_web_page, then says the step's error word for word, or that it's done; told after a card it waited
// on was answered to try again, it takes the person's step again. Through its HTTP API, as the app calls it.

let standIn;
before(async () => {
  standIn = await startStandInModel();
});
after(() => standIn?.stop());

const WORDS = { role: "user", content: "Pat: Use the web page to send the form that needs my agreement" };
const CALL = { role: "assistant", content: "", tool_calls: [{ id: "call_1", type: "function", function: { name: "useWebPage", arguments: "{}" } }] };
const answer = (result) => ({ role: "tool", tool_call_id: "call_1", content: JSON.stringify(result) });
const CARD_DONE = { role: "user", content: "(Pat did it on the card: Agree to the test copy's terms. Try again what was refused.)" };

/** The stand-in's next step after `messages`, with use_web_page offered as the loop names it. */
async function step(messages) {
  const response = await fetch(`${standIn.url}/premium/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "stand-in", tools: [{ type: "function", function: { name: "useWebPage", parameters: { type: "object" } } }], messages: [{ role: "system", content: "You are Chef." }, ...messages] })
  });
  const { content, tool_calls: calls } = (await response.json()).choices[0].message;
  return calls ? calls.map((toolCall) => [toolCall.function.name, JSON.parse(toolCall.function.arguments)]) : content;
}

const TAKEN = [["useWebPage", { instruction: "send the form that needs my agreement", final: false }]];

test("asked for a web step, the stand-in takes it, then says its refusal word for word", async () => {
  assert.deepEqual([await step([WORDS]), await step([WORDS, CALL, answer({ error: "Refused: Pat has to agree first." })])], [TAKEN, "Refused: Pat has to agree first."]);
});

test("told a card was answered, the stand-in takes the step again, then says it's done", async () => {
  const sofar = [WORDS, { role: "assistant", content: "Refused: Pat has to agree first." }, CARD_DONE];
  assert.deepEqual([await step(sofar), await step([...sofar, CALL, answer({ success: true })])], [TAKEN, "Done on the web page: send the form that needs my agreement."]);
});
