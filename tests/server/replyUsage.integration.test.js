import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { defineProvider } from "@jskit-ai/kernel/shared/capabilities";
import { createServerWith } from "../../server.js";
import { THINKING, startStandInModel } from "../../tools/standInModel.mjs";
import { checkCopyEnv, signUpPerson } from "../support/templateCheck.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// A bot's reply, through the routes, on the stand-in model (MERCBOT_TEST_AI_URL, D-83): each of its AI calls is
// recorded for the home, person and bot with what it cost at its provider (D-56, D-73), and however much the home has
// used, the next reply is never refused or paused.

const settings = Object.freeze({
  ...testServerEnv(),
  AUTH_LOCAL_SESSION_SECRET: "reply-usage-test-only-session-secret",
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
let standIn;
let dataDir;
let knex;
let person;
// The server's own bots, as its features made them: the test waits for their background work (drain).
const server = {};

before(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "mercbot-reply-usage-"));
  standIn = await startStandInModel();
  const runtimeEnv = await checkCopyEnv({ ...settings, MERCBOT_TEST_AI_URL: standIn.url }, { database: process.env.DB_NAME, dataDir });
  const ServerProbe = defineProvider({
    id: "test.reply-usage.server",
    requires: { bots: "mercbot.bots" },
    setup: ({ bots }) => void Object.assign(server, { bots })
  });
  app = await createServerWith({ runtimeEnv, providers: [ServerProbe] });
  knex = await connectTestDatabase();
  person = await signUpPerson(app);
});

after(async () => {
  await app?.close();
  await knex?.destroy();
  await standIn?.stop();
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

/**
 * Says something to the bot and waits for its reply; the reply's messages. The reply runs in the server's background
 * work, which the test waits for (its drain); a reply that was pending is there once that work is done.
 */
async function talk(chat, text) {
  const sent = await person.request("POST", `${chat}/messages`, { json: { text, clientId: randomUUID() } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const json = { afterMessageId: sent.body.messages.at(-1).id, timeZone: "Europe/London", language: "en" };
  const ask = async () => {
    const answer = await person.request("POST", `${chat}/reply`, { json });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer;
  };
  let answer = await ask();
  await server.bots.drain(REPLY_BOUND_MS);
  if (answer.body.pending) answer = await ask();
  assert.equal(answer.body.pending, undefined, "the reply came within a minute");
  return answer.body.messages;
}

/** A new bot of the person's from the library, and its direct chat with them, which the page opens next (D-112). */
async function botAndChat(base) {
  const added = await person.request("POST", `${base}/bots/from-template`, { json: { slug: "brand-voice-editor" } });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const { bot } = added.body;
  const direct = await person.request("POST", `${base}/bots/${bot.id}/direct`);
  assert.equal(direct.status, 200, JSON.stringify(direct.body));
  return { bot, chatId: direct.body.chat.id, chat: `${base}/chats/${direct.body.chat.id}` };
}

test("a bot's reply records each AI call's cost as its provider reported it, else unknown, counted apart in the day's totals", async () => {
  const base = `/api/w/${person.home}`;
  const { bot, chat } = await botAndChat(base);

  const first = await talk(chat, "Hello! Our brand is calm, plain and friendly.");
  assert.deepEqual(first.map((message) => [message.role, message.kind]), [["bot", "text"]], "the bot replied");
  const recorded = await knex("usage_events").where({ bot_id: bot.id }).orderBy("id");
  // Each step on the premium AI a chat reply runs on, with the stand-in's own figures (100 tokens in, 20 out, none
  // cached), and no cost: the stand-in reports none, so it's unknown, never $0 (D-272: Mercbot keeps no price list).
  assert.deepEqual(
    recorded.map((call) => [call.state, call.served_by, Number(call.cache_hit_tokens), Number(call.cache_miss_tokens), Number(call.output_tokens), call.cost_nano]),
    Array(2).fill(["done", "together", 0, 100, 20, null]),
    "its AI calls were recorded: the stand-in's two steps"
  );
  const daily = await knex("usage_daily").where({ workspace_id: recorded[0].workspace_id, bot_id: bot.id }).sum({ cost: "cost_nano", unknown: "unknown_cost_calls" }).first();
  assert.deepEqual([Number(daily.cost), Number(daily.unknown)], [0, 2]);
});

test("a home that has used a fortune this month is never refused a reply, and Spending has nothing to act on", async () => {
  const base = `/api/w/${person.home}`;
  const { bot, chat } = await botAndChat(base);
  const homeId = (await knex("bots").where({ id: bot.id }).first("workspace_id")).workspace_id;
  await knex("usage_monthly").insert({ workspace_id: homeId, month: `${new Date().toISOString().slice(0, 7)}-01`, bot_id: 0, user_id: 0, kind: "premium", calls: 1, cost_nano: 1e15 });
  const replied = await talk(chat, "Please make this friendlier: Your order has shipped.");
  assert.deepEqual(replied.map((message) => [message.role, message.kind]), [["bot", "text"]], "the bot replied");
  assert.equal((await knex("usage_events").where({ bot_id: bot.id })).length, 2, "and its calls were recorded");
  const usage = await person.request("GET", `${base}/usage`);
  const spent = await knex("usage_events").where({ workspace_id: homeId }).sum({ cost: "cost_nano" }).first();
  assert.deepEqual([usage.status, usage.body.note, usage.body.attention, usage.body.action, usage.body.monthNano], [200, null, false, null, 1e15 + Number(spent.cost)]);
});

test("a bot's reply keeps what it thought at each step, in its chat, outside production (D-178)", async () => {
  const { bot, chatId, chat } = await botAndChat(`/api/w/${person.home}`);
  const replied = await talk(chat, "Hello! Our brand is warm and short.");
  assert.deepEqual(replied.map((message) => [message.role, message.kind]), [["bot", "text"]], "the bot replied");
  const kept = await knex("bot_thoughts").where({ bot_id: bot.id }).orderBy("step");
  assert.equal(kept.length, 2, "each of its two steps' thoughts was kept");
  assert.deepEqual(kept.map((row) => [Number(row.step), String(row.chat_id), row.text]), kept.map((_, index) => [index + 1, String(chatId), THINKING]));
});
