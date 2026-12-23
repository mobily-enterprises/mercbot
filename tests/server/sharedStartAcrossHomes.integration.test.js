import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before, describe } from "node:test";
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
  let answer = await person.request("POST", `${chat}/reply`, { json });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  if (answer.body.pending) {
    // Still going when the request answered: the reply carries on in the server's background work, waited for, and the
    // page's next ask reads what it said.
    await server.bots.drain(REPLY_BOUND_MS);
    answer = await person.request("POST", `${chat}/reply`, { json });
    assert.deepEqual([answer.status, answer.body.pending], [200, undefined], `the reply came within a minute: ${JSON.stringify(answer.body)}`);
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
  const request = await replyRequest(person, `${base}/chats/${opened.body.chat.id}`, text, "");
  return { request, home: person.home, person, base, mainBot: String(opened.body.bot.id) };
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

describe("two new homes' Longhand, each one's first reply", () => {
  /**
   * The two homes' Longhand's first requests (the first home lived in, as Staging's was: a Contacts app and another bot
   * before Longhand), and the second's seat: asked once, for the tests of this suite, each in a hook of its own (the
   * suite's hooks run one after another, after the file's, which start the server).
   */
  const replies = {};
  before(async () => {
    replies.one = await firstReplyRequest("Please draft a short post about our spring opening.", async (person, base) => {
      const installed = await person.request("POST", `${base}/apps-templates/contacts/install`, { json: {} });
      assert.equal(installed.status, 200, JSON.stringify(installed.body));
      const other = await person.request("POST", `${base}/bots/from-template`, { json: { slug: "brand-voice-editor" } });
      assert.equal(other.status, 200, JSON.stringify(other.body));
    });
  });
  before(async () => {
    replies.two = await firstReplyRequest("Please draft a short post about our spring opening.");
  });

  test("two homes' Longhand send the same start, byte for byte, up to where their messages begin", async () => {
    const { one: { request: one }, two: { request: two } } = replies;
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
    const { two } = replies;
    const { premium } = await warmUpRequests();
    assertSameStart(premium, two.request, "a new home's Longhand reply");
  });

  test("the slow AI's warm-up sends the whole start a routine's run sends, byte for byte, under its key", async () => {
    const { two } = replies;
    const routineRun = await routineRunRequest(two);
    const { economy } = await warmUpRequests();
    assertSameStart(economy, routineRun, "a new home's Longhand routine run");
  });

  test("a home with the Contacts app installed sends the warm-up's whole start, byte for byte, under its key", async () => {
    // Staging, 6 Dec: a home with Contacts had none of its Longhand reply's start cached. An app brings no tools of its own
    // to a bot outside its chat: the home's Longhand sends exactly the start a warm-up keeps warm.
    const { one } = replies;
    const { premium } = await warmUpRequests();
    assertSameStart(premium, one.request, "Longhand's reply in a home with the Contacts app");
  });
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

// The owner, 7 Dec: "different people on different workspaces, all using different apps and different bots". A and B
// each have the Contacts app and chat with its bot inside it (the home's main bot, on Mercbot's general template, the
// home's Builder); in A it has a name and additions of its own. C chats with Longhand, in a home with Gmail connected
// and one of its actions switched off in Connect apps. Each home's request is asked in a hook of its own.
describe("three homes, each with its own apps and bots", () => {
  let a, homeA, b, homeB, c;
  // B's person, its route and its main bot, for the main bot's own turns there.
  let homeBSeen;
  // A's and B's replies recorded as sending the shared start, counted as soon as both are made: the main bot's own
  // turns in B (below) add their own.
  let sharedStarts;
  before(async () => {
    ({ request: a, home: homeA } = await inAppRequest("Who haven't I spoken to lately?", async (person, bot) => {
      const changed = await person.request("PATCH", bot, { json: { name: "Ada", additions: "Sign off as Ada." } });
      assert.equal(changed.status, 200, JSON.stringify(changed.body));
    }));
  });
  before(async () => {
    ({ request: b, home: homeB, ...homeBSeen } = await inAppRequest("Who haven't I spoken to lately?"));
    const homes = await knex("workspaces").whereIn("slug", [homeA, homeB]).pluck("id");
    const [{ count }] = await knex("usage_events").whereIn("workspace_id", homes).where({ kind: "premium", shared_start: true }).count();
    sharedStarts = Number(count);
  });
  before(async () => {
    ({ request: c } = await firstReplyRequest("Please draft a short post about our spring opening.", async (person, base) => {
      const [home] = await knex("workspaces").where({ slug: person.home }).pluck("id");
      const owner = await knex("users").where({ email: person.email }).first();
      await knex("plugin_accounts").insert({ workspace_id: home, user_id: owner.id, plugin_id: "gmail", name: "", status: "connected", label: "c@example.com" });
      const off = await person.request("PUT", `${base}/plugins/gmail/actions/organise_email.spam`, { json: { enabled: false } });
      assert.equal(off.status, 200, JSON.stringify(off.body));
    }));
  });

  test("every request goes from most shared to least: three homes share the global start, two with the same bot and app their layers too", async () => {
    const warmUps = await warmUpRequests();

    // 1. The global start: Mercbot's instructions and every tool a person's own turn has, the fast AI's warm-up's, byte
    // for byte, in all three, each under the key of the warm-up of the AI it runs on.
    for (const [what, request] of [["A's in-app reply", a], ["B's in-app reply", b], ["C's Longhand reply", c]]) {
      assertBeginsWithWarmUp(warmUps.premium, request, what, warmUps[request.kind]);
    }
    // 2 and 3. Then the bot's layer (a main bot that is the Builder too acts as the main bot inside an app, as everywhere
    // but Making apps and an app's own chat, the owner, 19 Dec 2026: its one hand-off to Making apps, then its template's
    // text), then the app's (app_call, then the app's note): A and B are the same through the app's note, whatever else is
    // A's own.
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
      at("tool makeAppInMakingApps"), at("tool appCall"), at("Mercbot's note on your template"), at("Mercbot's note on this chat"),
      at("Mercbot's note on you (")
    ];
    assert.ok(order.every((place) => place >= 0), `every layer is there: ${order}`);
    assert.deepEqual([...order].sort((one, two) => one - two), order, `the layers in order: ${order}`);
    // The bot's layer's tools are the hand-off alone: none of the Builder's own, nor its note on its work as the Builder.
    const warmUpTools = renderedParts(warmUps.premium).filter((part) => part.label.startsWith("tool ")).map((part) => part.label);
    const after = (body) => renderedParts(body).filter((part) => part.label.startsWith("tool ") && !warmUpTools.includes(part.label)).map((part) => part.label);
    assert.deepEqual([after(a), after(b)], [["tool makeAppInMakingApps", "tool appCall"], ["tool makeAppInMakingApps", "tool appCall"]]);
    assert.equal(at("Mercbot's note on your work as this home's Builder"), -1, "inside an app it isn't told of its work as the Builder");
    // 4. Then the home's and the bot's own (its name and additions), then the chat.
    assert.match(difference.left, /^message \d+ \(user\): "Mercbot's note on you \(/u, "where A's own note says what's A's");

    // Both in-app replies run on the fast AI and sent all its warm-up warms (1. above), so each is recorded as sending the
    // shared start, which holds that warm-up back.
    assert.deepEqual([a.kind, b.kind, sharedStarts], ["premium", "premium", 2], "both homes' in-app replies recorded as sending the shared start");
  });

  // A new home's main bot is its Builder too (D-169), and acts as the main bot everywhere but each person's Making apps
  // chat and an app's own chat (the owner, 19 Dec 2026): in B, in the person's chat with it, a room it leads and a
  // routine's run there, it sends the warm-up's whole instructions and tools, and only then its one tool more, the
  // hand-off to Making apps.
  test("a main bot that is the Builder too sends the warm-up's start in its own chat, a room it leads and a routine's run, then the hand-off to Making apps alone", async () => {
    const { person, base, mainBot } = homeBSeen;
    const [main] = await knex("bots").where({ id: mainBot, is_main: true }).pluck("id");
    assert.equal(String(main), mainBot, "the Contacts app's bot is the home's main bot");
    const builder = await person.request("GET", `${base}/apps/builder`);
    done(builder, "the home's Builder");
    assert.equal(String(builder.body.builder?.id), mainBot, `the main bot is the Builder: ${JSON.stringify(builder.body)}`);
    const direct = await person.request("POST", `${base}/bots/${mainBot}/direct`);
    done(direct, "the main bot's chat with the person");
    const own = await replyRequest(person, `${base}/chats/${direct.body.chat.id}`, "Please draft a short post about our spring opening.");
    const room = await person.request("POST", `${base}/chats`, { json: { kind: "public", title: "Spring opening", bots: [mainBot] } });
    done(room, "a room with the main bot");
    const inRoom = await replyRequest(person, `${base}/chats/${room.body.chat?.id ?? room.body.id}`, "Please draft a short post about our spring opening.");
    const email = (await knex("users").join("workspaces", "workspaces.owner_user_id", "users.id").where("workspaces.slug", homeB).first("users.email")).email;
    const routine = await routineRunRequest({ email, chatId: String(direct.body.chat.id), botId: mainBot });
    const warmUps = await warmUpRequests();
    const toolsOf = (body) => renderedParts(body).filter((part) => part.label.startsWith("tool ")).map((part) => part.label);
    for (const [what, request, warmUp] of [["its own chat", own, warmUps.premium], ["a room it leads", inRoom, warmUps.premium], ["a routine's run", routine, warmUps.economy]]) {
      assertBeginsWithWarmUp(warmUp, request, `the main bot's reply in ${what}`);
      assert.deepEqual(toolsOf(request).slice(toolsOf(warmUp).length), ["tool makeAppInMakingApps"], `in ${what}, after the warm-up's tools, the hand-off alone`);
    }
  });
});

test("two homes' rooms led by Longhand send the warm-up's instructions and every tool, byte for byte, under its key", async () => {
  // Staging, 7 Dec: a room's leader had every tool of the warm-up in order, but run_command's words were a room's (a
  // private chat's said its folders /files/bot and /files/shared can only be read there), so its start left the shared
  // one at that tool. Every tool's words are the same in every kind of chat; what a chat allows is checked as it runs.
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
  assertBeginsWithWarmUp(premium, one, "a room's reply");
});

/**
 * Staging's home A, as its person made it (6–7 Dec): the main bot "Mercbot" (the welcome chat's), Longhand and Planner
 * from the library; the apps Contacts, installed and then updated to its template's new version, Calendar and To-dos; a
 * second person who joined; a public room "Cost test room" with both people and Longhand; the person's private chat
 * with Longhand.
 */
async function homeA(signedUp = null) {
  const person = signedUp ? { ...signedUp, home: await anotherHome(signedUp) } : await newPerson("home-a");
  const { email } = person;
  const base = `/api/w/${person.home}`;
  const [homeId] = await knex("workspaces").where({ slug: person.home }).pluck("id");
  const owner = await knex("users").where({ email }).first();
  done(await person.request("POST", `${base}/chats/welcome`), "the welcome chat, with the main bot");
  const added = async (slug) => {
    const made = await person.request("POST", `${base}/bots/from-template`, { json: { slug } });
    done(made, `adding ${slug}`);
    return String(made.body.bot.id);
  };
  const longhand = await added(LONGHAND);
  const planner = await added("planner");
  const listed = await person.request("GET", `${base}/apps`);
  done(listed, "the home's apps");
  for (const key of ["contacts", "calendar", "todos"]) {
    if (listed.body.apps.some((one) => one.templateKey === key)) continue;
    done(await person.request("POST", `${base}/apps-templates/${key}/install`, { json: {} }), `installing ${key}`);
  }
  // Contacts' template has a new version since it was installed, which the person takes (Has updates).
  await knex("apps").where({ workspace_id: homeId, template_key: "contacts" }).update({ template_version: "older" });
  const [contacts] = await knex("apps").where({ workspace_id: homeId, template_key: "contacts" }).pluck("slug");
  const updated = await person.request("POST", `${base}/apps/${contacts}/template-update`, { json: {} });
  done(updated, "updating Contacts");
  assert.equal(updated.body.updated, true, JSON.stringify(updated.body));
  // The second person, who joined the home.
  const stamp = randomUUID().slice(0, 8);
  const [second] = await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `home-a-${stamp}`, email: `home-a-second-${stamp}@example.test`, username: `homea${stamp}`, display_name: "Sam"
  }).returning("id");
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: second.id, role_sid: "member", status: "active" });
  done(await person.request("POST", `${base}/chats`, { json: { kind: "public", title: "Cost test room", people: [String(second.id)], bots: [longhand] } }), "the room");
  const direct = await person.request("POST", `${base}/bots/${longhand}/direct`);
  done(direct, "Longhand's private chat");
  return { person, base, homeId, owner, longhand, planner, chatId: String(direct.body.chat.id) };
}

/** A new person, signed up with a home of their own. */
async function newPerson(prefix) {
  const email = `${prefix}-${randomUUID()}@example.test`;
  return { ...await signUpPerson(app, { email }), email };
}

/**
 * A second home of a person's own, made as their first was: the auth routes allow ten sign-ups a minute from one
 * address, which this file's homes would pass, so a home that needs no new person is the same person's.
 */
async function anotherHome(person) {
  const slug = `home-${randomUUID().slice(0, 8)}`;
  const made = await person.request("POST", "/api/workspaces", {
    json: { data: { type: "workspaces", attributes: { name: `${slug}'s home`, slug } } },
    headers: { "content-type": "application/vnd.api+json", accept: "application/vnd.api+json" }
  });
  assert.ok([200, 201].includes(made.status), `another home: ${made.status} ${JSON.stringify(made.body)}`);
  return made.body.data.attributes.slug;
}

/** That a route answered 200, saying what it was for. */
const done = (answer, what) => assert.equal(answer.status, 200, `${what}: ${answer.status} ${JSON.stringify(answer.body)}`);

/**
 * The first request with tools of Longhand's reply in home A's private chat, and of Planner's turn on a request Longhand
 * asks it there (a bot request, as Longhand's ask_bot makes it: botRequests.js ask), which the server runs.
 */
async function homeARequests({ person, base, homeId, owner, longhand, planner, chatId }) {
  const longhandRequest = await replyRequest(person, `${base}/chats/${chatId}`, "Please draft a short post about our spring opening.", "");
  const seat = await knex("chat_bots").where({ conversation_id: chatId, bot_id: longhand }).first();
  const [asked] = await knex("bot_requests").insert({
    workspace_id: homeId, user_id: owner.id, kind: "ask", from_chat_bot_id: seat.id, conversation_id: chatId, to_bot_id: planner,
    chain: JSON.stringify([longhand]), brief: "Plan when each spring post goes out.", status: "queued", next_step: "target_turn"
  }).returning("id");
  const from = standIn.requests.length;
  // The server runs its due step, and the work that step starts in the background.
  await server.bots.requests.runDue();
  await server.bots.drain(REPLY_BOUND_MS);
  const plannerRequest = standIn.requests.slice(from).find((asked) => asked.tools?.length);
  assert.ok(plannerRequest, "Planner took the request, asking its AI with tools");
  // The person stops it from its card, so the next is asked afresh (one open request between two bots at a time), and
  // Longhand's turn on hearing so ends before anything else is asked: the stop runs the next step in the server's
  // background work, waited for.
  const heard = standIn.requests.length;
  done(await person.request("POST", `${base}/bot-requests/${asked.id}/cancel`), "stopping Planner's request");
  await server.bots.drain(REPLY_BOUND_MS);
  const stopped = await knex("bot_requests").where({ id: asked.id }).first();
  assert.deepEqual([stopped.next_step, stopped.lease_until], [null, null], "Longhand heard of the stop, and the request holds nothing more");
  // Longhand's own turn on hearing back from its request (request_answer), as a turn another bot's work started.
  const answering = standIn.requests.slice(heard).find((one) => one.tools?.length);
  assert.ok(answering, "Longhand heard back, asking its AI with tools");
  return { longhand: longhandRequest, planner: plannerRequest, answering };
}

/**
 * Where the tools every kind of turn has end in a warm-up's rendered prompt (botTools.js buildTools: those of every
 * kind of chat, then the leader's, which begin with create_routine): what a turn with none of the leader's tools, the
 * computer's or the command line (a request's bot not in the chat) shares of it.
 */
const everyTurnsToolsEnd = (warmUp) => partAt(warmUp, (label) => label === "tool createRoutine").start;

/** That `real` renders the same as a warm-up up to `end`, and is routed by the warm-up's key (`keyed`'s) for its AI. */
function assertSharesWarmUpThrough(warmUp, real, what, end, keyed) {
  const difference = firstDifference(warmUp, real);
  assert.ok(
    difference.shared >= end,
    `the warm-up and ${what} first differ at character ${difference.shared}, before ${end}, in the warm-up's ` +
      `${difference.left} and ${what}'s ${difference.right}: ${JSON.stringify(difference.sharedText.slice(-120))}`
  );
  assert.ok(real.prompt_cache_key, `${what} carries the key its provider routes shared starts by`);
  assert.equal(keyed.prompt_cache_key, real.prompt_cache_key, `the warm-up carries ${what}'s key`);
}

/** That a request thinks at effort "high", as DeepSeek's template renders it first: the warm-up's, which it shares. */
function assertHighEffort(request, what) {
  const opening = renderedParts(request)[1].text;
  assert.ok(opening.startsWith("<｜System｜>Reasoning Effort: 75 "), `${what} thinks at "high": ${JSON.stringify(opening.slice(0, 60))}`);
}

/** Longhand chosen as home A's Builder, a Builder of its own. */
const longhandBuilds = async ({ person, base, longhand }) => {
  done(await person.request("PUT", `${base}/apps/builder`, { json: { botId: longhand } }), "choosing Longhand as the Builder");
};

// Each adds to home A what one of Staging's rehearsals had besides, after the one before. Longhand chosen as the Builder
// comes last (its own test below), as its turns then have the Builder's sets, which no warm-up warms (the owner, 19 Dec
// 2026): the connected accounts' rehearsals check Longhand as every home's bot.
const HOME_A_VARIANTS = Object.freeze([
  ["as Staging had it", async () => {}],
  ["with a Google account connected, one of its actions off", async ({ person, base, homeId, owner }) => {
    for (const plugin of ["gmail", "google-calendar"]) {
      await knex("plugin_accounts").insert({ workspace_id: homeId, user_id: owner.id, plugin_id: plugin, name: "", status: "connected", label: person.email });
    }
    done(await person.request("PUT", `${base}/plugins/gmail/actions/organise_email.spam`, { json: { enabled: false } }), "switching an action off");
  }],
  ["with Sedna connected", async ({ homeId, owner }) => {
    await knex("plugin_accounts").insert({ workspace_id: homeId, user_id: owner.id, plugin_id: "sedna", name: "", status: "connected", label: "Sedna" });
  }]
]);

// One home A, changed as Staging's rehearsals changed it, one after another (each variant is the ones before it and its
// own), and checked after each: the variants are cumulative by design, so they are one suite's steps, in order, each a
// test of its own.
describe("Staging's home A, through each of its rehearsals", () => {
  // Staging, 7 Dec: home A's Longhand and Planner calls had less cached than a new home's. Whatever is A's own (its
  // apps, an updated one, a second person, a room, the Builder, connected apps) comes after the start every home shares.
  let a = null;
  before(async () => {
    a = await homeA();
  });
  for (const [name, vary] of HOME_A_VARIANTS) {
    test(`${name}: Longhand's reply, Planner's request and Longhand hearing back send the warm-up's start through the shared tools, under its key, at "high"`, async () => {
      await vary(a);
      const requests = await homeARequests(a);
      const warmUps = await warmUpRequests();
      // Longhand's reply in its person's private chat sends all of the warm-up's instructions and tools.
      assertBeginsWithWarmUp(warmUps.premium, requests.longhand, `${name}: A's Longhand reply`, warmUps[requests.longhand.kind]);
      // Planner, asked from a chat it isn't in, has no seat there: none of the leader's tools, the computer's or the
      // command line. It sends the warm-up's instructions and every tool every turn has, as every home's Planner does.
      assertSharesWarmUpThrough(warmUps.premium, requests.planner, `${name}: Planner's request`, everyTurnsToolsEnd(warmUps.premium), warmUps[requests.planner.kind]);
      // Longhand hearing back from Planner sends all of it too: the command line's words are the same in work another bot
      // started, which refuses mercbot-data when it's asked for instead (commandTools.js).
      assertBeginsWithWarmUp(warmUps.premium, requests.answering, `${name}: Longhand hearing back from Planner`, warmUps[requests.answering.kind]);
      for (const [what, request] of [["A's Longhand reply", requests.longhand], ["Planner's request", requests.planner], ["Longhand hearing back", requests.answering]]) {
        assertHighEffort(request, `${name}: ${what}`);
      }
    });
  }

  // A Builder of its own has one fixed set for each kind of turn (D-42, the owner, 19 Dec 2026): making apps in its own
  // chat, the building set; its other turns (hearing back from a request here), its role's set. Neither is the warm-up's
  // start, which no Builder's turn sends now: each is a start of its own, the same, byte for byte, from turn to turn and
  // in every home whose Builder is a bot of its own, under one key. Every other bot's turn keeps the warm-up's.
  test("with Longhand its Builder: Planner's request sends the warm-up's start through the shared tools, and each of Longhand's turns its own set's start, the same turn to turn and home to home", async () => {
    await longhandBuilds(a);
    const first = await homeARequests(a);
    const again = await homeARequests(a);
    const other = await homeA(a.person);
    await longhandBuilds(other);
    const elsewhere = await homeARequests(other);
    const warmUps = await warmUpRequests();
    for (const [what, requests] of [["A's first", first], ["A's next", again], ["another home's", elsewhere]]) {
      assertSharesWarmUpThrough(warmUps.premium, requests.planner, `${what} Planner's request`, everyTurnsToolsEnd(warmUps.premium), warmUps[requests.planner.kind]);
      for (const [turn, request] of [["Longhand reply", requests.longhand], ["Planner's request", requests.planner], ["Longhand hearing back", requests.answering]]) {
        assertHighEffort(request, `with Longhand its Builder: ${what} ${turn}`);
      }
    }
    // Longhand's own chat is where it makes apps, with the building tools alone (none of the home's accounts), and it
    // hears back with its role's tools: both leave the warm-up's start among its tools.
    for (const [turn, request] of [["Longhand reply", first.longhand], ["Longhand hearing back", first.answering]]) {
      assert.ok(firstDifference(warmUps.premium, request).shared < toolsEnd(warmUps.premium), `${turn} has a set of its own, not the warm-up's`);
    }
    assert.ok(!first.longhand.tools.some((tool) => tool.function.name === "showDraft"), "making apps, no mail");
    // Each set's start (Mercbot's instructions and its tools, everything before the messages) is the same turn to turn and
    // home to home, under one key.
    for (const turn of ["longhand", "answering"]) {
      for (const [what, request] of [["A's next", again[turn]], ["another home's", elsewhere[turn]]]) {
        const difference = firstDifference(first[turn], request);
        assert.ok(
          difference.shared >= toolsEnd(first[turn]) && toolsEnd(request) === toolsEnd(first[turn]),
          `${what} ${turn} first differs from A's first at character ${difference.shared}, before its tools end at ` +
            `${toolsEnd(first[turn])}, in ${difference.left} and ${difference.right}: ${JSON.stringify(difference.sharedText.slice(-120))}`
        );
        assert.ok(request.prompt_cache_key, `${what} ${turn} carries the key its provider routes its start by`);
        assert.equal(request.prompt_cache_key, first[turn].prompt_cache_key, `${what} ${turn}: the same key`);
      }
    }
    // The two sets differ (making apps has no computer), each its own start.
    assert.ok(firstDifference(first.longhand, first.answering).shared < toolsEnd(first.longhand), "the building set and the role set are two starts");
  });
});

test("Staging's home A as 792ac183 made it: Longhand's first reply in its private chat sends the warm-up's whole start, under its key", async () => {
  // Staging, 7 Dec (after): home A's first message to Longhand cached 34,944 of a warm-up's 41,472 tokens, while home
  // B's same call cached all of it. A was first opened, so its starter apps came, the sample Calendar with its bot Planner
  // among them (starterApps.js, D-277); then the welcome chat's main bot, Longhand from the library, Contacts updated to
  // its template's new version, a Google Calendar connected, a second person, and a room with both people and both bots.
  const email = `home-a-792-${randomUUID()}@example.test`;
  const person = { ...await signUpPerson(app, { email }), email };
  const base = `/api/w/${person.home}`;
  const [homeId] = await knex("workspaces").where({ slug: person.home }).pluck("id");
  const owner = await knex("users").where({ email }).first();
  const listed = await person.request("GET", `${base}/apps`);
  done(listed, "the home's first open");
  assert.deepEqual(listed.body.apps.map((one) => one.templateKey).sort(), ["calendar", "contacts", "todos"], JSON.stringify(listed.body));
  done(await person.request("POST", `${base}/chats/welcome`), "the welcome chat, with the main bot");
  const made = await person.request("POST", `${base}/bots/from-template`, { json: { slug: LONGHAND } });
  done(made, "adding Longhand");
  const longhand = String(made.body.bot.id);
  const [planner] = await knex("apps").where({ workspace_id: homeId, template_key: "calendar" }).pluck("bot_id");
  assert.ok(planner, "Calendar brought Planner");
  await knex("apps").where({ workspace_id: homeId, template_key: "contacts" }).update({ template_version: "older" });
  const [contacts] = await knex("apps").where({ workspace_id: homeId, template_key: "contacts" }).pluck("slug");
  done(await person.request("POST", `${base}/apps/${contacts}/template-update`, { json: {} }), "updating Contacts");
  await knex("plugin_accounts").insert({ workspace_id: homeId, user_id: owner.id, plugin_id: "google-calendar", name: "", status: "connected", label: email });
  const stamp = randomUUID().slice(0, 8);
  const [second] = await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `home-a-792-${stamp}`, email: `home-a-792-second-${stamp}@example.test`, username: `homea792${stamp}`, display_name: "Sam"
  }).returning("id");
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: second.id, role_sid: "member", status: "active" });
  done(await person.request("POST", `${base}/chats`, {
    json: { kind: "public", title: "Cost test room", people: [String(second.id)], bots: [longhand, String(planner)] }
  }), "the room");
  const direct = await person.request("POST", `${base}/bots/${longhand}/direct`);
  done(direct, "Longhand's private chat");
  const request = await replyRequest(person, `${base}/chats/${direct.body.chat.id}`, "Please draft a short post about our spring opening.", "");
  const warmUps = await warmUpRequests();
  assertSameStart(warmUps[request.kind], request, "home A's first Longhand reply");
});
