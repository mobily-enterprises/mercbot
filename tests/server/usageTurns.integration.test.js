import assert from "node:assert/strict";
import test from "node:test";
import { createMeter, createMeteredFetch, currentWork } from "../../packages/account/src/server/meter.js";
import { estimateAtProvider } from "../../packages/account/src/server/cost.js";
import { HISTORY_LIMITS } from "../../packages/bots/src/server/botHistory.js";
import { HISTORY_CUT_TOKENS } from "../../packages/bots/src/server/botAgent.js";
import { askingChat, settle } from "../support/botRequestChats.mjs";
import { botsOf, FREE_RECORDER, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { claimedWork } from "../support/botRecords.mjs";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";

// The turn every AI call belongs to (D-73, amended 7 Dec 2026, the "after" cost run): work no person's message of its own
// starts still names the turn that caused it. A request one bot asks another in a person's turn, and the asking bot
// hearing back, are that turn's, wherever their steps run; a routine's run is a turn of its own; a chat's summary is
// the turn of the reply that called for it. Against the disposable test database, with a meter whose recorder keeps
// what each call was opened with, and stand-in replies and summaries that make their calls through it.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

// The provider's stand-in: every call answers with its figures.
const answer = async () => new Response(JSON.stringify({ usage: { prompt_tokens: 10, completion_tokens: 2 } }), { headers: { "content-type": "application/json" } });
/** One call through the meter, as a client of `purpose`'s work records it (the reply's model: its work's own name). */
const call = (purpose) => createMeteredFetch({}, "together", { kind: "premium", purpose }, answer)("https://stand-in.invalid/v1/chat/completions", { method: "POST", body: "{}" });

/** A meter whose recorder keeps what each call was opened with. */
function recordingMeter() {
  const opened = [];
  const meter = {
    ...createMeter({ recorder: { ...FREE_RECORDER, open: async (what) => (opened.push(what), { id: String(opened.length) }) } }),
    pausedMessage: async () => null,
    estimateNano: estimateAtProvider,
    countTaskRun: async () => true,
    taskCosts: async () => []
  };
  return { meter, opened };
}

/** The id of the newest message a person wrote in a chat: the turn its reply is. */
const latestAsked = async (knex, chatId) => String((await knex("messages").where({ conversation_id: chatId, role: "user" }).orderBy("id", "desc").first()).id);

test("a request asked in a person's turn records the asked bot's calls and the asker hearing back in that turn, on whichever server runs them", async (context) => {
  const { meter, opened } = recordingMeter();
  const f = await askingChat(context, ["Longhand", "Planner"], {
    meter,
    checkClaims: null,
    // Each step is taken up as another server takes it up: never inside the turn that asked.
    records: (records) => ({
      ...records,
      work: { ...records.work, claimRequest: async (...args) => (meter.currentMeter()?.turnId ? null : records.work.claimRequest(...args)) }
    }),
    reply: async (current, _history, tools, _state, prompt) => {
      await call(currentWork());
      if (String(current.id) === String(f.bots.Longhand.id) && !prompt) await tools.askBot.execute({ bot: f.name("Planner"), brief: "Find a free evening." });
      if (String(current.id) === String(f.bots.Planner.id)) await tools.answerRequest.execute({ answer: "Thursday is free." });
      return { text: "Done.", transcript: [] };
    }
  });
  await f.ask("Ask Planner for a free evening");
  await settle(f);
  const turn = await latestAsked(f.knex, f.chat);
  const [longhand, planner] = [String(f.bots.Longhand.id), String(f.bots.Planner.id)];
  assert.deepEqual(opened.map((what) => [what.work, String(what.botId), what.chatId, what.turnId]), [
    ["reply", longhand, f.chat, turn],
    ["bot_request", planner, f.chat, turn],
    ["request_answer", longhand, f.chat, turn]
  ]);
  assert.equal(String((await f.knex("bot_requests").where({ conversation_id: f.chat }).first()).turn_id), turn, "the request keeps the turn that asked it");
});

/** Pat's home and chat with Memo, its turns with `options`. */
async function memoChat(context, options) {
  const kit = await startChatTurns(context, options);
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [memo] = await botsOf(kit, homeId, pat, ["Memo"]);
  const { id: chat, chatBotIds } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: memo } });
  return { kit, homeId, pat, memo, chat, seat: chatBotIds.get(String(memo)) };
}

test("each run of a routine is a turn of its own, every call of the run in it, made from its run's id and past any message's", async (context) => {
  const { meter, opened } = recordingMeter();
  const { kit, homeId, pat, chat, seat } = await memoChat(context, {
    meter,
    checkClaims: null,
    reply: async () => {
      await call(currentWork());
      await call(currentWork());
      return { text: "Checked.", transcript: [] };
    }
  });
  const runs = ["0f0e0d0c-0b0a-4908-8706-050403020100", "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d"];
  const [routine] = await kit.knex("bot_routines").insert({
    workspace_id: homeId, chat_bot_id: seat, made_by: pat, name: "Check", schedule: "Every hour", instructions: "Check the news.",
    cron: "0 * * * *", timezone: "UTC", next_run_at: kit.knex.raw("now() + interval '1 hour'")
  }).returning("*");
  for (const runId of runs) {
    const [claimed] = await kit.knex("bot_routines").where({ id: routine.id })
      .update({ run_id: runId, run_attempts: 1, run_lease_until: kit.knex.raw("now() + interval '90 seconds'") }).returning("*");
    await kit.turns.runRoutine(claimedWork(claimed));
    await kit.drain();
  }
  assert.deepEqual(opened.map((what) => [what.work, what.chatId, what.turnId]), [
    ["routine", chat, "4520152650222346"],
    ["routine", chat, "4520152650222346"],
    ["routine", chat, "4681388789130742"],
    ["routine", chat, "4681388789130742"]
  ]);
});

// A message's words of about `tokens` tokens (four characters each, as the summaries count them).
const long = (label, tokens) => `${label} ${"More detail. ".repeat(Math.ceil((tokens * 4) / 13))}`;

test("a chat's summary queued after a reply records the turn of the person's message that reply answered", async (context) => {
  const { meter, opened } = recordingMeter();
  const { kit, homeId, pat, chat } = await memoChat(context, {
    meter,
    checkClaims: null,
    summarize: async () => (await call(currentWork()), "SUMMARY"),
    reply: async () => ({ text: "Noted.", transcript: [] })
  });
  // Two long messages: past compactAt (80,000), within summariseNowAt (100,000), so the reply queues the summary.
  for (const label of ["Day 1.", "Day 2."]) await seedMessage(kit.knex, { homeId, chatId: chat, userId: pat, body: { text: long(label, HISTORY_LIMITS.compactAt / 2 + 5000) } });
  const sent = await kit.turns.chat.sendMessage(chat, { text: "Note it down.", clientId: `s-${Date.now()}` }, kit.as(pat, homeId));
  await kit.turns.chat.reply(chat, { afterMessageId: sent.messages[0].id }, undefined, kit.as(pat, homeId));
  await kit.drain();
  assert.ok(await kit.knex("agent_summary_queue").where({ conversation_id: chat }).first(), "the reply queued a summary");
  opened.length = 0;
  // Written by whichever server claims it, outside the turn.
  assert.equal(await kit.turns.compaction.runOne(), true);
  assert.deepEqual(opened.map((what) => [what.work, what.chatId, what.chatKind, what.turnId]), [["summary", chat, "direct", String(sent.messages[0].id)]]);
});

test("a chat's summary written before a reply records that reply's turn", async (context) => {
  const { meter, opened } = recordingMeter();
  const { kit, homeId, pat, memo, chat } = await memoChat(context, {
    meter,
    checkClaims: null,
    summarize: async () => (await call(currentWork()), "SUMMARY"),
    reply: async () => (await call(currentWork()), { text: "14 March.", transcript: [] })
  });
  // Past the most a reply reads without one, so the reply summarises first.
  const day = Math.ceil(HISTORY_CUT_TOKENS / 3) + 5000;
  for (let n = 0; n < 3; n += 1) {
    await seedMessage(kit.knex, { homeId, chatId: chat, userId: pat, body: { text: long(`Day ${n}.`, day) } });
    await seedMessage(kit.knex, { homeId, chatId: chat, botId: memo, body: { text: "Noted." } });
  }
  const sent = await kit.turns.chat.sendMessage(chat, { text: "When is Lucia's birthday?", clientId: `b-${Date.now()}` }, kit.as(pat, homeId));
  await kit.turns.chat.reply(chat, { afterMessageId: sent.messages[0].id }, undefined, kit.as(pat, homeId));
  await kit.drain();
  const turn = String(sent.messages[0].id);
  assert.deepEqual(opened.map((what) => [what.work, what.chatId, what.turnId]), [["summary", chat, turn], ["reply", chat, turn]]);
});
