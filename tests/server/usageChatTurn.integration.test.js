import assert from "node:assert/strict";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createMeter, createMeteredFetch } from "../../packages/account/src/server/meter.js";
import { createUsageRecorder } from "../../packages/account/src/server/usage.js";
import { newHome, newPeople, newStamp } from "../support/homes.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Which AI path a call was on (D-73, amended 7 Dec 2026): each call's row names the chat it was for, what kind of chat
// that is, the app whose chat it is, and the person's message whose turn caused it, carried by the meter's track() to
// every call made inside the work, nested work included.

/** A home of its own with a person and a bot, and a meter recording into the test database through Mercbot's recorder. */
async function setup(context) {
  const knex = await connectTestDatabase();
  // The file's own copy of the database: its people and home stay until the copy goes.
  const stamp = newStamp();
  const [personId] = await newPeople({ knex }, ["Tia"], { stamp });
  const { homeId } = await newHome({ knex }, personId, { ownerMember: false, name: `Turns ${stamp}`, slug: "turns", stamp });
  const [bot] = await knex("bots").insert({ made_by: personId, workspace_id: homeId, name: "Scout", color: "#1E86FC" }).returning("*");
  const { features } = await ownedHandles(knex, context, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  context.after(() => knex.destroy());
  const directory = {
    botMaker: async (botId) => (String(botId) === String(bot.id) ? { madeBy: personId, workspaceId: homeId, name: bot.name } : null)
  };
  const recorder = createUsageRecorder({ resources, systemContext, directory });
  const meter = createMeter({ recorder });
  // The provider's stand-in: every call answers with its figures.
  const answer = async () => new Response(JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 2 } }), { headers: { "content-type": "application/json" } });
  const client = (purpose) => createMeteredFetch({}, "together", { kind: "premium", purpose }, answer);
  const call = (purpose = "chat") => client(purpose)("https://stand-in.invalid/v1/chat/completions", { method: "POST", body: "{}" });
  const rows = () => knex("usage_events").where({ workspace_id: homeId }).orderBy("id")
    .select("purpose", "chat_id", "chat_kind", "app_id", "turn_id");
  return { knex, meter, recorder, call, rows, homeId, personId, botId: String(bot.id) };
}

/** A row's chat and turn, as strings, for exact comparison. */
const placed = (row) => [row.purpose, row.chat_id === null ? null : String(row.chat_id), row.chat_kind, row.app_id, row.turn_id === null ? null : String(row.turn_id)];

test("a call tracked for a chat and a person's message is recorded with its chat, its kind of chat, its app and its turn", async (context) => {
  const { meter, call, rows, personId, botId, homeId } = await setup(context);
  const who = { userId: personId, botId, workspaceId: homeId };
  await meter.track({ ...who, chatId: "41", chatKind: "direct", turnId: "9001" }, () => call());
  await meter.track({ ...who, chatId: "42", chatKind: "room", turnId: "9002" }, () => call());
  await meter.track({ ...who, chatId: "43", chatKind: "app", appId: "app_7Kq2", turnId: "9003" }, () => call());
  assert.deepEqual((await rows()).map(placed), [
    ["chat", "41", "direct", null, "9001"],
    ["chat", "42", "room", null, "9002"],
    ["chat", "43", "app", "app_7Kq2", "9003"]
  ]);
});

test("every call one person's message causes, in nested work too, shares its turn and its chat", async (context) => {
  const { meter, call, rows, personId, botId, homeId } = await setup(context);
  await meter.track({ userId: personId, botId, workspaceId: homeId, chatId: "51", chatKind: "room", turnId: "9100" }, async () => {
    await call();
    // The reply's tool loop, a picture and a browser step, each run as work of its own inside the turn.
    await meter.track({ purpose: "tool_loop" }, () => call());
    await meter.track({ botId }, () => call("pictures"));
    await meter.track({}, async () => meter.track({}, () => call("browser")));
  });
  assert.deepEqual((await rows()).map(placed), [
    ["chat", "51", "room", null, "9100"],
    ["tool_loop", "51", "room", null, "9100"],
    ["pictures", "51", "room", null, "9100"],
    ["browser", "51", "room", null, "9100"]
  ]);
});

test("work inside a turn that names another chat is recorded for that chat alone, still in the turn", async (context) => {
  const { meter, call, rows, personId, botId, homeId } = await setup(context);
  await meter.track({ userId: personId, botId, workspaceId: homeId, chatId: "61", chatKind: "app", appId: "app_X", turnId: "9200" }, async () => {
    await meter.track({ chatId: "62", chatKind: "direct" }, () => call());
    await meter.track({ turnId: null }, () => call());
  });
  assert.deepEqual((await rows()).map(placed), [
    ["chat", "62", "direct", null, "9200"],
    ["chat", "61", "app", "app_X", null]
  ]);
});

test("a call site's purpose names its calls on the work's own model; a call on another path or a warm-up keeps its own", async (context) => {
  const { meter, call, rows, personId, botId, homeId } = await setup(context);
  await meter.track({ userId: personId, botId, workspaceId: homeId, work: "build", purpose: "title" }, async () => {
    await call("build");
    await call("browser");
    await call("warm_up");
  });
  await meter.track({ userId: personId, botId, workspaceId: homeId, work: "background" }, () => call("background"));
  assert.deepEqual((await rows()).map((row) => row.purpose), ["title", "browser", "warm_up", "background"]);
});

test("track refuses a chat kind, an id or a purpose it doesn't know, before any work runs", async (context) => {
  const { meter } = await setup(context);
  let ran = 0;
  const work = () => {
    ran += 1;
  };
  for (const bad of [{ chatKind: "public" }, { chatId: "chat-1" }, { turnId: "0" }, { appId: "x".repeat(25) }, { purpose: "Reply Now" }, { purpose: "a".repeat(21) }]) {
    // Each refusal names the field and the value it was given.
    const [[field, value]] = Object.entries(bad);
    assert.throws(() => meter.track(bad, work), { name: "TypeError", message: `track() was given a ${field} it doesn't know: ${JSON.stringify(value)}.` }, JSON.stringify(bad));
  }
  assert.equal(ran, 0);
});

test("a call for no chat and no message is recorded with none", async (context) => {
  const { meter, recorder, call, rows, personId, botId, homeId } = await setup(context);
  await meter.track({ userId: personId, botId, workspaceId: homeId, work: "background" }, () => call("background"));
  // A copy's recorder, or a call opened before these existed, gives none of them.
  await recorder.finish(await recorder.open({ userId: personId, botId, work: "chat", provider: "together" }), { state: "done" });
  assert.deepEqual((await rows()).map(placed), [["background", null, null, null, null], ["chat", null, null, null, null]]);
});

test("a row written as before the chat and turn columns stays valid, with none of them", async (context) => {
  const { knex, rows, homeId } = await setup(context);
  // The insert the release before this one makes (usage.js eventRow before 7 Dec 2026).
  await knex("usage_events").insert({
    workspace_id: homeId, user_id: null, bot_id: null, bot_name: null, kind: "premium", purpose: "chat", state: "done", served_by: "together",
    shared_start: false, cache_hit_tokens: 0, cache_miss_tokens: 10, output_tokens: 2, images: 0, seconds: 0, cost_nano: null, created_at: new Date().toISOString()
  });
  assert.deepEqual((await rows()).map(placed), [["chat", null, null, null, null]]);
});

test("the table refuses a chat kind it doesn't know, a chat without its kind and an app outside an app's chat", async (context) => {
  const { knex, homeId } = await setup(context);
  const row = (path) => ({ workspace_id: homeId, kind: "premium", purpose: "chat", state: "done", created_at: new Date().toISOString(), ...path });
  for (const path of [{ chat_id: 1, chat_kind: "public" }, { chat_id: 1 }, { chat_kind: "room" }, { chat_id: 1, chat_kind: "room", app_id: "app_X" }, { chat_id: 1, chat_kind: "app" }]) {
    await assert.rejects(knex("usage_events").insert(row(path)), /ck_usage_events_chat/u, JSON.stringify(path));
  }
  await knex("usage_events").insert(row({ chat_id: 1, chat_kind: "app", app_id: "app_X", turn_id: 2 }));
});

test("the recorder keeps no chat it can't name whole, and still records the call", async (context) => {
  const { recorder, rows, personId, botId } = await setup(context);
  for (const path of [{ chatId: "7", chatKind: "public" }, { chatId: "7" }, { chatId: "7", chatKind: "app" }, { chatId: "x", chatKind: "room", turnId: "y" }]) {
    await recorder.finish(await recorder.open({ userId: personId, botId, provider: "together", ...path }), { state: "done" });
  }
  assert.deepEqual((await rows()).map(placed), Array(4).fill(["chat", null, null, null, null]));
});
