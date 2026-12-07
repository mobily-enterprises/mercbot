import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { ACCOUNT_OWNS } from "../../packages/account/src/server/AccountFeature.js";
import { createMeter, createMeteredFetch, sendingFixedStart, sendingSharedStart } from "../../packages/account/src/server/meter.js";
import { createUsageRecorder } from "../../packages/account/src/server/usage.js";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The start each AI call asked to be routed with (D-274, noted 7 Dec 2026): each call's row keeps the
// `prompt_cache_key` it went out with, the shared start's, a path's own or none, so a rehearsal can tell a call that
// sent a different start from one that landed where nothing of the same start was cached.

const MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";
const RULES = "You are a bot in Mercbot. These are your instructions.";

/** The key a start of `name` is routed by, as the meter names it: its model and system text's digest. */
const keyOf = (name, text) => `mercbot-${name}-${createHash("sha256").update(`${MODEL}\n${text}`).digest("hex").slice(0, 24)}`;

/** A home of its own with a person and a bot, and a meter recording into the test database through Mercbot's recorder. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [person] = await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `key-${stamp}`, email: `key-${stamp}@example.com`, username: `key${stamp}`, display_name: "Kai"
  }).returning("id");
  const [home] = await knex("workspaces").insert({ slug: `keys-${stamp}`, name: `Keys ${stamp}`, owner_user_id: person.id, is_personal: false }).returning("id");
  const [bot] = await knex("bots").insert({ made_by: person.id, workspace_id: home.id, name: "Scout", color: "#1E86FC" }).returning("*");
  const { features } = await ownedHandles(knex, context, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  context.after(() => knex.destroy());
  const directory = {
    botMaker: async (botId) => (String(botId) === String(bot.id) ? { madeBy: String(person.id), workspaceId: String(home.id), name: bot.name } : null)
  };
  const meter = createMeter({ recorder: createUsageRecorder({ resources, systemContext, directory }) });
  // The provider's stand-in: every call answers with its figures, and each body it was sent is kept.
  const sent = [];
  const answer = async (_input, init) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 2 } }), { headers: { "content-type": "application/json" } });
  };
  const fetchFor = createMeteredFetch({}, "together", { kind: "premium", purpose: "chat" }, answer);
  /** One call whose first message is the system text `system`, or that has none. */
  const call = (system = RULES) => fetchFor("https://stand-in.invalid/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({ model: MODEL, messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: "Hello" }] })
  });
  const rows = () => knex("usage_events").where({ workspace_id: home.id }).orderBy("id").select("purpose", "shared_start", "start_key");
  return { knex, meter, call, rows, sent, who: { userId: String(person.id), botId: String(bot.id), workspaceId: String(home.id) } };
}

test("each call's row keeps the key it was routed by: the shared start's, a fixed start's, or none", async (context) => {
  const { meter, call, rows, sent, who } = await setup(context);
  const checking = "You check whether a reply claims actions its tools' record doesn't show.";
  await meter.track({ ...who, purpose: "reply" }, () => sendingSharedStart(() => call()));
  await meter.track({ ...who, purpose: "claims_check" }, () => sendingFixedStart("claims-check", () => call(checking)));
  await meter.track({ ...who, purpose: "title" }, () => call());
  assert.deepEqual(sent.map((body) => body.prompt_cache_key ?? null), [keyOf("start", RULES), keyOf("claims-check", checking), null]);
  assert.deepEqual((await rows()).map((row) => [row.purpose, row.shared_start, row.start_key]), [
    ["reply", true, keyOf("start", RULES)],
    ["claims_check", false, keyOf("claims-check", checking)],
    ["title", false, null]
  ]);
});

test("a call routed with the shared start that doesn't send all its warm-up warms keeps the key, not the mark", async (context) => {
  const { meter, call, rows, who } = await setup(context);
  await meter.track({ ...who, purpose: "room_reply" }, () => sendingSharedStart(() => call(), false));
  assert.deepEqual((await rows()).map((row) => [row.purpose, row.shared_start, row.start_key]), [["room_reply", false, keyOf("start", RULES)]]);
});

test("a call meant to send a start that has no system text to name it by goes out with no key and keeps none", async (context) => {
  const { meter, call, rows, sent, who } = await setup(context);
  await meter.track({ ...who, purpose: "browser" }, () => sendingFixedStart("browser-step", () => call("")));
  assert.equal(sent[0].prompt_cache_key, undefined);
  assert.deepEqual((await rows()).map((row) => [row.purpose, row.start_key]), [["browser", null]]);
});

test("a row written as before the start key stays valid, with none", async (context) => {
  const { knex, rows, who } = await setup(context);
  // The insert the release before this one makes (usage.js eventRow before 7 Dec 2026's start key).
  await knex("usage_events").insert({
    workspace_id: who.workspaceId, user_id: null, bot_id: null, bot_name: null, kind: "premium", purpose: "chat", state: "done", served_by: "together",
    shared_start: false, chat_id: null, chat_kind: null, app_id: null, turn_id: null, cache_hit_tokens: 0, cache_miss_tokens: 10, output_tokens: 2,
    images: 0, seconds: 0, cost_nano: null, created_at: new Date().toISOString()
  });
  assert.deepEqual((await rows()).map((row) => [row.purpose, row.start_key]), [["chat", null]]);
});

test("the recorder keeps no key it can't keep whole, and still records the call", async (context) => {
  const { knex, who } = await setup(context);
  const { features } = await ownedHandles(knex, context, { "mercbot.account": ACCOUNT_OWNS });
  const { resources, systemContext } = features["mercbot.account"];
  const recorder = createUsageRecorder({ resources, systemContext, directory: { botMaker: async () => null } });
  for (const startKey of ["k".repeat(81), "two words", 7, ""]) {
    await recorder.finish(await recorder.open({ workspaceId: who.workspaceId, provider: "together", startKey }), { state: "done" });
  }
  const kept = await knex("usage_events").where({ workspace_id: who.workspaceId }).orderBy("id").pluck("start_key");
  assert.deepEqual(kept, [null, null, null, null]);
});
