import assert from "node:assert/strict";
import test from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { generateReply, instructionsFor, wholeInstructions } from "../../packages/bots/src/server/botAgent.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { seatOf } from "../../packages/bots/src/server/chatSeats.js";
import { commonKnowledgeToolsFor } from "../../packages/bots/src/server/commonKnowledge.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { roomsMemoryToolsFor } from "../../packages/bots/src/server/roomsMemoryTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// What a bot is told before a chat is the same in every chat it's in (R5): Mercbot's rules, then its template, name,
// additions and Knowledge (Mercbot's notes on it, D-274), never the chat's name, people or asker, nor the page's time zone,
// which the Current state note carries. So the start of every prompt of one bot stays the same, and cached, across
// chats. No model is called.

const ADA = Object.freeze({
  id: "7",
  workspace_id: "3",
  name: "Ada",
  made_by: "1",
  additions: "Always answer in British English.",
  description: "Plans the family's meals."
});

/** The bot a reply hands the model (botReplies.js): its seat in a chat, with what the turn's tools found for it. */
const replyBot = (seat) => ({
  ...seat,
  isBuilder: false,
  template: { tag: "Chef", instructions: "Plan meals for the week.", skills: [{ name: "Shopping list", description: "Turn a plan into a list." }] },
  additions: seat.additions || "",
  knowledge: { inMind: [{ id: "1", title: "Hours", text: "The market opens at 9." }], searched: [] }
});

test("what one bot is told before a chat is byte-identical in two chats, for two people, in two time zones", () => {
  const family = { id: "11", workspace_id: "3", kind: "public", title: "Family dinners", time_zone: "Europe/Rome" };
  const party = { id: "12", workspace_id: "3", kind: "private", title: "Surprise party for Carla", time_zone: "Australia/Perth" };
  const inFamily = wholeInstructions(replyBot(seatOf(ADA, family, { id: "880021", job_notes: "Anna's notes" }, "1")));
  const inParty = wholeInstructions(replyBot(seatOf(ADA, party, { id: "880022", waiting_task: "Ben's errand" }, "2")));
  assert.equal(inFamily, inParty, "the same words, byte for byte");
  for (const own of ["Family dinners", "Surprise party", "Europe/Rome", "Australia/Perth", "Anna's notes", "Ben's errand", "880021", "880022"]) {
    assert.ok(!inFamily.includes(own), `nothing of a chat, its seat or its person: ${own}`);
  }
  assert.ok(inFamily.includes("Always answer in British English.") && inFamily.includes("Plan meals for the week."), "the bot's own words are there");
  assert.ok(inFamily.includes("The market opens at 9."), "and what it knows");
});

test("the memory's manners are in the instructions, the same in every chat; what a bot remembers is not", () => {
  const family = { id: "11", workspace_id: "3", kind: "public", title: "Family dinners", time_zone: "Europe/Rome" };
  const instructions = instructionsFor(replyBot(seatOf(ADA, family, { id: "880021" }, "1")));
  // D-113: recall and read_chat, where something came from, never quoting a private chat elsewhere, share_common_knowledge.
  for (const manner of ["recall", "read_chat", "where something came from", "private chat", "share_common_knowledge"]) {
    assert.ok(instructions.includes(manner), `the instructions say how to use the memory: ${manner}`);
  }
  for (const state of ["<<rooms memory>>", "Since then", "- The home's common knowledge"]) {
    assert.ok(!instructions.includes(state), `the memory itself is in the state note, never the instructions: ${state}`);
  }
});

// Every kind of chat of a bot sends the provider the same start (R5): the same instructions and the same tool
// definitions in the same order, then what is the chat kind's own. A provider prompt cache matches a prompt from its
// start, and an OpenAI-style provider renders the tool definitions right after the system text, so anything of one chat
// kind in the system text, or one chat kind's tool among the shared ones, reprices every tool after it (the Builder's
// first call in an app's chat once matched 8,064 of its 60,597 tokens: the app's part sat in the system text, before
// ~170,000 characters of tools). Each kind is rendered as generateReply sends it, its tools built as botReplies.js's
// turn builds them (botTurns.js turnTools), with the shell available; no model is called.

const MAIN_BOT = Object.freeze({ id: "13", workspace_id: "11", made_by: "12", name: "Mercbot", additions: "Call me Sam." });
const TEMPLATE = Object.freeze({ tag: "Mercbot", instructions: "Help the home with anything.", skills: [{ name: "Getting started", description: "What to set up first." }] });
const KNOWS = Object.freeze({ inMind: [{ id: "1", title: "Hours", text: "The shop opens at 9." }], searched: [] });
const APP = Object.freeze({ slug: "crm", name: "Contacts", guide: "Screens: People (people), a list of contacts.", brief: "Help them keep their contacts tidy." });
const PERSON = { remembers: true, tells: true, goalOperations: {}, inbox: async () => [] };
const ASKS = { ask: async () => ({}), handOff: async () => ({}), answer: async () => "", askBack: async () => "", answerBot: null };

// What each kind's turn passes buildTools (botReplies.js: remembers, tells, goal operations and the inbox; turnTools).
const KINDS = {
  "its own chat": { chat: { kind: "private" }, leadsChat: true, ...PERSON },
  "a person's chat with it inside an app (D-147)": { chat: { kind: "private", bot_app_id: "5" }, app: APP, leadsChat: true, ...PERSON },
  "a room it leads": { chat: { kind: "public" }, leadsChat: true, ...PERSON },
  "a room another bot leads": { chat: { kind: "public" }, leadsChat: false, ...PERSON },
  "a routine's run": { chat: { kind: "private" }, leadsChat: true, routineRun: true, routine: { id: "1" } },
  "a follow-up after another bot mentioned it (R3)": { chat: { kind: "public" }, leadsChat: false, remembers: true, tells: true, followUp: true },
  "another bot's request, in the chat (D-46)": { chat: { kind: "public" }, leadsChat: false, viaBot: true, requestTools: ASKS },
  "another bot's request, from outside the chat (O22)": { chat: { kind: "public" }, seated: null, leadsChat: false, viaBot: true, requestTools: ASKS },
  "an app's task or watch": { chat: { kind: "private", bot_app_id: "5" }, leadsChat: true, appsVia: { kind: "task" }, remembers: true },
  "a held computer's warning turn (D-153)": { chat: { kind: "private" }, leadsChat: true, ...PERSON, toolSwitches: { skip: {}, removed: ["ask_for_help"], connected: [] } }
};

/**
 * The request one kind of chat sends: the system text, each tool as the provider is given it, then the messages; with
 * `summary`, a long chat's summary of its earlier part (D-41).
 */
async function requestIn(kind, isBuilder, summary = "") {
  const { chat, seated = "15", app = null, remembers = false, tells = false, followUp = false, ...turn } = KINDS[kind];
  const seat = { ...MAIN_BOT, user_id: "12", chat_id: "14", chat_bot_id: seated, chat: { id: "14", ...chat } };
  const { tools } = buildTools(turnDoubles({
    ...turn,
    seat,
    isBuilder,
    appSlug: app?.slug ?? null,
    files: { shell: { available: () => true } },
    roomsMemoryTools: roomsMemoryToolsFor({ records: {}, roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, seat, turn: { remembers, tells, timeZone: "UTC" }, call: {} }),
    commonKnowledgeTools: commonKnowledgeToolsFor({ turn: { tells, home: "Home" }, withoutSecrets: async (text) => text })
  }));
  const sent = [];
  const languageModel = new MockLanguageModelV4({
    doGenerate: async (options) => {
      sent.push(options);
      return { content: [{ type: "text", text: "Done." }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    }
  });
  const bot = { ...seat, isBuilder, template: TEMPLATE, knowledge: KNOWS, app };
  const asked = [{ id: "1", kind: "text", role: "user", authorUserId: "12", body: { text: "Hello", authorName: "Pat" } }];
  await generateReply(bot, asked, tools, "It's now 17:00.", "", { languageModel, reasoning: {}, followUp, summary });
  const [{ prompt, tools: offered = [] }] = sent;
  return {
    system: prompt.filter((message) => message.role === "system").map((message) => message.content).join("\n\n"),
    tools: offered.map((tool) => JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.inputSchema })),
    messages: prompt.filter((message) => message.role !== "system").map((message) => JSON.stringify(message)),
    // The words of the chat's first message after Mercbot's notes on the bot (D-274), as the model reads them.
    opening: prompt.filter((message) => message.role !== "system").map((message) => message.content.map((part) => part.text).join(""))
      .find((text) => !text.startsWith("Mercbot's note on you"))
  };
}

const rendered = (request) => [request.system, ...request.tools, ...request.messages].join("\n");

for (const [who, isBuilder, shared] of [["the home's Builder", true, 104], ["another bot", false, 79]]) {
  test(`every kind of chat of ${who} starts its request with its own chat's instructions and shared tools, its own part after them`, async () => {
    const requests = Object.fromEntries(await Promise.all(Object.keys(KINDS).map(async (kind) => [kind, await requestIn(kind, isBuilder)])));
    const own = requests["its own chat"];
    // The tools offered the same, word for word, in every kind of chat; each kind's own come after them.
    const everywhere = own.tools.filter((tool) => Object.values(requests).every((request) => request.tools.includes(tool)));
    assert.equal(everywhere.length, shared, "the tools every kind of chat has");
    const start = [own.system, ...everywhere].join("\n");
    for (const [kind, request] of Object.entries(requests)) {
      assert.equal(request.system, own.system, `${kind}: the same instructions`);
      assert.deepEqual(request.tools.slice(0, shared), everywhere, `${kind}: the shared tools first, in the same order`);
      assert.ok(rendered(request).startsWith(start), `${kind}: starts with its own chat's whole shared part`);
    }
    // The app's part (D-147) is the app chat's own: after every tool, ahead of the chat, the same every turn.
    const inApp = requests["a person's chat with it inside an app (D-147)"];
    for (const part of [APP.guide, APP.brief, "inside the app \"Contacts\""]) {
      assert.ok(!inApp.system.includes(part) && !inApp.tools.some((tool) => tool.includes(part)), `not in the shared part: ${part}`);
      assert.ok(inApp.opening.includes(part), `the chat's first message says it: ${part}`);
    }
  });
}

// A long chat's summary (D-41) is that chat's own, so it comes after the instructions and the tools too: in the system
// text, it came before every tool, and a chat with one shared only the instructions with the bot's other chats.
test("a chat with a summary starts its request as one without, the instructions and every tool, the summary after them", async () => {
  const summary = "Pat planned the garden: tomatoes by the wall.";
  for (const kind of ["its own chat", "a person's chat with it inside an app (D-147)"]) {
    const [plain, summed] = [await requestIn(kind, true), await requestIn(kind, true, summary)];
    assert.equal(summed.system, plain.system, `${kind}: the same instructions`);
    assert.deepEqual(summed.tools, plain.tools, `${kind}: the same tools`);
    assert.ok(!summed.system.includes(summary), `${kind}: no summary in the system text`);
    const at = summed.messages.findIndex((message) => message.includes(summary));
    // After Mercbot's notes on the bot, its template's and its own (D-274), and an app's note.
    assert.equal(at, kind === "its own chat" ? 2 : 3, `${kind}: the summary starts the chat, after Mercbot's notes`);
    assert.deepEqual(summed.messages.slice(at + 1), plain.messages.slice(at), `${kind}: then the chat as before`);
  }
});
