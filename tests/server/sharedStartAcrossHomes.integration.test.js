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
 * The first request with tools the `kind` of AI (any, for "") gets for the reply to `text`, which the person writes in
 * their chat at `chat` (its route), as the chat's page asks for it.
 */
async function replyRequest(person, chat, text, kind = "premium") {
  const from = standIn.requests.length;
  const sent = await person.request("POST", `${chat}/messages`, { json: { text, clientId: randomUUID() } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const json = { afterMessageId: sent.body.messages.at(-1).id, timeZone: "Europe/London", language: "en" };
  let answer = null;
  for (const until = Date.now() + REPLY_BOUND_MS; ;) {
    answer = await person.request("POST", `${chat}/reply`, { json });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    if (!answer.body.pending) break;
    assert.ok(Date.now() < until, "the reply came within a minute");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const request = standIn.requests.slice(from).find((asked) => (!kind || asked.kind === kind) && asked.tools?.length);
  assert.ok(request, `the reply asked the ${kind || "any"} AI, with tools: ${JSON.stringify(answer.body)}`);
  return request;
}

/**
 * A new person's home with Longhand in it, after `furnish` made it theirs (given the person, with their email) (and Longhand, once added, with `ready`): the
 * first request Longhand's reply to `text` sends the fast AI, and Longhand's seat in its chat with the person.
 */
async function firstReplyRequest(text, furnish = async () => {}, ready = async () => {}) {
  const email = `shared-start-${randomUUID()}@example.test`;
  const person = { ...await signUpPerson(app, { email }), email };
  const base = `/api/w/${person.home}`;
  await furnish(person, base);
  const added = await person.request("POST", `${base}/bots/from-template`, { json: { slug: LONGHAND } });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  await ready(person, `${base}/bots/${added.body.bot.id}`);
  const direct = await person.request("POST", `${base}/bots/${added.body.bot.id}/direct`);
  assert.equal(direct.status, 200, JSON.stringify(direct.body));
  const request = await replyRequest(person, `${base}/chats/${direct.body.chat.id}`, text);
  return { request, email, chatId: String(direct.body.chat.id), botId: String(added.body.bot.id) };
}

/**
 * The first request of Longhand's reply to `text` in a room (a public chat) a new person starts with it, after `furnish`
 * made their home theirs.
 */
async function roomRequest(text, furnish = async () => {}) {
  const person = await signUpPerson(app, { email: `shared-start-${randomUUID()}@example.test` });
  const base = `/api/w/${person.home}`;
  await furnish(person, base);
  const added = await person.request("POST", `${base}/bots/from-template`, { json: { slug: LONGHAND } });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const made = await person.request("POST", `${base}/chats`, { json: { kind: "public", title: "Spring opening", bots: [added.body.bot.id] } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  return replyRequest(person, `${base}/chats/${made.body.chat?.id ?? made.body.id}`, text);
}

/**
 * The first request of a reply in a new person's chat with the Contacts app's bot, inside the app (D-147), after
 * `furnish` made it theirs, given the app's bot: the app is one of every home's starter apps, there once the home's apps
 * are first listed, and its bot is the home's main bot, made with the person's welcome chat, which is the home's Builder
 * too; and the home's slug.
 */
async function inAppRequest(text, furnish = async () => {}) {
  const person = await signUpPerson(app, { email: `shared-start-${randomUUID()}@example.test` });
  const base = `/api/w/${person.home}`;
  const welcome = await person.request("POST", `${base}/chats/welcome`);
  assert.equal(welcome.status, 200, JSON.stringify(welcome.body));
  const apps = await person.request("GET", `${base}/apps`);
  assert.ok(apps.body.apps.some((listed) => listed.slug === "contacts"), JSON.stringify(apps.body));
  const opened = await person.request("POST", `${base}/apps/contacts/bot-chat`);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  await furnish(person, `${base}/bots/${opened.body.bot.id}`);
  return { request: await replyRequest(person, `${base}/chats/${opened.body.chat.id}`, text, ""), home: person.home };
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

/** Where the first part of a body's rendered prompt that `found` picks (by its label) begins and ends. */
function partAt(body, found) {
  let at = 0;
  for (const part of renderedParts(body)) {
    if (found(part.label)) return { start: at, end: at + part.text.length };
    at += part.text.length;
  }
  return assert.fail("the rendered prompt has that part");
}

/** Where a body's last tool definition ends in its rendered prompt: everything before is its instructions and tools. */
const toolsEnd = (body) => partAt(body, (label) => label === "the tools' ending").start;

/**
 * That `real` begins with all of a warm-up's instructions and tools, byte for byte (its own come after them), and is
 * routed by the same key as the warm-up its own kind of AI gets (`keyed`), which names that AI's model.
 */
function assertBeginsWithWarmUp(warmUp, real, what, keyed = warmUp) {
  const difference = firstDifference(warmUp, real);
  assert.ok(
    difference.shared >= toolsEnd(warmUp),
    `the warm-up and ${what} first differ at character ${difference.shared} of the warm-up's ${toolsEnd(warmUp)} characters of ` +
      `instructions and tools, in the warm-up's ${difference.left} and ${what}'s ${difference.right}: ${JSON.stringify(difference.sharedText.slice(-120))}`
  );
  assert.ok(real.prompt_cache_key, `${what} carries the key its provider routes shared starts by`);
  assert.equal(keyed.prompt_cache_key, real.prompt_cache_key, `the warm-up carries ${what}'s key`);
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

test("a home with the Contacts app installed sends the warm-up's whole start, byte for byte, under its key", async () => {
  // Staging, 6 Dec: a home with Contacts had none of its Longhand reply's start cached. An app brings no tools of its own
  // to a bot outside its chat: the home's Longhand sends exactly the start a warm-up keeps warm.
  const { one } = await longhandReplies();
  const { premium } = await warmUpRequests();
  assertSameStart(premium, one.request, "Longhand's reply in a home with the Contacts app");
});

test("a bot's own tools come after the whole shared start: Longhand with knowledge to search begins with the warm-up's start", async () => {
  // Past what a bot keeps in mind (botKnowledge.js KNOWLEDGE_LIMITS.inMind), a piece is searched, with tools of its own.
  const manual = Array.from({ length: 900 }, (_, part) => `Part ${part + 1}: the shop opens at nine and closes at five.`).join("\n\n");
  const { request } = await firstReplyRequest("When do we open?", async () => {}, async (person, bot) => {
    const added = await person.request("POST", `${bot}/knowledge`, { json: { title: "Shop manual", text: manual } });
    assert.equal(added.status, 200, JSON.stringify(added.body));
  });
  assert.ok(request.tools.some((tool) => tool.function.name === "searchKnowledge"), "Longhand searches its knowledge");
  const { premium } = await warmUpRequests();
  assertBeginsWithWarmUp(premium, request, "Longhand's reply with knowledge to search");
});

/** Where the first part of a body's rendered prompt whose label `found` picks begins, or -1 when it has none. */
const startOf = (body, found) => {
  let at = 0;
  for (const part of renderedParts(body)) {
    if (found(part.label)) return at;
    at += part.text.length;
  }
  return -1;
};

test("every request goes from most shared to least: three homes share the global start, two with the same bot and app their layers too", async () => {
  // The owner, 7 Dec: "different people on different workspaces, all using different apps and different bots". A and B
  // each have the Contacts app and chat with its bot inside it (the home's main bot, on Mercbot's general template, the
  // home's Builder); in A it has a name and additions of its own. C chats with Longhand, in a home with Gmail connected
  // and one of its actions switched off in Connect apps.
  const { request: a, home: homeA } = await inAppRequest("Who haven't I spoken to lately?", async (person, bot) => {
    const changed = await person.request("PATCH", bot, { json: { name: "Ada", additions: "Sign off as Ada." } });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
  });
  const { request: b, home: homeB } = await inAppRequest("Who haven't I spoken to lately?");
  const { request: c } = await firstReplyRequest("Please draft a short post about our spring opening.", async (person, base) => {
    const [home] = await knex("workspaces").where({ slug: person.home }).pluck("id");
    const owner = await knex("users").where({ email: person.email }).first();
    await knex("plugin_accounts").insert({ workspace_id: home, user_id: owner.id, plugin_id: "gmail", name: "", status: "connected", label: "c@example.com" });
    const off = await person.request("PUT", `${base}/plugins/gmail/actions/organise_email.spam`, { json: { enabled: false } });
    assert.ok(off.status < 300, JSON.stringify(off.body));
  });
  const warmUps = await warmUpRequests();

  // 1. The global start: Mercbot's instructions and every tool a person's own turn has, the fast AI's warm-up's, byte
  // for byte, in all three, each under the key of the warm-up of the AI it runs on.
  for (const [what, request] of [["A's in-app reply", a], ["B's in-app reply", b], ["C's Longhand reply", c]]) {
    assertBeginsWithWarmUp(warmUps.premium, request, what, warmUps[request.kind]);
  }
  // 2 and 3. Then the bot's layer (the Builder's tools, then its note on its work and its template's text), then the app's
  // (app_call, then the app's note): A and B are the same through the app's note, whatever else is A's own.
  assert.equal(b.prompt_cache_key, a.prompt_cache_key, "the same key, whatever the home");
  const appNote = (label) => label.includes("Mercbot's note on this chat");
  const difference = firstDifference(a, b);
  assert.ok(
    difference.shared >= partAt(a, appNote).end,
    `A and B first differ at character ${difference.shared}, before the end of the app's note at ${partAt(a, appNote).end}, ` +
      `in ${difference.left} and ${difference.right}: ${JSON.stringify(difference.sharedText.slice(-120))}`
  );
  const at = (label) => startOf(a, (part) => part.includes(label));
  const order = [
    at("tool scriptWrite"), at("tool appCall"), at("Mercbot's note on your work as this home's Builder"),
    at("Mercbot's note on your template"), at("Mercbot's note on this chat"), at("Mercbot's note on you (")
  ];
  assert.ok(order.every((place) => place >= 0), `every layer is there: ${order}`);
  assert.deepEqual([...order].sort((one, two) => one - two), order, `the layers in order: ${order}`);
  // 4. Then the home's and the bot's own (its name and additions), then the chat.
  assert.match(difference.left, /^message \d+ \(user\): "Mercbot's note on you \(/u, "where A's own note says what's A's");

  // Recorded as sending the shared start, which holds its AI's warm-up back, only when it sent all that warm-up warms.
  const warms = firstDifference(warmUps[a.kind], a).shared >= toolsEnd(warmUps[a.kind]);
  const homes = await knex("workspaces").whereIn("slug", [homeA, homeB]).pluck("id");
  const [{ count }] = await knex("usage_events").whereIn("workspace_id", homes).where({ kind: a.kind, shared_start: true }).count();
  assert.equal(Number(count) >= 2, warms, `both homes' in-app replies recorded as sending the shared start: ${warms}`);
  if (!warms) assert.equal(Number(count), 0);
});

test("two homes' rooms with Longhand send the same start, byte for byte, through their last tool, under the warm-up's key", async () => {
  // A room's tools are a room's (the command line's words differ from a private chat's), so it shares the warm-up's start
  // up to them; two homes' rooms share all of it, whatever else either home has.
  const one = await roomRequest("Please draft a short post about our spring opening.", async (person, base) => {
    const apps = await person.request("GET", `${base}/apps`);
    assert.equal(apps.status, 200, JSON.stringify(apps.body));
  });
  const two = await roomRequest("Please draft a short post about our spring opening.");
  const { premium } = await warmUpRequests();
  const difference = firstDifference(one, two);
  assert.ok(
    difference.shared >= toolsEnd(one),
    `the two homes' rooms first differ at character ${difference.shared}, before their tools end at ${toolsEnd(one)}, in ` +
      `${difference.left} and ${difference.right}: ${JSON.stringify(difference.sharedText.slice(-120))}`
  );
  assert.ok(one.prompt_cache_key, "a room's reply carries the key its provider routes shared starts by");
  assert.equal(two.prompt_cache_key, one.prompt_cache_key, "the same key, whatever the home");
  assert.equal(premium.prompt_cache_key, one.prompt_cache_key, "the warm-up's key");
  assert.match(firstDifference(premium, one).left, /^tool /u, "the warm-up's start is shared through the instructions into the tools");
});
