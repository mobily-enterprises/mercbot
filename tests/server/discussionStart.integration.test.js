import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { createServerWith } from "../../server.js";
import { startStandInModel } from "../../tools/standInModel.mjs";
import { firstDifference, renderedParts } from "../support/deepseekTemplate.mjs";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A discussion's turns start the same way in every home (D-115, D-274): Mercbot's instructions, which are the same for
// every bot of every home, with no tools, under the discussion's own key (`mercbot-discussion-…`), then the bot's
// notes, then the chat. Two people, each in their own new home, each make a room with Longhand and the brand voice
// editor, and start a discussion of one round through the routes, on the stand-in model, which keeps every request
// body. Rendered as DeepSeek's chat template orders a body, the two homes' first discussion requests are the same, byte
// for byte, through the end of the instructions. Every AI call a discussion's turn makes is recorded in its card's turn
// (D-73: a discussion is a turn of its own, its card the person's message that began it), under that key.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "discussion-start-test-only-secret",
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
const ROUND_BOUND_MS = 60_000;
const QUESTION = "Should the spring opening post go out on Monday or Friday?";

let app;
let standIn;
let dataDir;
let knex;

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-discussion-start-"));
  standIn = await startStandInModel();
  const runtimeEnv = await checkCopyEnv({ ...settings, MERCBOT_TEST_AI_URL: standIn.url }, { database: process.env.DB_NAME, dataDir });
  app = await createServerWith({ runtimeEnv });
  knex = await connectTestDatabase();
});

after(async () => {
  await knex?.destroy();
  await app?.close();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

const textOf = (content) => (typeof content === "string" ? content : (content || []).map((part) => part.text || "").join("\n\n"));
const isDiscussionTurn = (asked) => (asked.messages || []).some((message) => message.role === "user" && textOf(message.content).includes("(A discussion "));

/**
 * A new person's home with a room of Longhand and the brand voice editor, where they start a discussion of one round and
 * it runs to its end: the requests its turns sent, in order, the card's id and the home's id.
 */
async function discussionInNewHome() {
  const person = await signUpPerson(app, { email: `discussion-start-${randomUUID()}@example.test` });
  const base = `/api/w/${person.home}`;
  const bots = [];
  for (const slug of ["blog-article-desk", "brand-voice-editor"]) {
    const added = await person.request("POST", `${base}/bots/from-template`, { json: { slug } });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    bots.push(added.body.bot.id);
  }
  const made = await person.request("POST", `${base}/chats`, { json: { kind: "public", title: "Spring opening", bots } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const chat = `${base}/chats/${made.body.chat?.id ?? made.body.id}`;
  const proposed = await person.request("POST", `${chat}/discussions`, { json: { question: QUESTION } });
  assert.equal(proposed.status, 200, JSON.stringify(proposed.body));
  const cardId = String(proposed.body.messages[0].id);
  const from = standIn.requests.length;
  const started = await person.request("POST", `${chat}/discussions/${cardId}/start`, { json: { rounds: 1, timeZone: "Europe/London", language: "en" } });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  let card;
  for (const until = Date.now() + ROUND_BOUND_MS; ;) {
    card = (await knex("messages").where({ id: cardId }).first()).body;
    if (card.status !== "running") break;
    assert.ok(Date.now() < until, "the round ended within a minute");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(card.status, "waiting", JSON.stringify(card));
  const requests = standIn.requests.slice(from).filter(isDiscussionTurn);
  assert.equal(requests.length, 2, "one request for each bot's turn");
  const home = await knex("workspaces").where({ slug: person.home }).first();
  return { requests, cardId, homeId: String(home.id) };
}

let homes;
const twoHomes = () => (homes ??= (async () => ({ one: await discussionInNewHome(), two: await discussionInNewHome() }))());

/** Where a body's system text ends in its rendered prompt: everything before is the fixed start. */
function systemTextEnd(body) {
  let at = 0;
  for (const part of renderedParts(body)) {
    at += part.text.length;
    if (part.label === "the system text") return at;
  }
  return assert.fail("the request has a system text");
}

test("two homes' discussion turns send the same fixed start, byte for byte, through Mercbot's instructions, under the discussion's key", async () => {
  const { one, two } = await twoHomes();
  const [first, second] = [one.requests[0], two.requests[0]];
  assert.deepEqual([first.tools?.length ?? 0, second.tools?.length ?? 0], [0, 0], "a discussion's turn sends no tools");
  const difference = firstDifference(first, second);
  assert.ok(
    difference.shared >= systemTextEnd(first),
    `the two homes first differ at character ${difference.shared} of the ${systemTextEnd(first)}-character fixed start, in ` +
      `${difference.left} and ${difference.right}: ${JSON.stringify(difference.sharedText.slice(-120))}`
  );
  assert.match(String(first.prompt_cache_key), /^mercbot-discussion-[0-9a-f]{24}$/u);
  assert.deepEqual(
    [...one.requests, ...two.requests].map((asked) => asked.prompt_cache_key),
    Array(4).fill(first.prompt_cache_key),
    "every turn in both homes carries the same key"
  );
});

test("every AI call of a discussion's turns is recorded in its card's turn, under the discussion's key", async () => {
  const { one, two } = await twoHomes();
  for (const { homeId, cardId, requests } of [one, two]) {
    const rows = await knex("usage_events").where({ workspace_id: homeId, purpose: "discussion" }).orderBy("id").select("turn_id", "start_key");
    assert.deepEqual(
      rows.map((row) => ({ turnId: String(row.turn_id), startKey: row.start_key })),
      Array(2).fill({ turnId: cardId, startKey: requests[0].prompt_cache_key })
    );
  }
});
