import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { createWarmUps } from "../../packages/bots/src/server/warmUp.js";
import { createServerWith } from "../../server.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { claimedWork } from "../support/botRecords.mjs";
import { firstDifference, renderedParts } from "../support/deepseekTemplate.mjs";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// One shared start for every home (D-274), as a real server sends it: two people, each in their own new home, each add
// Longhand from the library and say the same thing to it, through the routes, on the stand-in model, which keeps every
// request body. Rendered as DeepSeek's chat template orders a body (the first system text, the tools, then the
// messages), the two first requests are the same, byte for byte, up to where their messages begin: Mercbot's
// instructions and every tool, in order. Whatever is either home's comes after. The server's warm-ups send each provider
// exactly that start, under the same routing key: the fast AI's, a person's own chat's; the slow AI's, a routine run's,
// which a routine of the second home's Longhand, run by the server, sends.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "shared-start-across-homes-test-only-secret",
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

let app;
let standIn;
let dataDir;
let runtimeEnv;
let knex;
// The server's own bots and meter, as its features made them.
const server = {};

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-shared-start-"));
  standIn = await startStandInModel();
  runtimeEnv = await checkCopyEnv({ ...settings, MERCBOT_TEST_AI_URL: standIn.url }, { database: process.env.DB_NAME, dataDir });
  const ServerProbe = defineProvider({
    id: "test.shared-start.server",
    requires: { bots: "mercbot.bots", meter: "mercbot.meter" },
    setup: ({ bots, meter }) => void Object.assign(server, { bots, meter })
  });
  app = await createServerWith({ runtimeEnv, providers: [ServerProbe] });
  knex = await connectTestDatabase();
});

after(async () => {
  await knex?.destroy();
  await app?.close();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

/**
 * A new person's home with Longhand in it, after `furnish` made it theirs: the first request Longhand's reply to `text`
 * sends the fast AI, and Longhand's seat in its chat with the person.
 */
async function firstReplyRequest(text, furnish = async () => {}) {
  const email = `shared-start-${randomUUID()}@example.test`;
  const person = await signUpPerson(app, { email });
  const base = `/api/w/${person.home}`;
  await furnish(person, base);
  const added = await person.request("POST", `${base}/bots/from-template`, { json: { slug: LONGHAND } });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const direct = await person.request("POST", `${base}/bots/${added.body.bot.id}/direct`);
  assert.equal(direct.status, 200, JSON.stringify(direct.body));
  const chat = `${base}/chats/${direct.body.chat.id}`;
  const from = standIn.requests.length;
  const sent = await person.request("POST", `${chat}/messages`, { json: { text, clientId: randomUUID() } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const json = { afterMessageId: sent.body.messages.at(-1).id, timeZone: "Europe/London", language: "en" };
  for (const until = Date.now() + REPLY_BOUND_MS; ;) {
    const answer = await person.request("POST", `${chat}/reply`, { json });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    if (!answer.body.pending) break;
    assert.ok(Date.now() < until, "the reply came within a minute");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const request = standIn.requests.slice(from).find((asked) => asked.kind === "premium" && asked.tools?.length);
  assert.ok(request, "the reply asked the fast AI, with tools");
  return { request, email, chatId: String(direct.body.chat.id), botId: String(added.body.bot.id) };
}

/**
 * The two homes' Longhand's first requests (the first home lived in, as Staging's was: a Contacts app and another bot
 * before Longhand), and the second's seat: asked once, for every test here.
 */
let replies = null;
function longhandReplies() {
  replies ??= (async () => {
    const one = await firstReplyRequest("Please draft a short post about our spring opening.", async (person, base) => {
      const installed = await person.request("POST", `${base}/apps-templates/contacts/install`, { json: {} });
      assert.ok(installed.status < 300, JSON.stringify(installed.body));
      const other = await person.request("POST", `${base}/bots/from-template`, { json: { slug: "brand-voice-editor" } });
      assert.equal(other.status, 200, JSON.stringify(other.body));
    });
    const two = await firstReplyRequest("Please draft a short post about our spring opening.");
    return { one, two };
  })();
  return replies;
}

/**
 * The request each kind of AI gets from one round of the server's warm-ups: its own bots' shared start and its meter,
 * turned on, with no recent call to skip for (the replies here just warmed the start) and every claim granted.
 */
async function warmUpRequests() {
  const meter = { ...server.meter, warmUps: { lastCallAt: async () => null, claim: async () => true } };
  const log = { info: () => {}, warn: (_fields, message) => assert.fail(message) };
  const warmUps = createWarmUps({ env: runtimeEnv, config: { aiWarmUp: { enabled: true } }, meter, sharedStart: server.bots.sharedStart, log });
  const from = standIn.requests.length;
  await warmUps.runOnce();
  const sent = standIn.requests.slice(from);
  const of = (kind) => {
    const asked = sent.filter((request) => request.kind === kind);
    assert.equal(asked.length, 1, `one warm-up request to the ${kind} AI`);
    return asked[0];
  };
  return { premium: of("premium"), economy: of("economy") };
}

/**
 * The request a routine of Longhand in its chat with its person sends the slow AI when the server runs it: a routine as its
 * person made it there, claimed for a run now.
 */
async function routineRunRequest({ email, chatId, botId }) {
  const seat = await knex("chat_bots").where({ conversation_id: chatId, bot_id: botId }).first();
  const maker = await knex("users").where({ email }).first();
  const [routine] = await knex("bot_routines").insert({
    workspace_id: seat.workspace_id,
    chat_bot_id: seat.id,
    made_by: maker.id,
    name: "Weekly post",
    schedule: "Every Monday at 9",
    instructions: "Draft this week's post about what's new.",
    cron: "0 9 * * 1",
    timezone: "Europe/London",
    next_run_at: knex.raw("now() + interval '1 day'")
  }).returning("*");
  const [claimed] = await knex("bot_routines")
    .where({ id: routine.id })
    .update({ run_id: randomUUID(), run_attempts: 1, run_lease_until: knex.raw("now() + interval '90 seconds'") })
    .returning("*");
  const from = standIn.requests.length;
  await server.bots.runRoutine(claimedWork(claimed));
  const request = standIn.requests.slice(from).find((asked) => asked.kind === "economy" && asked.tools?.length);
  assert.ok(request, "the routine's run asked the slow AI, with tools");
  return request;
}

/** Where a body's messages begin in its rendered prompt: the shared start is everything before. */
function messagesStart(body) {
  let at = 0;
  for (const part of renderedParts(body)) {
    if (part.label.startsWith("message ")) return at;
    at += part.text.length;
  }
  return at;
}

/**
 * That a warm-up's start, everything before its first message, is `real`'s start byte for byte, the whole of it, and
 * routed by the same key.
 */
function assertSameStart(warmUp, real, what) {
  const difference = firstDifference(warmUp, real);
  const start = messagesStart(warmUp);
  assert.ok(
    difference.shared >= start,
    `the warm-up and ${what} first differ at character ${difference.shared} of the warm-up's ${start}-character start, in ` +
      `the warm-up's ${difference.left} and ${what}'s ${difference.right}: ${JSON.stringify(difference.sharedText.slice(-120))}`
  );
  assert.equal(start, messagesStart(real), `the warm-up's start is the whole of ${what}'s, not a part of it`);
  assert.ok(real.prompt_cache_key, `${what} carries the key its provider routes shared starts by`);
  assert.equal(warmUp.prompt_cache_key, real.prompt_cache_key, `the warm-up carries ${what}'s key`);
}

test("two homes' Longhand send the same start, byte for byte, up to where their messages begin", async () => {
  const { one: { request: one }, two: { request: two } } = await longhandReplies();
  // And both ask their provider to route them as one group, so the second lands where the first cached that start.
  assert.ok(one.prompt_cache_key, "the request carries the key its provider routes shared starts by");
  assert.equal(two.prompt_cache_key, one.prompt_cache_key, "the same key, whatever the home");
  const difference = firstDifference(one, two);
  const start = messagesStart(one);
  assert.ok(
    difference.shared >= start,
    `the two homes' requests first differ at character ${difference.shared} of a ${start}-character shared start, in ` +
      `${difference.left} and ${difference.right}: ${JSON.stringify(difference.sharedText.slice(-120))}`
  );
});

test("the fast AI's warm-up sends the whole start a person's chat with their bot sends, byte for byte, under its key", async () => {
  const { two } = await longhandReplies();
  const { premium } = await warmUpRequests();
  assertSameStart(premium, two.request, "a new home's Longhand reply");
});

test("the slow AI's warm-up sends the whole start a routine's run sends, byte for byte, under its key", async () => {
  const { two } = await longhandReplies();
  const routineRun = await routineRunRequest(two);
  const { economy } = await warmUpRequests();
  assertSameStart(economy, routineRun, "a new home's Longhand routine run");
});
