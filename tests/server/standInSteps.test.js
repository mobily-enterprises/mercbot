import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { botNotes, instructionsFor } from "../../packages/bots/src/server/botAgent.js";
import { roundPrompt, wrapPrompt } from "../../packages/bots/src/server/discussions.js";
import { startPreviewAi } from "../../tools/previewAi.mjs";
import { startStandInModel } from "../../tools/standInModel.mjs";

// The stand-in model's answers that only the browser suite reached before (tools/standInModel.mjs): a bot asked about its
// own additions or told to change them (D-98, D-95), asked what it knows (D-107), and taking its turns in a discussion and
// its wrap-up. Through its HTTP API, as the app calls it, with the system prompt the bots' own code writes.

let standIn;
before(async () => {
  standIn = await startStandInModel();
});
after(() => standIn?.stop());

const TOOLS = ["change_additions", "search_knowledge", "read_skill"].map((name) => ({ type: "function", function: { name, parameters: { type: "object" } } }));
const STATE = "Current state, from the system. It is the truth; earlier messages may be out of date:\n- Their time zone: Europe/London.";

/** What a reply tells a bot before the chat (generateReply): the instructions, then Mercbot's notes on it (D-274). */
const toldTo = (bot) => [{ role: "system", content: instructionsFor(bot) }, ...botNotes(bot).map((content) => ({ role: "user", content }))];

/** One step of the stand-in's reply to `words`, with what came after them and the state note's extra lines; its message. */
async function step(bot, words, { after: later = [], state = "" } = {}) {
  const response = await fetch(`${standIn.url}/premium/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "stand-in",
      tools: TOOLS,
      messages: [...toldTo(bot), { role: "user", content: words }, ...later, { role: "user", content: `${STATE}${state}` }]
    })
  });
  assert.equal(response.status, 200);
  return (await response.json()).choices[0].message;
}
const called = (message) => message.tool_calls?.map((toolCall) => [toolCall.function.name, JSON.parse(toolCall.function.arguments)]) ?? [];

test("asked what its additions are, a bot says them as Mercbot's note on it has them, or none yet", async () => {
  const withAdditions = { id: "7", name: "Whiskers", additions: "Sign off with a cat pun.", template: null };
  assert.equal((await step(withAdditions, "What are your additions?")).content, "My additions: Sign off with a cat pun.");
  const without = { id: "7", name: "Whiskers", additions: "", template: null };
  assert.equal((await step(without, "What are your additions?")).content, "My additions: none yet.");
});

test("told to change its additions, a bot calls change_additions with them, then says the card is waiting", async () => {
  const whiskers = { id: "7", name: "Whiskers", additions: "", template: null };
  const first = await step(whiskers, "Change your additions to: Always answer in French.");
  assert.deepEqual(called(first), [["change_additions", { additions: "Always answer in French." }]]);
  const asked = [{ role: "assistant", content: "", tool_calls: first.tool_calls }, { role: "tool", tool_call_id: first.tool_calls[0].id, content: "{\"status\":\"waiting_for_approval\"}" }];
  const then = await step(whiskers, "Change your additions to: Always answer in French.", { after: asked });
  assert.deepEqual(called(then), []);
  assert.equal(then.content, "Here's the change: it's waiting for your OK on the card below.");
});

test("asked what it knows, a bot answers from its in-mind knowledge first, then from what the current state found, naming where", async () => {
  const whiskers = {
    id: "7",
    name: "Whiskers",
    additions: "",
    template: null,
    knowledge: { inMind: [{ title: "Price list", text: "Tea: £2\nCoffee: £3" }], searched: [{ id: "4", title: "Staff handbook", chars: 400000 }] }
  };
  assert.equal((await step(whiskers, "What do you know about coffee?")).content, "Coffee: £3 (from «Price list»)");
  const found = "\n- What you know, searched for the person's latest message:\n<<knowledge found>>\n[«Staff handbook», part 12]\nHolidays: 25 days a year.\n<<end of knowledge found>>";
  assert.equal((await step(whiskers, "What do you know about holidays?", { state: found })).content, "Holidays: 25 days a year. (from «Staff handbook», part 12)");
  assert.equal((await step(whiskers, "What do you know about parking?", { state: found })).content, "My knowledge doesn't say anything about parking.");
});

test("in a discussion, a bot makes one placeholder point in round 1, passes after, and the wrap-up leaves the question open", async () => {
  const whiskers = { id: "7", name: "Whiskers", additions: "", template: null };
  const turn = (round) => roundPrompt({ question: "Where shall we go?", round, rounds: 3, others: "Chef", by: "Ben" });
  assert.equal((await step(whiskers, turn(1))).content, "One placeholder point: this copy runs on a stand-in model, so a real discussion needs a real one.");
  assert.equal((await step(whiskers, turn(2))).content, "PASS");
  assert.equal((await step(whiskers, wrapPrompt({ question: "Where shall we go?" }))).content, "To sum up: this copy runs on a stand-in model, so the bots agreed only on placeholders, and the question is still open.");
});

test("a Preview's stand-in answers each request and keeps none of them, as it runs for as long as the Preview does", async () => {
  const preview = await startPreviewAi();
  try {
    const response = await fetch(`${preview.standIn.url}/premium/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "stand-in", messages: [{ role: "user", content: "Hello" }] })
    });
    assert.equal(response.status, 200);
    assert.deepEqual(preview.standIn.requests, []);
  } finally {
    await preview.stop();
  }
});
