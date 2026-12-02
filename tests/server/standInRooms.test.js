import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { instructionsFor } from "../../packages/bots/src/server/botAgent.js";
import { askedByBotPrompt } from "../../packages/bots/src/server/botTalk.js";
import { decidedConversation, decidingInstructions } from "../../packages/bots/src/server/joiningIn.js";
import { startStandInModel } from "../../tools/standInModel.mjs";

// The stand-in model plays a bot asked for a database or a spreadsheet (D-122), so the flow can be tried in a Preview:
// a bot that isn't the Builder proposes a private room with the Builder (start_room), and says so once the card is up;
// the Builder, which every home has (D-169), would build it; a request that names a spreadsheet starts one, with no room. It also decides, for a bot a
// message in a shared chat doesn't call, whether that bot replies (D-129). Through its HTTP API, as the app calls it.

let standIn;
before(async () => {
  standIn = await startStandInModel();
});
after(() => standIn?.stop());

const TOOLS = ["start_room", "app_help", "use_app", "read_skill"].map((name) => ({ type: "function", function: { name, parameters: { type: "object" } } }));
const SYSTEM = instructionsFor({ id: "7", name: "Whiskers", isBuilder: false, additions: "", template: { tag: "Cats", instructions: "Use a spreadsheet for any list.", skills: [] } });
const state = (builderLine) => ({ role: "user", content: `Current state, from the system. It is the truth; earlier messages may be out of date:\n- Their time zone: Europe/London.\n${builderLine}` });

/** One step of the stand-in's reply to the person's words, with what came after them; its message. */
async function step(words, builderLine, after = []) {
  const response = await fetch(`${standIn.url}/premium/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "stand-in", tools: TOOLS, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: words }, ...after, state(builderLine)] })
  });
  assert.equal(response.status, 200);
  return (await response.json()).choices[0].message;
}
const called = (message) => message.tool_calls?.map((toolCall) => [toolCall.function.name, JSON.parse(toolCall.function.arguments)]) ?? [];

test("asked for a database, a bot that isn't the Builder proposes a private room with the Builder, then says the card is waiting", async () => {
  const first = await step("Make a database of my cats.", "- This home's Builder: Mercbot.");
  const [[tool, args]] = called(first);
  assert.equal(tool, "start_room");
  assert.deepEqual([args.title, args.kind, args.bots], ["Cats database", "private", ["Mercbot"]]);
  assert.equal(args.brief, "Mercbot, please build a database of cats: the person asked me \"Make a database of my cats.\". Ask them which fields to keep.");
  const asked = [{ role: "assistant", content: "", tool_calls: first.tool_calls }, { role: "tool", tool_call_id: first.tool_calls[0].id, content: "{\"status\":\"waiting_for_approval\"}" }];
  const then = await step("Make a database of my cats.", "- This home's Builder: Mercbot.", asked);
  assert.deepEqual(called(then), []);
  assert.equal(then.content, "Mercbot, this home's Builder, makes databases and apps. I've proposed a private room with you, me and Mercbot: it's waiting for your OK on the card below.");
});

test("the Builder itself would build it, and the home's main bot, its Builder by default, is named as any Builder is", async () => {
  const main = await step("Make a database of my cats.", "- This home's Builder: Mercbot.");
  assert.deepEqual(called(main).map(([tool]) => tool), ["start_room"]);
  assert.ok(!/no Builder/u.test(main.content ?? ""), "never a home without one");
  const builder = await step("Make a database of my cats.", "- You are this home's Builder.");
  assert.deepEqual(called(builder), []);
  assert.equal(builder.content, "I'm this home's Builder, so I'd build it as an app here. This copy runs on a stand-in model, so I can't build it for real.");
});

test("in the new room, the bot the brief is for answers it by itself", async () => {
  const answer = await step(askedByBotPrompt({ brief: true, botAsked: { name: "Whiskers" } }), "- You are this home's Builder.");
  assert.deepEqual(called(answer), []);
  assert.equal(answer.content, "Thanks, Whiskers. I'm on it here. Which fields should each record keep, beyond its name? This copy runs on a stand-in model, so it can't build it for real.");
});

test("a request that names a spreadsheet gets a spreadsheet, and no room", async () => {
  const first = await step("Put my cats in a spreadsheet.", "- This home's Builder: Mercbot.");
  assert.deepEqual(called(first), [["app_help", { app: "sheet" }]]);
  const helped = [{ role: "assistant", content: "", tool_calls: first.tool_calls }, { role: "tool", tool_call_id: first.tool_calls[0].id, content: "{\"help\":\"\"}" }];
  const then = await step("Put my cats in a spreadsheet.", "- This home's Builder: Mercbot.", helped);
  assert.deepEqual(called(then), []);
  assert.equal(then.content, "I'm making it as a spreadsheet, as you asked.");
});

test("asked whether a bot replies to a message it isn't called in (D-129), the stand-in replies to an unanswered question and passes otherwise", async () => {
  const system = decidingInstructions({ name: "Chef", job: "Plans meals." });
  const bots = [{ id: "7", name: "Chef" }, { id: "9", name: "Shopper" }];
  const decide = async (messages, decidedId) => {
    const response = await fetch(`${standIn.url}/economy/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "stand-in", messages: [{ role: "system", content: system }, { role: "user", content: decidedConversation({ botId: "7", decidedId, bots }, messages) }] })
    });
    assert.equal(response.status, 200);
    return (await response.json()).choices[0].message.content;
  };
  const asked = { id: "2", body: { text: "What should we cook on Saturday?", authorName: "Ben" } };
  const chatter = { id: "3", body: { text: "Thanks, see you at one.", authorName: "Ben" } };
  assert.equal(await decide([asked], "2"), "REPLY", "a question");
  assert.equal(await decide([asked, { id: "4", author_bot_id: "9", body: { text: "Risotto.", authorName: "Shopper" } }], "2"), "PASS", "already answered");
  assert.equal(await decide([chatter], "3"), "PASS", "people chatting");
});
