import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { REASONING, chatModel } from "@jskit-ai/agent/server";
import { createMeter, createMeteredFetch } from "../../packages/account/src/server/meter.js";
import { generateReply, toolPrints } from "../../packages/bots/src/server/botAgent.js";
import { buildTools, sharedStartTools } from "../../packages/bots/src/server/botTools.js";
import { createBotTurns } from "../../packages/bots/src/server/botTurns.js";
import { replyModel } from "../../packages/bots/src/server/chatTurns.js";
import { botNotesToolsFor } from "../../packages/bots/src/server/botNotes.js";
import { commonKnowledgeToolsFor } from "../../packages/bots/src/server/commonKnowledge.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { roomsMemoryToolsFor } from "../../packages/bots/src/server/roomsMemoryTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// The key each call of a bot's reply asks its provider to route it by, and whether it is recorded as sending the shared
// start (D-73's start_key and D-274's shared_start, the "after" cost run of 7 Dec 2026). A call that begins with the
// instructions and the turn's tools is routed with the shared start (`mercbot-start-…`); only one that sends all its
// route's warm-up warms is recorded as sending it; every other call on the reply's model (the engine's closing account,
// the report after an approval) is routed under a fixed start of its own, never with no key. No model is called: the
// provider is a stand-in behind the meter.

const SEAT = Object.freeze({ id: "13", workspace_id: "11", name: "Inkwell", made_by: "12", additions: "", user_id: "12", chat_id: "14", chat_bot_id: "140", chat: { id: "14", kind: "private" } });
const ASKED = Object.freeze([{ id: "1", kind: "text", role: "user", authorUserId: "12", body: { text: "Hello", authorName: "Ottavia" } }]);
const SHELL = Object.freeze({ shell: { available: () => true } });
const MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";

/** A provider's answer: a short reply, or `content` (empty: a reply that ended with nothing written). */
const answered = (content = "Done.") =>
  Response.json({ id: "1", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] });

/** The tools each route's warm-up sends first, as the model is shown them, as botTurns.js turnTools gives them with a turn's tools. */
function copyStarts() {
  const collaborators = { ...turnDoubles({ seat: { id: "0" }, files: SHELL }), roomsMemory: { limits: ROOMS_MEMORY_LIMITS } };
  return { chat: toolPrints(sharedStartTools(collaborators, "chat")), background: toolPrints(sharedStartTools(collaborators, "background")) };
}

/** A bot's tools in a person's own turn in `seat`'s chat; `leadsChat` and the rest as the turn has them. */
function turnTools(seat, options = {}) {
  const own = !options.viaBot;
  return buildTools(turnDoubles({
    seat,
    leadsChat: true,
    goalOperations: own ? {} : null,
    inbox: own ? async () => [] : null,
    files: SHELL,
    roomsMemoryTools: roomsMemoryToolsFor({ records: {}, roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, seat, turn: { remembers: own, tells: own, timeZone: "Europe/Rome" }, call: {} }),
    commonKnowledgeTools: commonKnowledgeToolsFor({ turn: { tells: own, home: "Rossi family" }, withoutSecrets: async (text) => text }),
    botNotesTools: botNotesToolsFor({ records: {}, seat, turn: { notes: own, person: null }, call: {}, home: () => ({}), withoutSecrets: async (text) => text }),
    ...options
  })).tools;
}

/**
 * Each call a reply on the turns' model (chatTurns.js replyModel) makes, inside a bot's tracked chat work: whether it was
 * recorded as sending the shared start, the key it was recorded with and the key its request carried, and its system text.
 */
async function replyCalls(tools, answer = () => answered(), sharedStarts = copyStarts()) {
  const opened = [];
  const sent = [];
  const recorder = { open: async (call) => (opened.push(call), { id: String(opened.length) }), finish: async () => {} };
  const meter = createMeter({ recorder });
  const send = async (_url, init) => (sent.push(JSON.parse(init.body)), answer());
  const model = chatModel({ apiKey: "stand-in", model: MODEL, baseURL: "https://provider.invalid/v1", fetch: createMeteredFetch({}, "together", { kind: "premium", purpose: "chat" }, send) });
  await meter.track({ workspaceId: "11", userId: "12", botId: "13", work: "chat" }, () =>
    generateReply({ ...SEAT, isBuilder: false, template: null, knowledge: null, app: null }, ASKED, tools, "It's now 10:00.", "", { languageModel: replyModel(model), reasoning: REASONING.on, sharedStarts }));
  return opened.map((call, at) => ({ sharedStart: call.sharedStart, startKey: call.startKey, sentKey: sent[at].prompt_cache_key, system: sent[at].messages[0].content }));
}

/** The key a fixed start of `name` gives a system text (meter.js sendingFixedStart). */
const fixedKey = (name, system) => `mercbot-${name}-${createHash("sha256").update(`${MODEL}\n${system}`).digest("hex").slice(0, 24)}`;

test("the closing account of a reply that ended with nothing written is routed under a fixed start of its own", async () => {
  const [first, closing] = await replyCalls(turnTools(SEAT), () => answered(""));
  assert.equal(first.sharedStart, true);
  assert.equal(first.startKey, fixedKey("start", first.system));
  assert.equal(closing.sharedStart, undefined);
  assert.equal(closing.startKey, fixedKey("reply-aside", closing.system));
  assert.equal(closing.sentKey, closing.startKey, "the request carries the key it is recorded with");
});

test("the report after an approval, a reply without tools, is routed under a fixed start of its own", async () => {
  const [report] = await replyCalls({});
  assert.deepEqual([report.sharedStart, report.startKey, report.sentKey], [undefined, fixedKey("reply-aside", report.system), fixedKey("reply-aside", report.system)]);
});

test("a room's reply, by its leader, is recorded as sending the shared start: every tool reads as in a private chat", async () => {
  const room = { ...SEAT, chat: { id: "14", kind: "public" } };
  const [call] = await replyCalls(turnTools(room));
  assert.deepEqual([call.sharedStart, call.startKey], [true, fixedKey("start", call.system)]);
});

test("a reply whose tools have the warm-up's names but not all its words is routed with the shared start, not recorded as sending it", async () => {
  // Staging, 7 Dec: a room's run_command had the warm-up's name and other words, and was recorded as sending the start.
  const tools = turnTools(SEAT);
  tools.runCommand.description = `${tools.runCommand.description} In this chat, words of its own.`;
  const [call] = await replyCalls(tools);
  assert.deepEqual([call.sharedStart, call.startKey], [undefined, fixedKey("start", call.system)]);
});

test("a request's turn, by a bot with no seat in the asking chat, is routed with the shared start but not recorded as sending it", async () => {
  const asked = { ...SEAT, chat_bot_id: null };
  const [call] = await replyCalls(turnTools(asked, { leadsChat: false, viaBot: true }));
  assert.deepEqual([call.sharedStart, call.startKey], [undefined, fixedKey("start", call.system)]);
});

test("a person's own turn in their private chat, its leader, is recorded as sending the shared start, under its key", async () => {
  const [call] = await replyCalls(turnTools(SEAT));
  assert.deepEqual([call.sharedStart, call.startKey], [true, fixedKey("start", call.system)]);
});

/**
 * A person's own turn in their private chat, its leader, on a copy whose settings are `env` (botTurns.js turnTools): its
 * tools, and the tools each route's warm-up sends first on that copy.
 */
async function copyTurn(env) {
  const turns = createBotTurns({
    ...turnDoubles({ files: SHELL, env }),
    knowledge: { forTurn: async () => null, toolsFor: () => ({}) },
    roomsMemory: { limits: ROOMS_MEMORY_LIMITS, homeName: async () => "Rossi family" },
    commonKnowledge: {},
    requests: { ask: async () => ({}) },
    cards: {}
  });
  const seat = { ...SEAT, chat: { ...SEAT.chat, lead_chat_bot_id: "140" } };
  const present = { people: [{ user_id: "12", name: "Ottavia" }], bots: [{ bot_id: "13", chat_bot_id: "140", name: "Inkwell" }] };
  const own = { remembers: true, tells: true, goalOperations: {}, inbox: async () => [] };
  return turns.turnTools(seat, { timeZone: "UTC", turn: {}, present, post: async () => {}, ...own }, { context: {} });
}

test("a reply is judged by its own copy's warm-up, even after another copy in the same process built a turn", async () => {
  // Two copies in one process, one with the command line switched off, so their warm-ups send different tools.
  const withoutCommands = await copyTurn({ MERCBOT_COMMAND_LINE: "off" });
  await copyTurn({});
  const [call] = await replyCalls(withoutCommands.run.tools, () => answered(), withoutCommands.sharedStarts);
  assert.deepEqual([call.sharedStart, call.startKey], [true, fixedKey("start", call.system)]);
});
