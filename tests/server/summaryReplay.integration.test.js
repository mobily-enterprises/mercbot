import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { createServerWith } from "../../server.js";
import { THINKING, startStandInModel } from "../../tools/standInModel.mjs";
import { seedMessages } from "../support/chatFixtures.mjs";
import { firstDifference, rendered, renderedParts } from "../support/deepseekTemplate.mjs";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A chat's summary changes the history the next request sends once, and only once (D-275): a long chat with Longhand,
// through the routes, on the stand-in model, which keeps every request body. The turn that takes the chat past 80,000
// tokens reads all of it; the summary written after it replaces all but the latest turns, so the next turn's request
// is the same as the last one through Mercbot's notes and differs from the summary on (the one miss a summary costs);
// the turn after that begins with that request and its output, byte for byte, as every turn does (turnReplay), with no
// second summary.
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must be this file's own test database copy: run it with npm test.");

const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "summary-replay-test-only-secret",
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

let app;
let knex;
let standIn;
let dataDir;
// The server's own bots, as its features made them.
const server = {};

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-summary-replay-"));
  standIn = await startStandInModel();
  const runtimeEnv = await checkCopyEnv({ ...settings, MERCBOT_TEST_AI_URL: standIn.url }, { database: process.env.DB_NAME, dataDir });
  const ServerProbe = defineProvider({
    id: "test.summary-replay.server",
    requires: { bots: "mercbot.bots" },
    setup: ({ bots }) => void Object.assign(server, { bots })
  });
  app = await createServerWith({ runtimeEnv, providers: [ServerProbe] });
  knex = await connectTestDatabase();
});

after(async () => {
  await app?.close();
  await knex?.destroy();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

/** Waits, up to a minute, for `done()` to hold, saying `what` if it never does. */
async function until(done, what) {
  for (const by = Date.now() + REPLY_BOUND_MS; !(await done());) {
    assert.ok(Date.now() < by, what);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** The person's message `text` in their chat at `chat` and the bot's reply to it: its words and the fast AI's requests with tools. */
async function turn(person, chat, text) {
  const from = standIn.requests.length;
  const sent = await person.request("POST", `${chat}/messages`, { json: { text, clientId: randomUUID() } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const json = { afterMessageId: sent.body.messages.at(-1).id, timeZone: "Europe/London", language: "en" };
  let answer = null;
  await until(async () => {
    answer = await person.request("POST", `${chat}/reply`, { json });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return !answer.body.pending;
  }, "the reply came within a minute");
  const reply = answer.body.messages.filter((message) => message.role === "bot" && message.kind === "text").at(-1);
  return { reply: reply?.body.text, requests: standIn.requests.slice(from).filter((asked) => asked.kind === "premium" && asked.tools?.length) };
}

/** The label of a body's rendered prompt's first part that `found` picks, or null. */
const labelOf = (body, found) => renderedParts(body).find(found)?.label ?? null;

test("a summary changes what the next request sends once, from the summary on, and the turn after begins with that request and its output", async () => {
  const email = `summary-replay-${randomUUID()}@example.test`;
  const person = await signUpPerson(app, { email });
  const base = `/api/w/${person.home}`;
  const added = await person.request("POST", `${base}/bots/from-template`, { json: { slug: "blog-article-desk" } });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const direct = await person.request("POST", `${base}/bots/${added.body.bot.id}/direct`);
  assert.equal(direct.status, 200, JSON.stringify(direct.body));
  const chatId = String(direct.body.chat.id);
  const chat = `${base}/chats/${chatId}`;
  const [homeId] = await knex("workspaces").where({ slug: person.home }).pluck("id");
  const { id: userId } = await knex("users").where({ email }).first("id");

  // 34 earlier turns of about 2,600 tokens each (four characters a token, as the summaries count them): 88,400, past
  // 80,000 and short of 100,000, so the next reply reads them all and doesn't wait for a summary.
  const words = (label) => `${label} ${"More detail. ".repeat(Math.ceil((2600 * 4) / 13))}`;
  const rows = Array.from({ length: 34 }, (_, index) => [
    { userId, body: { text: words(`Turn ${index + 1}.`) } },
    { botId: added.body.bot.id, body: { text: `Noted ${index + 1}.` } }
  ]).flat();
  await seedMessages(knex, { homeId, chatId, rows });

  const first = await turn(person, chat, "Please draft a short post about our spring opening.");
  assert.ok(first.requests.length >= 1, "the first reply asks the model");
  // After it, the chat is queued for a summary; one server writes it.
  await until(async () => Boolean(await knex("agent_summary_queue").where({ conversation_id: chatId }).first()), "the chat was queued for a summary");
  await until(async () => {
    await server.bots.compaction.runOne();
    return Boolean(await knex("agent_summaries").where({ conversation_id: chatId }).first());
  }, "the chat's summary was written");
  const summary = await knex("agent_summaries").where({ conversation_id: chatId }).first();

  const second = await turn(person, chat, "It's for our neighbours, in a friendly tone.");
  const third = await turn(person, chat, "Make it a little shorter.");
  assert.ok(second.requests.length >= 1 && third.requests.length >= 1, "both replies ask the model");

  // The second turn's request is the first's through Mercbot's notes (the shared start and the bot's), and differs from
  // where the summary is: the history it replaced, sent again in full once.
  const [before, afterSummary] = [first.requests.at(-1), second.requests[0]];
  const difference = firstDifference(before, afterSummary);
  const summaryPart = labelOf(afterSummary, (part) => part.text.includes(summary.summary));
  assert.ok(summaryPart, "the second turn's request has the summary");
  assert.equal(difference.right, summaryPart, `the two first differ where the summary is, at character ${difference.shared}: ${difference.left} against ${difference.right}`);
  assert.ok(!rendered(afterSummary).includes("Turn 1. "), "the summarised turns aren't sent again");

  // The third begins with the second's last request and its output, byte for byte: nothing before the history moved.
  const last = second.requests.at(-1);
  const output = { role: "assistant", content: second.reply, reasoning_content: THINKING };
  const through = rendered({ ...last, messages: [...last.messages, output] }).slice(0, -"<｜Assistant｜><think>".length);
  const next = rendered(third.requests[0]);
  const after3 = firstDifference({ ...last, messages: [...last.messages, output] }, third.requests[0]);
  assert.ok(next.startsWith(through), `the third turn begins with the second's last request and its output: they first differ at ${after3.shared} of ${through.length}, in ${after3.left} against ${after3.right}`);
  assert.equal(third.requests[0].prompt_cache_key, last.prompt_cache_key, "under the same key");
  // One summary: what it kept is within 40,000 tokens, so no turn since queued another.
  assert.equal(Number((await knex("agent_summaries").where({ conversation_id: chatId }).count())[0].count), 1, "one summary");
  assert.equal(await knex("agent_summary_queue").where({ conversation_id: chatId }).first(), undefined, "none queued");
});
