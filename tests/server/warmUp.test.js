import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { REASONING, chatModel } from "@jskit-ai/agent/server";
import { generateText } from "ai";
import { createMeter, createMeteredFetch } from "../../packages/account/src/server/meter.js";
import { SHARED_STARTS, generateReply, instructionsFor, toolPrints } from "../../packages/bots/src/server/botAgent.js";
import { buildTools, sharedStartTools } from "../../packages/bots/src/server/botTools.js";
import { botNotesToolsFor } from "../../packages/bots/src/server/botNotes.js";
import { commonKnowledgeToolsFor } from "../../packages/bots/src/server/commonKnowledge.js";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { roomsMemoryToolsFor } from "../../packages/bots/src/server/roomsMemoryTools.js";
import { createWarmUps, warmUpOn } from "../../packages/bots/src/server/warmUp.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { turnDoubles } from "../support/botDoubles.mjs";
import { firstDifference, renderedParts } from "../support/deepseekTemplate.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Keeping the shared start warm (D-274): each provider bots' replies run on gets a one-token call with the whole start
// its work's turns send (a person's reply's for the fast AI, a routine's run's for the slow one), built by the same code
// as theirs, recorded for no home as a warm-up, once the latest call that sent that start, real or warm-up, is over 9
// minutes old, checked every minute; the slow AI on its bots' own route (background work, Flex), only where the
// configuration turns it on and AI_WARMUP isn't off, and never to a provider outside staging and production. The
// providers here are the stand-in model (D-83); the clock is the test's.

let standIn;
before(async () => {
  standIn = await startStandInModel();
});
after(() => standIn?.stop());

const ON = Object.freeze({ aiWarmUp: { enabled: true } });
const SET_UP = Object.freeze({ AI_PREMIUM_PROVIDER: "together", AI_ECONOMY_PROVIDER: "deepinfra" });
const AT = new Date("2026-12-06T10:00:00.000Z");

/**
 * The bots' collaborators with nothing set up (botDoubles.mjs) but the command line, as a reply's tools and the shared
 * start are built.
 */
const SHELL = Object.freeze({ shell: { available: () => true } });
const collaborators = () => ({ ...turnDoubles({ seat: { id: "0" }, files: SHELL }), roomsMemory: { limits: ROOMS_MEMORY_LIMITS } });
const sharedStart = (work) => ({ instructions: instructionsFor({ isBuilder: false }), tools: sharedStartTools(collaborators(), work) });

/**
 * Warm-ups with a recorder that keeps what each call was opened for, a ledger that says when real work last warmed a
 * kind (`lastCall`) and grants each claim unless `granted` is false (another server's turn), and a log that keeps its lines.
 */
function warmUps({ env = {}, config = ON, lastCall = null, granted = true, now = () => AT, lastCallAt = null, claim = null } = {}) {
  const opened = [];
  const claims = [];
  const asked = [];
  const lines = [];
  const recorder = { open: async (call) => (opened.push(call), { id: String(opened.length) }), finish: async () => {} };
  const meter = {
    ...createMeter({ recorder }),
    warmUps: {
      // As the ledger answers: the latest call since the moment asked, or none.
      lastCallAt: async (query) => (asked.push(query), lastCallAt ? lastCallAt(query) : (lastCall && lastCall >= query.since ? lastCall : null)),
      claim: async (asking) => (claims.push(asking), claim ? claim(asking) : granted)
    }
  };
  const log = { info: (fields, message) => lines.push(message), warn: (fields, message) => lines.push(message) };
  const settings = testServerEnv({ APP_ENV: "test", MERCBOT_TEST_AI_URL: standIn.url, ...SET_UP, ...env });
  return { run: createWarmUps({ env: settings, config, meter, sharedStart, log, now }), opened, asked, claims, lines };
}

/** The stand-in's requests since `from`, by the kind of AI they were for. */
const requestsSince = (from) => standIn.requests.slice(from).map(({ kind, ...body }) => ({ kind, body }));

const SEAT = Object.freeze({ id: "13", workspace_id: "11", name: "Inkwell", made_by: "12", additions: "", user_id: "12", chat_id: "14", chat_bot_id: "140", chat: { id: "14", kind: "private" } });
const ASKED = Object.freeze([{ id: "1", kind: "text", role: "user", authorUserId: "12", body: { text: "Hello", authorName: "Ottavia" } }]);

/** A provider's answer to any request: a short reply, or `content` (empty: a reply that ended with nothing written). */
const answered = (content = "Done.") =>
  Response.json({ id: "1", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] });

/** A model whose requests go to `send`, as a provider's would. */
const modelSending = (send) => chatModel({ apiKey: "stand-in", model: "deepseek-ai/DeepSeek-V4.1-Flash-1214", baseURL: "https://provider.invalid/v1", fetch: send });

/** The bot's notes' tools (D-305), as a person's turn, a routine's run and an app's task have them. */
const notesTools = () => botNotesToolsFor({ records: {}, seat: SEAT, turn: { notes: true, person: null }, call: {}, home: () => ({}), withoutSecrets: async (text) => text });

/**
 * A bot's tools in its own chat, which it leads, with its rooms memory as a turn reads it (roomsMemoryToolsFor,
 * commonKnowledgeToolsFor): a person's own turn's, or a routine's run's when `routineRun`.
 */
function botTools({ isBuilder = false, routineRun = false } = {}) {
  const theirOwn = !routineRun;
  return buildTools(turnDoubles({
    seat: SEAT,
    isBuilder,
    leadsChat: true,
    routineRun,
    routine: routineRun ? { id: "15", runId: "16" } : null,
    goalOperations: theirOwn ? {} : null,
    inbox: theirOwn ? async () => [] : null,
    files: SHELL,
    roomsMemoryTools: roomsMemoryToolsFor({ records: {}, roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, seat: SEAT, turn: { remembers: theirOwn, tells: theirOwn, timeZone: "Europe/Rome" }, call: {} }),
    commonKnowledgeTools: commonKnowledgeToolsFor({ turn: { tells: theirOwn, home: "Rossi family" }, withoutSecrets: async (text) => text }),
    botNotesTools: notesTools()
  })).tools;
}

/**
 * A bot's reply in its own chat, as generateReply makes it with `languageModel`, the Builder's when `isBuilder`, a
 * routine's run when `routineRun`.
 */
function reply(languageModel, { isBuilder = false, routineRun = false, tools = botTools({ isBuilder, routineRun }) } = {}) {
  return generateReply({ ...SEAT, isBuilder, template: null, knowledge: null, app: null }, ASKED, tools, "It's now 10:00.", "", { languageModel, reasoning: REASONING.on });
}

/** A bot's reply in its own chat, a routine's run when `routineRun`, as its provider gets it (sharedStart.test.js): its request body. */
async function replyBody({ routineRun = false } = {}) {
  const bodies = [];
  await reply(modelSending(async (_url, init) => (bodies.push(JSON.parse(init.body)), answered())), { routineRun });
  return bodies[0];
}

/** Where a body's messages begin in its rendered prompt: its start is everything before. */
function messagesStart(body) {
  let at = 0;
  for (const part of renderedParts(body)) {
    if (part.label.startsWith("message ")) return at;
    at += part.text.length;
  }
  return at;
}

/**
 * What the meter's recorder is told of each call `work` makes on a fast-AI chat model, metered as a reply's are, inside
 * a bot's tracked work: its work, and whether it sent the shared start.
 */
async function recordedCalls(work, answer = answered, route = "chat") {
  const opened = [];
  const recorder = { open: async (call) => (opened.push(call), { id: String(opened.length) }), finish: async () => {} };
  const meter = createMeter({ recorder });
  const languageModel = modelSending(createMeteredFetch({}, "together", { kind: "premium", purpose: "chat" }, async () => answer()));
  await meter.track({ workspaceId: "11", userId: "12", botId: "13", work: route }, () => work(languageModel));
  return opened.map(({ work: recordedWork, sharedStart }) => ({ work: recordedWork, sharedStart }));
}

test("a warm-up sends each provider bots' replies run on one call: the whole start its turns send, and one token", async () => {
  const from = standIn.requests.length;
  const { run, opened } = warmUps();
  assert.deepEqual(await run.runOnce(), [
    { kind: "premium", provider: "together", done: "sent" },
    { kind: "economy", provider: "deepinfra", done: "sent" }
  ]);
  const sent = requestsSince(from).sort((a, b) => a.kind.localeCompare(b.kind)).reverse();
  assert.deepEqual(sent.map(({ kind, body }) => [kind, body.model, body.max_tokens, body.reasoning_effort]), [
    ["premium", "deepseek-ai/DeepSeek-V4.1-Flash-1214", 1, "high"],
    ["economy", "deepseek-ai/DeepSeek-V4.1-Flash-1214", 1, "high"]
  ], "one call to each and no other, asking for one token at a reply's reasoning");
  // Rendered as DeepSeek's chat template orders it, a warm-up's start is the whole start of the turns its provider's
  // work runs, to their messages: the fast AI's, a person's own turn in their chat with the bot; the slow AI's, a
  // routine's run there.
  const real = { premium: await replyBody(), economy: await replyBody({ routineRun: true }) };
  assert.deepEqual(real.economy.tools.map((tool) => tool.function.name).filter((name) => ["nothingNew", "keepNotes", "recall"].includes(name)), ["nothingNew"], "a routine's run has its own tools, and not a person's turn's");
  for (const { kind, body } of sent) {
    assert.deepEqual(body.tools, real[kind].tools, `${kind}: every tool the turn offers, word for word, in its order`);
    const difference = firstDifference(body, real[kind]);
    const start = messagesStart(body);
    assert.ok(difference.shared >= start, `${kind}: the turn's start, but the warm-up's ${difference.left} and the turn's ${difference.right} differ at ${difference.shared}`);
    assert.equal(start, messagesStart(real[kind]), `${kind}: the whole of the turn's start`);
  }
  // Recorded for no home, person or bot: the install's own, as a warm-up of its kind and provider.
  const byKind = (a, b) => b.kind.localeCompare(a.kind);
  assert.deepEqual(opened.map(({ workspaceId, userId, botId, work, kind, provider, sharedStart }) => ({ workspaceId, userId, botId, work, kind, provider, sharedStart })).sort(byKind), [
    { workspaceId: undefined, userId: undefined, botId: undefined, work: "warm_up", kind: "premium", provider: "together", sharedStart: true },
    { workspaceId: undefined, userId: undefined, botId: undefined, work: "warm_up", kind: "economy", provider: "deepinfra", sharedStart: true }
  ]);
});

test("the slow AI's warm-up goes on its bots' own route, background work at DeepInfra's Flex; the fast AI's as a chat reply", async () => {
  const from = standIn.requests.length;
  await warmUps().run.runOnce();
  const sent = requestsSince(from).map(({ kind, body }) => [kind, body.service_tier ?? "standard"]);
  assert.deepEqual(sent.sort(([a], [b]) => a.localeCompare(b)), [["economy", "flex"], ["premium", "standard"]]);
});

test("a bot's reply is recorded as sending the shared start", async () => {
  assert.deepEqual(await recordedCalls((model) => reply(model)), [{ work: "chat", sharedStart: true }]);
});

test("the Builder's reply is recorded as sending the shared start, asking the same reasoning as every bot's", async () => {
  assert.deepEqual(await recordedCalls((model) => reply(model, { isBuilder: true })), [{ work: "chat", sharedStart: true }]);
  const efforts = [];
  for (const isBuilder of [true, false]) {
    await reply(modelSending(async (_url, init) => (efforts.push(JSON.parse(init.body).reasoning_effort), answered())), { isBuilder });
  }
  assert.deepEqual(efforts, ["high", "high"]);
});

/** A turn's tools with the tools each route's warm-up sends first, as the model is shown them, as botTurns.js turnTools gives them. */
function withStarts(tools) {
  const starts = { chat: toolPrints(sharedStart("chat").tools), background: toolPrints(sharedStart("background").tools) };
  return Object.defineProperty(tools, SHARED_STARTS, { value: starts });
}

test("a reply is recorded as sending the shared start only when it begins with its route's whole warm-up start", async () => {
  // The owner, 7 Dec: a warm-up is held back only by a call that sent what it warms. A person's turn and a routine's run
  // send their route's warm-up's start; an app's task (fast AI) and a goal round (slow AI) share only its beginning.
  const appTask = () => withStarts(buildTools(turnDoubles({ seat: SEAT, leadsChat: true, appsVia: { kind: "task" }, files: SHELL,
    roomsMemoryTools: roomsMemoryToolsFor({ records: {}, roomsMemory: { limits: ROOMS_MEMORY_LIMITS }, seat: SEAT, turn: { remembers: true, tells: false, timeZone: "Europe/Rome" }, call: {} }),
    commonKnowledgeTools: commonKnowledgeToolsFor({ turn: { tells: false, home: "" }, withoutSecrets: async (text) => text }),
    botNotesTools: notesTools() })).tools);
  const recorded = async (tools, route) => (await recordedCalls((model) => reply(model, { tools }), answered, route))[0].sharedStart;
  assert.deepEqual(
    [
      await recorded(withStarts(botTools()), "chat"),
      await recorded(withStarts(botTools({ routineRun: true })), "background"),
      await recorded(appTask(), "chat"),
      await recorded(withStarts(botTools()), "background")
    ],
    [true, true, undefined, undefined]
  );
});

test("a reply without tools, as the report after an approval is, isn't recorded as sending the shared start", async () => {
  assert.deepEqual(await recordedCalls((model) => reply(model, { tools: {} })), [{ work: "chat", sharedStart: undefined }]);
});

test("the closing account of a reply that ended with nothing written isn't recorded as sending the shared start", async () => {
  // The engine's account (jskit's runLoop sumUp) goes on the reply's model, with a system text of its own.
  const calls = await recordedCalls((model) => reply(model), () => answered(""));
  assert.deepEqual(calls, [{ work: "chat", sharedStart: true }, { work: "chat", sharedStart: undefined }]);
});

test("a call a bot's work makes beside its reply, on the same model, isn't recorded as sending the shared start", async () => {
  const calls = await recordedCalls(async (model) => {
    await reply(model);
    await generateText({ model, prompt: "Say how the reply is going, in a few words." });
  });
  assert.deepEqual(calls, [{ work: "chat", sharedStart: true }, { work: "chat", sharedStart: undefined }]);
});

// The owner, 7 Dec: the gap since the last call that sent the shared start, a real one or a warm-up, is never more than
// 10 minutes (Together's cache was cold 18 minutes after a real call, when a warm-up on a fixed clock skipped).
const NINE_MINUTES = 9 * 60 * 1000;

test("a warm-up is due once the latest call that sent the shared start, real or warm-up, is over 9 minutes old, so the gap never passes 10", async () => {
  const from = standIn.requests.length;
  const { run, asked } = warmUps({ lastCall: new Date(AT.getTime() - NINE_MINUTES - 1000) });
  assert.deepEqual((await run.runOnce()).map(({ done }) => done), ["sent", "sent"]);
  assert.deepEqual(asked, [
    { kind: "premium", since: new Date(AT.getTime() - NINE_MINUTES) },
    { kind: "economy", since: new Date(AT.getTime() - NINE_MINUTES) }
  ], "asked for a call that sent the shared start since 9 minutes before");
  assert.equal(standIn.requests.length - from, 2, "one warm-up each");
});

test("a call that sent the shared start within the last 9 minutes holds the warm-up back", async () => {
  const from = standIn.requests.length;
  const { run } = warmUps({ lastCall: new Date(AT.getTime() - NINE_MINUTES + 1000) });
  assert.deepEqual((await run.runOnce()).map(({ done }) => done), ["warm", "warm"]);
  assert.equal(standIn.requests.length, from, "nothing sent");
});

/**
 * Checks once a minute for `minutes`, on a clock the test moves, with a ledger that knows the real calls (`real`, minutes
 * from the start) and each warm-up sent: the minutes at which the fast AI was warmed.
 */
async function warmedOver(minutes, { real = [] } = {}) {
  let clock = AT.getTime();
  const warmedAt = [];
  const latest = () => Math.max(-Infinity, ...real.map((minute) => AT.getTime() + minute * 60 * 1000), ...warmedAt.map((minute) => AT.getTime() + minute * 60 * 1000));
  const { run } = warmUps({
    now: () => new Date(clock),
    lastCallAt: ({ kind, since }) => (kind === "premium" && latest() >= since.getTime() && latest() <= clock ? new Date(latest()) : null)
  });
  for (let minute = 0; minute <= minutes; minute += 1) {
    clock = AT.getTime() + minute * 60 * 1000;
    const done = await run.runOnce();
    if (done.find((entry) => entry.kind === "premium")?.done === "sent") warmedAt.push(minute);
  }
  return warmedAt;
}

test("a real call at T has the start warmed again by T+10, never T+20", async () => {
  const warmed = await warmedOver(25, { real: [0] });
  assert.deepEqual(warmed, [10, 20], "at the first check over 9 minutes after the real call, then after each warm-up");
});

test("with no calls at all, the start is warmed at once and then never more than 10 minutes apart", async () => {
  const warmed = await warmedOver(30);
  assert.deepEqual(warmed, [0, 10, 20, 30]);
});

test("two servers checking at the same minute send one warm-up between them: its claim is one server's", async () => {
  const from = standIn.requests.length;
  const held = new Map();
  // The claim every server shares (warmUpLedger.js claim, usage_jobs): one holder per provider while it holds.
  const claim = ({ provider, at, claimFor }) => {
    const until = held.get(provider);
    if (until && until > at.getTime()) return false;
    held.set(provider, at.getTime() + claimFor);
    return true;
  };
  const [one, two] = [warmUps({ claim }), warmUps({ claim })];
  const [first, second] = await Promise.all([one.run.runOnce(), two.run.runOnce()]);
  assert.deepEqual([...first, ...second].map(({ done }) => done).sort(), ["claimed", "claimed", "sent", "sent"]);
  assert.equal(standIn.requests.length - from, 2, "one warm-up for each provider");
});

test("a warm-up another server has claimed is left to it: nothing is sent", async () => {
  const from = standIn.requests.length;
  const { run, opened, claims } = warmUps({ granted: false });
  assert.deepEqual(await run.runOnce(), [
    { kind: "premium", provider: "together", done: "claimed" },
    { kind: "economy", provider: "deepinfra", done: "claimed" }
  ]);
  assert.deepEqual(claims, [
    { provider: "together", at: AT, claimFor: NINE_MINUTES - 60 * 1000 },
    { provider: "deepinfra", at: AT, claimFor: NINE_MINUTES - 60 * 1000 }
  ], "each provider's claim, held a minute less than the next warm-up is due, so the next window is free");
  assert.deepEqual([standIn.requests.length - from, opened.length], [0, 0], "nothing sent or recorded");
});

test("warm-ups are off unless the configuration turns them on, and AI_WARMUP=off turns them off", async () => {
  const from = standIn.requests.length;
  assert.equal(warmUpOn({}, { aiWarmUp: { enabled: false } }), false, "Mercbot's own configuration");
  assert.equal(warmUpOn({}, null), false, "no configuration");
  assert.equal(warmUpOn({ AI_WARMUP: "off" }, ON), false, "turned off by the setting");
  assert.equal(warmUpOn({ AI_WARMUP: "OFF " }, ON), false, "in any case");
  assert.equal(warmUpOn({}, ON), true, "turned on");
  assert.deepEqual(await warmUps({ env: { AI_WARMUP: "off" } }).run.runOnce(), []);
  assert.deepEqual(await warmUps({ config: { aiWarmUp: { enabled: false } } }).run.runOnce(), []);
  assert.equal(standIn.requests.length, from, "nothing sent");
});

test("in development and test a warm-up reaches no provider: it logs what it would send", async (context) => {
  const network = context.mock.method(globalThis, "fetch", async () => {
    throw new Error("A warm-up reached the network.");
  });
  for (const appEnv of ["development", "test"]) {
    const { run, lines, asked } = warmUps({ env: { APP_ENV: appEnv, MERCBOT_TEST_AI_URL: "", AI_PREMIUM_API_KEY: "key", AI_ECONOMY_API_KEY: "key" } });
    assert.deepEqual((await run.runOnce()).map(({ provider, done }) => [provider, done]), [["together", "logged"], ["deepinfra", "logged"]]);
    const label = appEnv === "test" ? "Test" : "Development";
    assert.deepEqual(lines, [
      `${label}: the warm-up of Together AI's prompt cache was logged, not sent: only staging and production call an AI provider for it.`,
      `${label}: the warm-up of DeepInfra's prompt cache was logged, not sent: only staging and production call an AI provider for it.`
    ]);
    assert.deepEqual(asked, [], `${appEnv}: nothing read either`);
  }
  assert.equal(network.mock.callCount(), 0, "no request went out");
});

test("warm-ups are checked every minute once started, and stop", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const { run, asked } = warmUps({ lastCall: AT });
  run.start();
  context.mock.timers.tick(60 * 1000 - 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked.length, 0, "nothing before a minute");
  context.mock.timers.tick(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked.length, 2, "each provider checked at a minute");
  run.stop();
  context.mock.timers.tick(10 * 60 * 1000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked.length, 2, "and nothing once stopped");
});
