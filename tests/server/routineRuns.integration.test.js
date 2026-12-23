import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { APICallError } from "ai";
import { claimedWork } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { RunTakenOver } from "../../packages/bots/src/server/runLease.js";
import { refuseWork } from "../../packages/account/src/server/meter.js";

// What a bot says in place of the work its copy refused before it started (meter.js refuseWork).
const PAUSED_NOTICE = "(My home's work is paused, so I didn't do this.)";
// What a routine's bot says when a run fails (backgroundRuns.js), and when the fifth in a row pauses it (runLease.js).
const FAILED_RUN = "I couldn't finish my routine \"Morning news\" this time, because something went wrong on my side. I'll try again at the next scheduled time.";
const PAUSED_ROUTINE = "I've paused my routine \"Morning news\", because its last 5 runs failed in a row. It won't run again until you resume it: " +
  "switch it back on under Recurring tasks in this chat's details (only the person who set it up can), or ask me to resume it. A run that works starts the count again.";
const refusal = () => refuseWork("This home's work is paused.", { code: "work_paused", notice: PAUSED_NOTICE });

// Routines that keep failing pause (docs/usage-tracking-design.md, question 4), and runs whose server
// stopped are taken over once (D-59, D-15), against the disposable test database. A task waiting for
// an app is connectFollowUps.integration.test.js's.

/**
 * The turns with `reply` for the model, and Pat's bot in their direct chat: its routines are in the bot's seat there,
 * made by Pat.
 */
async function setup(context, reply) {
  const kit = await startChatTurns(context, { reply });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [botId] = await botsOf(kit, homeId, pat, ["Routines"]);
  const { id: chat, chatBotIds } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId } });
  const bot = { id: botId, workspace_id: homeId, user_id: pat, conversation_id: chat, chat_bot_id: chatBotIds.get(botId) };
  /** The routine runner's own options, as it claims in every home. */
  const runner = { context: kit.systemContext("routine runner") };
  return { knex: kit.knex, bots: kit.turns, records: kit.records, userId: pat, bot, runner };
}

/** A routine in the bot's chat, made by its person, due now unless `fields` say otherwise. */
async function routineOf(knex, bot, fields = {}) {
  const [row] = await knex("bot_routines").insert({
    workspace_id: bot.workspace_id,
    chat_bot_id: bot.chat_bot_id,
    made_by: bot.user_id,
    name: "Morning news",
    schedule: "Every day at 8",
    instructions: "Tell me the news.",
    cron: "0 8 * * *",
    timezone: "UTC",
    next_run_at: knex.raw("now() + interval '1 day'"),
    ...fields
  }).returning("*");
  return row;
}

/** The routine as its runner hands it over once it has claimed a run of it (a new run id and lease). */
async function claimedRun(knex, id, attempts = 1) {
  const [row] = await knex("bot_routines")
    .where({ id })
    .update({ run_id: randomUUID(), run_attempts: attempts, run_lease_until: knex.raw("now() + interval '90 seconds'") })
    .returning("*");
  return claimedWork(row);
}

const botTexts = async (knex, bot) =>
  (await knex("messages").where({ conversation_id: bot.conversation_id, role: "bot", kind: "text" }).orderBy("id")).map(
    (row) => row.body.text
  );
// The paused home's line (D-73): Mercbot's own, once while it's the chat's latest line.
const pausedLines = async (knex, bot) =>
  (await knex("messages").where({ conversation_id: bot.conversation_id, role: "system", kind: "event" }).orderBy("id"))
    .filter((row) => row.body.paused)
    .map((row) => row.body.text);

test("a routine pauses after five failed runs in a row, says how to resume it, and a run that works starts the count again", async (context) => {
  let failing = true;
  let refused = false;
  const { knex, bot, bots } = await setup(context, async () => {
    if (refused) throw refusal();
    if (failing) throw new Error("The model is down.");
    return { text: "Here's the news.", transcript: [] };
  });
  const routine = await routineOf(knex, bot);
  for (let run = 1; run <= 4; run += 1) await bots.runRoutine(await claimedRun(knex, routine.id));
  let stored = await knex("bot_routines").where({ id: routine.id }).first();
  assert.deepEqual([stored.failures, stored.enabled, stored.run_id], [4, true, null], "four failures in a row; each run ended");
  assert.deepEqual(await botTexts(knex, bot), Array(4).fill(FAILED_RUN));

  await bots.runRoutine(await claimedRun(knex, routine.id));
  stored = await knex("bot_routines").where({ id: routine.id }).first();
  assert.deepEqual([stored.failures, stored.enabled, stored.next_run_at], [5, false, null], "the fifth pauses it");
  assert.deepEqual(await botTexts(knex, bot), [...Array(4).fill(FAILED_RUN), PAUSED_ROUTINE], "the fifth says it paused instead");
  const event = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "event" }).orderBy("id", "desc").first();
  assert.deepEqual([event.body.text, event.body.name, event.body.detail], [
    "Paused routine",
    "Morning news",
    "\"Morning news\" paused itself after 5 failed runs in a row. The person who set it up can switch it back on under Recurring tasks in Chat details."
  ], "the line says who resumes it, and where");

  // Resumed (the Routines switch, B's, starts the count again), four failures in: a run that works starts it again too.
  await knex("bot_routines").where({ id: routine.id }).update({ enabled: true, failures: 4 });

  // A run its copy refuses (D-73) isn't the routine failing: it says so once, and doesn't pause it.
  refused = true;
  await bots.runRoutine(await claimedRun(knex, routine.id));
  const said = (await botTexts(knex, bot)).length;
  await bots.runRoutine(await claimedRun(knex, routine.id));
  stored = await knex("bot_routines").where({ id: routine.id }).first();
  assert.equal(stored.enabled, true, "refused work doesn't pause a routine");
  assert.deepEqual(await pausedLines(knex, bot), [PAUSED_NOTICE], "Mercbot says so, once: the next run refused says nothing more");
  assert.equal((await botTexts(knex, bot)).length, said, "and the bot says nothing");
  refused = false;
  await knex("bot_routines").where({ id: routine.id }).update({ failures: 3 });
  failing = false;
  await bots.runRoutine(await claimedRun(knex, routine.id));
  stored = await knex("bot_routines").where({ id: routine.id }).first();
  assert.equal(stored.failures, 0, "a run that works starts the count again");
  assert.equal((await botTexts(knex, bot)).at(-1), "Here's the news.");
});

test("Apps tasks and watches its copy refuses (D-73) say so once between them", async (context) => {
  const { knex, userId, bot, bots } = await setup(context, async () => {
    throw refusal();
  });
  // Queued jobs as the Apps job runner claims them (apps.jobs), in the bot's home.
  const job = (kind, watchId = null) => claimedWork({
    workspace_id: bot.workspace_id,
    kind,
    ...(kind === "task" ? { bot_id: bot.id, chat_bot_id: null } : { chat_bot_id: bot.chat_bot_id }),
    user_id: userId,
    watch_id: watchId,
    title: "Task from Test",
    prompt: `Do ${kind}`
  });
  // Refused part-way, each ends as it does in a home whose work is paused already: unfailed, with the notice (the owner,
  // 2026-11-12).
  for (const [kind, watchId] of [["watch", "1"], ["watch", "1"], ["task", null]]) await bots.runAppTask(job(kind, watchId));
  assert.deepEqual(await pausedLines(knex, bot), [PAUSED_NOTICE]);
  assert.deepEqual(await botTexts(knex, bot), []);
});

test("a routine run whose server stopped is taken over once, carries on from its steps, and only the new run posts", async (context) => {
  let release;
  const stuck = new Promise((resolve) => { release = resolve; });
  const seen = [];
  let stepSaved;
  const saved = new Promise((resolve) => { stepSaved = resolve; });
  const { knex, bot, runner, bots, records } = await setup(context, async (_bot, history, _tools, _state, prompt, options) => {
    seen.push({ history, prompt });
    if (seen.length === 1) {
      // The first server saves a step, then stops answering (its machine went away).
      await options.onSteps([{ role: "assistant", content: "Looked up the news." }]);
      stepSaved();
      await stuck;
      return { text: "The first server's news.", transcript: [] };
    }
    return { text: "The news, carried on.", transcript: [] };
  });
  const routine = await routineOf(knex, bot, { next_run_at: knex.raw("now() - interval '1 minute'") });
  const first = await records.work.claimRoutine(() => new Date(Date.now() + 86_400_000).toISOString(), 90, runner);
  assert.equal(String(first.id), String(routine.id));
  assert.equal(await records.work.claimRoutine(() => null, 90, runner), null, "a routine with a run going isn't due again");
  const running = bots.runRoutine(first);
  await saved;
  assert.equal(await records.work.claimStalledRoutine(90, runner), null, "a run whose lease holds isn't taken over");

  // Its lease lapses: another server takes the run over, once, with a new run id.
  await knex("bot_routines").where({ id: routine.id }).update({ run_lease_until: knex.raw("now() - interval '1 second'") });
  const second = await records.work.claimStalledRoutine(90, runner);
  assert.equal(String(second.id), String(routine.id));
  assert.notEqual(second.runId, first.runId);
  assert.equal(second.runAttempts, 2);
  assert.equal(await records.work.claimStalledRoutine(90, runner), null, "taken over once");
  assert.equal(await records.work.renewRoutineRun(first, 90, runner), false, "the first server's heartbeat finds the run gone");
  await bots.runRoutine(second);
  assert.deepEqual(seen[1].history.at(-1).body.transcript, [{ role: "assistant", content: "Looked up the news." }], "it carries on from the saved step");

  // The first server comes back to life: its result is never posted.
  release();
  await running;
  assert.deepEqual(await botTexts(knex, bot), ["The news, carried on."]);
  const stored = await knex("bot_routines").where({ id: routine.id }).first();
  assert.deepEqual([stored.run_id, stored.failures], [null, 0], "the run ended once, as a success");
});

test("a stopped run its routine no longer wants ends unrun, and one tried three times is given up as failed", async (context) => {
  const replies = [];
  const { knex, bot, runner, bots, records } = await setup(context, async () => {
    replies.push(1);
    return { text: "Ran.", transcript: [] };
  });
  // Paused while its run was lost: the run ends, and nothing runs.
  const paused = await routineOf(knex, bot, { enabled: false });
  await knex("bot_routines").where({ id: paused.id }).update({ run_id: randomUUID(), run_attempts: 1, run_lease_until: knex.raw("now() - interval '1 second'") });
  const superseded = await records.work.claimStalledRoutine(90, runner);
  assert.deepEqual([String(superseded.id), superseded.superseded], [String(paused.id), true]);
  assert.equal((await knex("bot_routines").where({ id: paused.id }).first()).run_id, null);

  // A run whose server stopped three times: the fourth try gives it up as a failure.
  const routine = await routineOf(knex, bot);
  await bots.runRoutine(await claimedRun(knex, routine.id, 4));
  assert.equal(replies.length, 0, "it isn't run a fourth time");
  const stored = await knex("bot_routines").where({ id: routine.id }).first();
  assert.deepEqual([stored.run_id, stored.failures], [null, 1]);
  assert.deepEqual(await botTexts(knex, bot), [FAILED_RUN]);
});

test("a run that loses its lease stops at its next step: it posts nothing, and its run, a one-off's too, is left to the server holding it", async (context) => {
  let modelAsked;
  const asked = new Promise((resolve) => { modelAsked = resolve; });
  // As the agent loop does: a model call ends at once when the run's signal aborts, with its reason.
  const { knex, bot, bots } = await setup(context, (_bot, _history, _tools, _state, _prompt, options) => {
    modelAsked();
    return new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true }));
  });
  const routine = await routineOf(knex, bot, { once: true });
  const claimed = await claimedRun(knex, routine.id);
  const lease = new AbortController();
  const running = bots.runRoutine(claimed, lease.signal);
  await asked;
  // Another server took the run over (this one was paused): its heartbeat finds out and stops it.
  const theirs = randomUUID();
  await knex("bot_routines").where({ id: routine.id }).update({ run_id: theirs });
  lease.abort(new RunTakenOver(`Routine ${routine.id} ("Morning news")`));
  await running;
  assert.deepEqual(await botTexts(knex, bot), [], "nothing posted");
  const stored = await knex("bot_routines").where({ id: routine.id }).first();
  assert.ok(stored, "a one-off stopped for its lease isn't removed");
  assert.deepEqual([stored.run_id, stored.failures], [theirs, 0], "the other server's run is untouched and nothing counts as failed");
});

test("a one-off routine whose run fails says it won't run again and is removed", async (context) => {
  context.mock.method(console, "error", () => {});
  const { knex, bot, bots } = await setup(context, async () => {
    throw new Error("The model is down.");
  });
  const routine = await routineOf(knex, bot, { once: true });
  await bots.runRoutine(await claimedRun(knex, routine.id));
  assert.deepEqual(await botTexts(knex, bot), [
    "I couldn't do my one-off routine \"Morning news\", because something went wrong on my side, so it won't run again: " +
      "ask me to set it up again if you still need it."
  ]);
  const events = await knex("messages").where({ conversation_id: bot.conversation_id, role: "system", kind: "event" }).orderBy("id");
  assert.deepEqual(events.map((row) => [row.body.text, row.body.detail]), [
    ["Routine removed", "The one-off routine \"Morning news\" didn't finish and was removed."]
  ]);
  assert.equal(await knex("bot_routines").where({ id: routine.id }).first(), undefined, "the one-off is gone");
});

test("a routine whose model call fails logs one line with the provider's status, never the request it sent", async (context) => {
  const logged = context.mock.method(console, "error", () => {});
  const { knex, bot, bots } = await setup(context, async () => {
    throw new APICallError({
      message: "Invalid API key",
      url: "https://models.example/v1/chat/completions",
      requestBodyValues: { messages: [{ role: "user", content: "My passport number is X1234567" }] },
      statusCode: 401,
      isRetryable: false
    });
  });
  const routine = await routineOf(knex, bot);
  await bots.runRoutine(await claimedRun(knex, routine.id));
  const ours = logged.mock.calls.filter((call) => String(call.arguments[0]).includes(`Routine ${routine.id} `)).map((call) => call.arguments);
  assert.deepEqual(ours, [[`Routine ${routine.id} ("Morning news") failed: its model call failed (status 401): Invalid API key`]], "one line, without the error and its request");
});
