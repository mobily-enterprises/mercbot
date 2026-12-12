import assert from "node:assert/strict";
import { test } from "node:test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { createAppAiWork } from "../../packages/bots/src/server/appAiWork.js";
import { answerAsBot } from "../../packages/bots/src/server/botWriting.js";
import { createChatModel } from "../../packages/bots/src/server/model.js";
import { writeScriptRound } from "../../packages/bots/src/server/scriptWriter.js";
import { CHAT_ONLY, TONES, TONE_TEXTS, toneLine, turnTone } from "../../packages/homes/src/shared/tones.js";
import { testServerEnv } from "../support/testEnv.mjs";
import { installFetch } from "../support/routeFetch.mjs";

// A tone shapes a bot's chat replies only (D-276): each level's fixed text says that what it writes that is kept or
// sent stays plain; a chat inside an app is never more playful than Neutral; and what isn't a chat reply (an app's
// batch, the script writer, a one-shot answer in a bot's voice) carries no tone at all, whatever the bot's or its
// home's. The providers are a stand-in fetch that keeps each request body, as fixedStarts.test.js has them.

const ENV = testServerEnv({
  AI_PREMIUM_PROVIDER: "together",
  AI_PREMIUM_API_KEY: "stand-in-key",
  AI_ECONOMY_PROVIDER: "deepinfra",
  AI_ECONOMY_API_KEY: "stand-in-key"
});

const RULE =
  "This is for your chat replies only: anything you write that is kept or sent (app records, files, pages, documents, " +
  "emails, messages to other people, drafts, cards) stays plain unless the person asks for a style.";

/**
 * The bots' model on a stand-in provider answering `answer` to every call from now on in the test of `context`; `sent`
 * keeps each request body.
 */
function provider(context, answer) {
  const sent = [];
  const answering = async (_input, init) => {
    sent.push(JSON.parse(init.body));
    return Response.json({
      id: `stand-in-${sent.length}`,
      object: "chat.completion",
      created: 1,
      model: "stand-in",
      choices: [{ index: 0, message: { role: "assistant", content: answer }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
    });
  };
  // A second provider in the same test answers through the one stand-in, which node:test takes away at its end.
  installFetch(context, answering);
  const recorder = { open: async () => ({ id: "1" }), finish: async () => {} };
  return { model: createChatModel(ENV), meter: { ...createMeter({ recorder }), pausedMessage: async () => null }, sent };
}

/** That no request body has any tone's text in it, nor the line saying a tone is for chats. */
function assertNoTone(sent, what) {
  assert.ok(sent.length > 0, `${what} asked the AI`);
  for (const body of sent) {
    const words = JSON.stringify(body);
    assert.ok(!words.includes("Your tone"), `${what} has no tone line`);
    assert.ok(!words.includes(CHAT_ONLY), `${what} has no tone's text`);
  }
}

test("every tone's fixed text ends with the sentence that a tone is for chat replies only", () => {
  assert.equal(CHAT_ONLY, RULE);
  assert.deepEqual(TONES.map((tone) => TONE_TEXTS[tone].endsWith(` ${RULE}`)), [true, true, true, true, true]);
  assert.deepEqual(
    TONES.map((tone) => TONE_TEXTS[tone].slice(0, -RULE.length - 1)),
    [
      "Serious: be businesslike and to the point. Joking isn't welcome here, so don't joke, tease or use emojis.",
      "Serious but balanced: stay serious and focused, in a warm way, never stiff; when someone jokes, don't scold them, just carry on.",
      "Neutral: neither serious nor silly. Be plain and friendly, and take a joke or a serious word in the same easy way.",
      "Slightly playful: be friendly and light, with the occasional joke where it fits; an emoji now and then is fine.",
      "Very playful: have fun, be silly and joke, emojis welcome, but not in every reply, and never at the cost of getting things right."
    ]
  );
  assert.equal(toneLine("neutral"), `- Your tone: ${TONE_TEXTS.neutral}`);
});

test("a bot follows its own tone, else its home's, else Neutral", () => {
  assert.equal(turnTone({}), "neutral");
  assert.equal(turnTone({ homeTone: "playful" }), "playful");
  assert.equal(turnTone({ homeTone: "playful", botTone: "serious" }), "serious");
  assert.equal(turnTone({ homeTone: "playful", botTone: null }), "playful");
});

test("a chat inside an app is never more playful than Neutral; Serious and Serious but balanced keep their own there", () => {
  assert.deepEqual(TONES.map((tone) => turnTone({ homeTone: tone, inApp: true })), ["serious", "balanced", "neutral", "neutral", "neutral"]);
  assert.equal(turnTone({ homeTone: "serious", botTone: "very_playful", inApp: true }), "neutral");
  assert.equal(turnTone({ homeTone: "very_playful", botTone: "balanced", inApp: true }), "balanced");
});

test("an app's batch for a bot with its own tone, in a Very playful home, carries no tone", async (context) => {
  const stand = provider(context, "URGENT");
  const bot = { id: "5", name: "Chef", additions: "Be brief.", tone: "very_playful" };
  const work = createAppAiWork({
    model: stand.model,
    meter: stand.meter,
    records: { bots: { get: async () => bot } },
    apps: { gate: { update: async () => {} }, jobs: { saveSteps: async () => {}, fail: async (_job, error) => assert.fail(error) } },
    files: { media: {} },
    env: ENV,
    systemContext: () => ({ forWorkspace: (home, { actorId }) => ({ home, onBehalfOf: { id: actorId } }) })
  });
  await work.run({
    id: "71", kind: "ai_batch", workspaceId: "1", userId: "12", botId: "5", appId: "a1", prompt: "Is it urgent? URGENT or NOT.",
    steps: [{ table: "emails", id: "1", text: "Server down!", into: "verdict", done: false }]
  });
  assertNoTone(stand.sent, "an app's batch");
});

test("the script writer and a one-shot answer in a bot's voice carry no tone", async (context) => {
  const writer = provider(context, JSON.stringify({ summary: "Counts", code: "function main() { return 1 }", tests: [] }));
  await writer.meter.track({ userId: "7", workspaceId: "1", work: "build" }, () => writeScriptRound(writer.model, "Count the notes.", writer.meter));
  assertNoTone(writer.sent, "the script writer");
  const voice = provider(context, "A bot that plans meals.");
  const chef = { id: "5", name: "Chef", tone: "very_playful", template: { tag: "meals", instructions: "You plan meals." } };
  await voice.meter.track({ userId: "7", workspaceId: "1" }, () => answerAsBot(voice.model, chef, "What do you do?"));
  assertNoTone(voice.sent, "a one-shot answer in a bot's voice");
});
