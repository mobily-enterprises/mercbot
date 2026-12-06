import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { REASONING, chatModel } from "@jskit-ai/agent/server";
import { generateText } from "ai";
import { createMeter, createMeteredFetch } from "../../packages/account/src/server/meter.js";
import { generateReply, instructionsFor } from "../../packages/bots/src/server/botAgent.js";
import { buildTools, sharedStartTools } from "../../packages/bots/src/server/botTools.js";
import { createWarmUps, warmUpOn } from "../../packages/bots/src/server/warmUp.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { turnDoubles } from "../support/botDoubles.mjs";
import { firstDifference, renderedParts } from "../support/deepseekTemplate.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// The owner, 6 Dec: Together's cache was warm at 15.8 minutes and cold at 20.4, so a warm-up every 10 minutes.
const TEN_MINUTES = 10 * 60 * 1000;

// Keeping the shared start warm (D-274): each provider bots' replies run on gets a one-token call with the start every
// home's bots share, built by the same code as a reply's, recorded for no home as a warm-up, every 10 minutes unless
// real work that sent that start warmed it (a bot's reply, the Builder's aside, recorded as `sharedStart`), the slow AI
// on its bots' own route (background work, Flex), only where the configuration turns it on and AI_WARMUP isn't off, and never to a provider outside
// staging and production. The providers here are the stand-in model (D-83); the clock is the test's.

let standIn;
before(async () => {
  standIn = await startStandInModel();
});
after(() => standIn?.stop());

const ON = Object.freeze({ aiWarmUp: { enabled: true } });
const SET_UP = Object.freeze({ AI_PREMIUM_PROVIDER: "together", AI_ECONOMY_PROVIDER: "deepinfra" });
const AT = new Date("2026-12-06T10:00:00.000Z");

/** The bots' collaborators with nothing set up (botDoubles.mjs), as a reply's tools and the shared start are built. */
const collaborators = () => turnDoubles({ seat: { id: "0" } });
const sharedStart = () => ({ instructions: instructionsFor({ isBuilder: false }), tools: sharedStartTools(collaborators()) });

/**
 * Warm-ups with a recorder that keeps what each call was opened for, a ledger that says when real work last warmed a
 * kind (`lastCall`) and grants each claim unless `granted` is false (another server's turn), and a log that keeps its lines.
 */
function warmUps({ env = {}, config = ON, lastCall = null, granted = true, now = () => AT } = {}) {
  const opened = [];
  const claims = [];
  const asked = [];
  const lines = [];
  const recorder = { open: async (call) => (opened.push(call), { id: String(opened.length) }), finish: async () => {} };
  const meter = {
    ...createMeter({ recorder }),
    warmUps: {
      lastCallAt: async (query) => (asked.push(query), lastCall),
      claim: async (claim) => (claims.push(claim), granted)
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

/** A provider's answer to any request: a short reply. */
const answered = () => Response.json({ id: "1", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, message: { role: "assistant", content: "Done." }, finish_reason: "stop" }] });

/** A model whose requests go to `send`, as a provider's would. */
const modelSending = (send) => chatModel({ apiKey: "stand-in", model: "deepseek-ai/DeepSeek-V4.1-Flash", baseURL: "https://provider.invalid/v1", fetch: send });

/** A bot's reply in its own chat, as generateReply makes it with `languageModel`, the Builder's when `isBuilder`. */
function reply(languageModel, { isBuilder = false } = {}) {
  const { tools } = buildTools(turnDoubles({ seat: SEAT, isBuilder, leadsChat: true, goalOperations: {}, inbox: async () => [], files: { shell: { available: () => true } } }));
  return generateReply({ ...SEAT, isBuilder, template: null, knowledge: null, app: null }, ASKED, tools, "It's now 10:00.", "", { languageModel, reasoning: REASONING.on });
}

/** A bot's reply in its own chat, as its provider gets it (sharedStart.test.js): its request body. */
async function replyBody() {
  const bodies = [];
  await reply(modelSending(async (_url, init) => (bodies.push(JSON.parse(init.body)), answered())));
  return bodies[0];
}

/**
 * What the meter's recorder is told of each call `work` makes on a fast-AI chat model, metered as a reply's are, inside
 * a bot's tracked work: its work, and whether it sent the shared start.
 */
async function recordedCalls(work) {
  const opened = [];
  const recorder = { open: async (call) => (opened.push(call), { id: String(opened.length) }), finish: async () => {} };
  const meter = createMeter({ recorder });
  const languageModel = modelSending(createMeteredFetch({}, "together", { kind: "premium", purpose: "chat" }, async () => answered()));
  await meter.track({ workspaceId: "11", userId: "12", botId: "13" }, () => work(languageModel));
  return opened.map(({ work: recordedWork, sharedStart }) => ({ work: recordedWork, sharedStart }));
}

test("a warm-up sends each provider bots' replies run on one call: the start a reply sends, and one token", async () => {
  const from = standIn.requests.length;
  const { run, opened } = warmUps();
  assert.deepEqual(await run.runOnce(), [
    { kind: "premium", provider: "together", done: "sent" },
    { kind: "economy", provider: "deepinfra", done: "sent" }
  ]);
  const sent = requestsSince(from).sort((a, b) => a.kind.localeCompare(b.kind)).reverse();
  assert.deepEqual(sent.map(({ kind, body }) => [kind, body.model, body.max_tokens, body.reasoning_effort]), [
    ["premium", "deepseek-ai/DeepSeek-V4.1-Flash", 1, "high"],
    ["economy", "deepseek-ai/DeepSeek-V4.1-Flash", 1, "high"]
  ], "one call to each and no other, asking for one token at a reply's reasoning");
  // Rendered as DeepSeek's chat template orders it, a warm-up starts as a reply does, to its last tool: the tools every
  // home's bots have, then a reply's own (a person's turn's planning first).
  const reply = await replyBody();
  for (const { kind, body } of sent) {
    assert.deepEqual(body.tools, reply.tools.slice(0, body.tools.length), `${kind}: the tools a reply starts with, word for word`);
    assert.equal(reply.tools[body.tools.length].function.name, "keepNotes", `${kind}: all of them, to a reply's own`);
    const parts = renderedParts(body);
    const lastTool = parts.slice(0, parts.findIndex((part) => part.label === `tool ${body.tools.at(-1).function.name}`) + 1).map((part) => part.text).join("").length;
    const difference = firstDifference(body, reply);
    assert.ok(difference.shared >= lastTool, `${kind}: the shared start, but the warm-up's ${difference.left} and the reply's ${difference.right} differ at ${difference.shared}`);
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

test("the Builder's reply, at its own reasoning, isn't recorded as sending the shared start", async () => {
  assert.deepEqual(await recordedCalls((model) => reply(model, { isBuilder: true })), [{ work: "chat", sharedStart: undefined }]);
});

test("a call a bot's work makes beside its reply, on the same model, isn't recorded as sending the shared start", async () => {
  const calls = await recordedCalls(async (model) => {
    await reply(model);
    await generateText({ model, prompt: "Say how the reply is going, in a few words." });
  });
  assert.deepEqual(calls, [{ work: "chat", sharedStart: true }, { work: "chat", sharedStart: undefined }]);
});

test("a warm-up is skipped where real work warmed its provider within the last 10 minutes", async () => {
  const from = standIn.requests.length;
  const { run, asked } = warmUps({ lastCall: new Date(AT.getTime() - TEN_MINUTES + 1000) });
  assert.deepEqual((await run.runOnce()).map(({ done }) => done), ["warm", "warm"]);
  assert.deepEqual(asked, [
    { kind: "premium", since: new Date(AT.getTime() - TEN_MINUTES) },
    { kind: "economy", since: new Date(AT.getTime() - TEN_MINUTES) }
  ], "asked for real work since 10 minutes before");
  assert.equal(standIn.requests.length, from, "nothing sent");
});

test("a warm-up another server has claimed is left to it: nothing is sent", async () => {
  const from = standIn.requests.length;
  const { run, opened, claims } = warmUps({ granted: false });
  assert.deepEqual(await run.runOnce(), [
    { kind: "premium", provider: "together", done: "claimed" },
    { kind: "economy", provider: "deepinfra", done: "claimed" }
  ]);
  assert.deepEqual(claims, [
    { provider: "together", at: AT, claimFor: TEN_MINUTES - 60 * 1000 },
    { provider: "deepinfra", at: AT, claimFor: TEN_MINUTES - 60 * 1000 }
  ], "each provider's claim, held a minute less than the interval");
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

test("warm-ups run every 10 minutes once started, and stop", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  const { run, asked } = warmUps({ lastCall: AT });
  run.start();
  context.mock.timers.tick(TEN_MINUTES - 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked.length, 0, "nothing before 10 minutes");
  context.mock.timers.tick(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked.length, 2, "each provider at 10 minutes");
  run.stop();
  context.mock.timers.tick(TEN_MINUTES);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked.length, 2, "and nothing once stopped");
});
