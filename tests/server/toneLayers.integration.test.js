import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { TONE_TEXTS } from "../../packages/homes/src/shared/tones.js";
import { createServerWith } from "../../server.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { firstDifference, renderedParts } from "../support/deepseekTemplate.mjs";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A home's tone and a bot's own (D-276) reach the model in one line of the turn's state note, at the very end of the
// request, and nowhere else: homes on different tones, and a bot with its own, send the same instructions, tools and
// notes (D-274's layers 1–3) byte for byte, so a change costs nothing cached and applies on the next reply. A chat inside
// an app is never more playful than Neutral; every other chat, the Builder's too, follows the bot's own or the home's.
// On a real server, through the routes, on the stand-in model, which keeps every request body (as
// sharedStartAcrossHomes.integration.test.js does).
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "tone-layers-test-only-secret",
  AI_PREMIUM_PROVIDER: "together",
  AI_PREMIUM_API_KEY: "",
  AI_ECONOMY_PROVIDER: "deepinfra",
  AI_ECONOMY_API_KEY: "",
  AI_IMAGES_PROVIDER: "",
  AI_IMAGES_API_KEY: "",
  NODE_ENV: "test",
  APP_ENV: "test",
  HOST: "127.0.0.1",
  PORT: "0"
});
const REPLY_BOUND_MS = 60_000;
const LONGHAND = "blog-article-desk";
const ASKED = "Please draft a short post about our spring opening.";

let app;
let standIn;
let dataDir;
// The server's own bots, as its features made them: its background work is what a reply runs in.
const server = {};

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-tone-layers-"));
  standIn = await startStandInModel();
  const runtimeEnv = await checkCopyEnv({ ...settings, MERCBOT_TEST_AI_URL: standIn.url }, { database: process.env.DB_NAME, dataDir });
  const ServerProbe = defineProvider({
    id: "test.tone-layers.server",
    requires: { bots: "mercbot.bots" },
    setup: ({ bots }) => void Object.assign(server, { bots })
  });
  app = await createServerWith({ runtimeEnv, providers: [ServerProbe] });
});

after(async () => {
  await app?.close();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

/** A new person with a home of their own, its tone set by them (its owner) unless it's left Neutral. */
async function homeOn(tone = null) {
  const person = await signUpPerson(app, { email: `tone-layers-${randomUUID()}@example.test` });
  const base = `/api/w/${person.home}`;
  if (tone) await changed(person, `${base}/home-tone`, { tone });
  return { person, base };
}

/** A change through a route, which must go through. */
async function changed(person, url, json) {
  const done = await person.request("PATCH", url, { json });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  return done.body;
}

/** A route's answer that must be a 200. */
async function made(person, method, url, json) {
  const done = await person.request(method, url, json === undefined ? {} : { json });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  return done.body;
}

/**
 * The first request with tools any kind of AI gets for the reply to `text`, which the person writes in their chat at
 * `chat` (its route), as the chat's page asks for it. The reply runs in the server's background work, which the test
 * waits for (its drain), so the next message finds the bot free: a reply that was pending, its bot still busy with an
 * earlier one, is there once that work is done.
 */
async function replyRequest(person, chat, text) {
  const from = standIn.requests.length;
  const sent = await made(person, "POST", `${chat}/messages`, { text, clientId: randomUUID() });
  const json = { afterMessageId: sent.messages.at(-1).id, timeZone: "Europe/London", language: "en" };
  let answer = await made(person, "POST", `${chat}/reply`, json);
  await server.bots.drain(REPLY_BOUND_MS);
  if (answer.pending) answer = await made(person, "POST", `${chat}/reply`, json);
  assert.equal(answer.pending, undefined, "the reply came within a minute");
  const request = standIn.requests.slice(from).find((asked) => asked.tools?.length);
  assert.ok(request, "the reply asked the AI, with tools");
  return request;
}

/** Longhand added to a home, and its direct chat's route. */
async function longhandIn({ person, base }) {
  const { bot } = await made(person, "POST", `${base}/bots/from-template`, { slug: LONGHAND });
  const { chat } = await made(person, "POST", `${base}/bots/${bot.id}/direct`);
  return { bot: `${base}/bots/${bot.id}`, chat: `${base}/chats/${chat.id}`, botId: bot.id };
}

/** The tone lines of a request's state note, the last message: there is exactly one. */
function toneLinesOf(body) {
  const note = body.messages.at(-1);
  assert.match(String(note.content), /^Current state, from the system\./u, "the request ends with the state note");
  return String(note.content).split("\n").filter((line) => line.startsWith("- Your tone: "));
}

/** Whether a message is a state note: the turn's, last, or an earlier turn's, replayed with its steps as it was sent. */
const stateNote = (message) => String(message.content).startsWith("Current state, from the system.");

/**
 * That a request's state note has the one tone line `tone`'s text, and that no tone is anywhere but in state notes: not
 * in its system text, its tools or any other message.
 */
function assertTone(body, tone, what) {
  assert.deepEqual(toneLinesOf(body), [`- Your tone: ${TONE_TEXTS[tone]}`], `${what} is told the ${tone} tone`);
  const elsewhere = JSON.stringify({ ...body, messages: body.messages.filter((message) => !stateNote(message)) });
  for (const text of Object.values(TONE_TEXTS)) assert.ok(!elsewhere.includes(text), `${what} has no tone outside its state notes`);
}

/** Where the last part of a body's rendered prompt whose label `found` picks begins and ends. */
function lastPart(body, found) {
  let at = 0;
  let last = null;
  for (const part of renderedParts(body)) {
    if (found(part.label)) last = { start: at, end: at + part.text.length };
    at += part.text.length;
  }
  return last ?? assert.fail("the rendered prompt has that part");
}

/** Where a body's template note (layer 2, D-274) ends in its rendered prompt: layers 1 to 3 are everything before. */
const layersEnd = (body) => lastPart(body, (label) => label.includes("Mercbot's note on your template")).end;

/** That two requests are the same, byte for byte as DeepSeek's template renders them, through layers 1 to 3. */
function assertSameLayers(one, other, what) {
  const difference = firstDifference(one, other);
  assert.ok(
    difference.shared >= layersEnd(one),
    `${what} first differ at character ${difference.shared}, before layer 3 ends at ${layersEnd(one)}, in ${difference.left} ` +
      `and ${difference.right}: ${JSON.stringify(difference.sharedText.slice(-120))}`
  );
  assert.equal(other.prompt_cache_key, one.prompt_cache_key, `${what} are routed under the same key`);
}

test("homes on different tones, and a bot with its own, send layers 1 to 3 byte for byte, the tone only in the state note", async () => {
  const serious = await homeOn("serious");
  const playful = await homeOn("very_playful");
  const own = await homeOn();
  const [a, b, c] = [await longhandIn(serious), await longhandIn(playful), await longhandIn(own)];
  await changed(own.person, c.bot, { tone: "balanced" });
  const one = await replyRequest(serious.person, a.chat, ASKED);
  const two = await replyRequest(playful.person, b.chat, ASKED);
  const three = await replyRequest(own.person, c.chat, ASKED);
  assertSameLayers(one, two, "a Serious home's Longhand and a Very playful home's");
  assertSameLayers(one, three, "a Serious home's Longhand and a Neutral home's set to Serious but balanced");
  assertTone(one, "serious", "a Serious home's Longhand");
  assertTone(two, "very_playful", "a Very playful home's Longhand");
  assertTone(three, "balanced", "a Longhand with its own tone");
});

test("a change of tone applies on the next reply, and nothing of the request before its state note changes", async () => {
  const home = await homeOn();
  const longhand = await longhandIn(home);
  const first = await replyRequest(home.person, longhand.chat, ASKED);
  assertTone(first, "neutral", "a new home's Longhand");
  await changed(home.person, `${home.base}/home-tone`, { tone: "playful" });
  const second = await replyRequest(home.person, longhand.chat, "Make it shorter.");
  assertTone(second, "playful", "its next reply");
  const note = lastPart(first, (label) => label.includes("Current state, from the system"));
  const difference = firstDifference(first, second);
  assert.ok(
    difference.shared >= note.start,
    `the two replies first differ at character ${difference.shared}, before the first's state note at ${note.start}, in ` +
      `${difference.left} and ${difference.right}`
  );
  await changed(home.person, longhand.bot, { tone: "serious" });
  assertTone(await replyRequest(home.person, longhand.chat, "And a title?"), "serious", "its reply once it has its own");
});

test("a bot's direct chat and a room with it follow its own tone, else its home's", async () => {
  const home = await homeOn("playful");
  const longhand = await longhandIn(home);
  assertTone(await replyRequest(home.person, longhand.chat, ASKED), "playful", "Longhand in its direct chat");
  await changed(home.person, longhand.bot, { tone: "serious" });
  const { chat } = await made(home.person, "POST", `${home.base}/chats`, { kind: "public", title: "Spring opening", bots: [longhand.botId] });
  assertTone(await replyRequest(home.person, `${home.base}/chats/${chat.id}`, ASKED), "serious", "Longhand in a room");
});

// The Builder's own chat with a person is their Making apps chat with the home's main bot, the one place it makes apps
// (a6619d57).
test("the Builder in its own chat follows the home's tone like any bot", async () => {
  const home = await homeOn("very_playful");
  await made(home.person, "POST", `${home.base}/chats/welcome`);
  const main = (await made(home.person, "GET", `${home.base}/bots`)).bots.find((bot) => bot.isMain);
  assert.equal(main.isBuilder, true, "the home's main bot is its Builder");
  const { chat } = await made(home.person, "POST", `${home.base}/bots/${main.id}/making-apps`);
  const request = await replyRequest(home.person, `${home.base}/chats/${chat.id}`, "Make me an app to track my plants.");
  assert.ok(request.tools.some((tool) => tool.function.name === "appCreate"), "the home's main bot builds its apps there");
  assertTone(request, "very_playful", "the Builder");
});

/** The first request of a reply in a person's chat with the Contacts app's bot, inside the app (D-147). */
async function inAppRequest(home) {
  await made(home.person, "POST", `${home.base}/chats/welcome`);
  await made(home.person, "GET", `${home.base}/apps`);
  const opened = await made(home.person, "POST", `${home.base}/apps/contacts/bot-chat`);
  return replyRequest(home.person, `${home.base}/chats/${opened.chat.id}`, "Who haven't I spoken to lately?");
}

test("a chat inside an app of a Very playful home is told the Neutral tone", async () => {
  assertTone(await inAppRequest(await homeOn("very_playful")), "neutral", "the Contacts app's bot in a Very playful home");
});

test("a chat inside an app of a Serious home keeps the Serious tone", async () => {
  assertTone(await inAppRequest(await homeOn("serious")), "serious", "the Contacts app's bot in a Serious home");
});
