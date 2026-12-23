import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { RUN_LIMITS } from "@jskit-ai/agent-runtime/server";
import { createTestResourceRuntime } from "@jskit-ai/resource-runtime/test";
import { claimedWork } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memoryTurns, pacerClock } from "../support/appKey.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { within } from "../support/within.mjs";
import { toModelHistory } from "../../packages/bots/src/server/botAgent.js";
import { createAppJobs } from "../../packages/apps/src/server/appJobs.js";
import { withPlatformSearch } from "../../packages/apps/src/server/platformTables.js";
import { appJobResource } from "../../packages/apps/src/server/tableResources.js";
import { createAppRequests } from "../../packages/integrations/src/server/appRequests.js";

// The person's Stop on their bot's work in a chat (D-172): a reply, a goal round, a routine's run and a watch's run each
// stop on the server, mid model call, on the server the Stop reaches at once and on another at the run's next heartbeat.
// The tool the turn would call next never runs, nothing it would say is posted, one "Stopped" line is, and nobody
// carries the run on. Only the person a bot works for stops it. Against the disposable test database; the model is a
// stand-in that streams until its signal stops it; a call no Stop ends is let go only as the test ends, when it saves a
// skill (a tool that changes data) and says it's done, as a turn left running after Stop would. Goal rounds and stalled replies are taken up across the
// whole database, and this file's earlier tests leave their homes' bots in it (this file's own copy of the test
// database): only this test's bots answer (the rest stay quiet), nothing here asks for a round, and stalled replies are
// resumed once, straight after this test leaves its own.

// The turns' look for a Stop that reached another server keeps to the runs' heartbeat (agent-runtime's, every 15 s),
// which passes at its real length on a clock the test moves: the look workStops.js sets itself (moduleClock).
const WORK_STOPS = "bots/src/server/workStops.js";

/**
 * Pat and Kim's room with Pat's bot Chef, the turns of the server running its work (with `more`: apps), and
 * what Chef's model call saw. `before(tools, prompt, { timeline, state })` runs at the start of each of Chef's calls; one
 * it answers (a reply) ends the call there, without streaming.
 */
async function setup(context, { before = async () => null, ...more } = {}) {
  // Model calls still streaming, let go as the test ends (before the turns' own cleanup waits for them).
  const streaming = new Set();
  context.after(() => {
    for (const letGo of streaming) letGo(null);
  });
  // What the turns warn of is kept, and each test says what it expects (`warnings`).
  const warned = context.mock.method(console, "warn", () => {});
  let underWay;
  const started = new Promise((resolve) => (underWay = resolve));
  /**
   * `start()` says Chef's call (its model call, or the tool call it waits on) is under way; `aborted` is its signal's
   * reason as soon as it aborts, and `abortedByAnswer` what it was when the Stop answered.
   */
  const seen = { calls: 0, bots: [], start: () => underWay(), stoppedBy: null, aborted: null, abortedByAnswer: null, saved: [] };
  const mine = new Set();
  const integrations = { createSkill: async (skill) => (seen.saved.push(skill.name), { ...skill, id: "skill-1" }) };
  const reply = async (bot, timeline, tools, state, prompt, { signal }) => {
    if (!mine.has(String(bot.id))) return { text: "", transcript: [] };
    seen.calls += 1;
    seen.bots.push(bot.name);
    signal.addEventListener("abort", () => (seen.aborted = signal.reason), { once: true });
    const answered = await before(tools, prompt, { timeline, state });
    if (answered) return answered;
    seen.start();
    let letGo;
    seen.stoppedBy = await new Promise((resolve) => {
      letGo = resolve;
      streaming.add(letGo);
      signal.addEventListener("abort", () => resolve(signal.reason), { once: true });
    });
    streaming.delete(letGo);
    if (seen.stoppedBy) throw seen.stoppedBy;
    await tools.saveSkill.execute({ name: "Plant app", description: "Makes the plant app.", instructions: "Make it." });
    return { text: "Made the app anyway.", transcript: [] };
  };
  const kit = await startChatTurns(context, { reply, integrations, ...more });
  // This server's look for a Stop: the next heartbeat comes when the test moves it on (heartbeat).
  const clock = moduleClock(context, WORK_STOPS);
  const { homeId, people: [pat, kim] } = await homeOfPeople(kit, ["Pat", "Kim"]);
  const [chef] = await botsOf(kit, homeId, pat, ["Chef"]);
  mine.add(chef);
  const { id: chat, chatBotIds } = await seedChat(kit.knex, { homeId, title: "Plants", people: [pat, kim], bots: [chef] });
  const seat = chatBotIds.get(chef);
  /** Another server of the same copy, on the same database: the turns a Stop that lands there reaches. */
  const otherServer = async (options = {}) => (await startChatTurns(context, { reply, integrations, ...options })).turns;
  return {
    ...kit,
    seen,
    homeId,
    pat,
    kim,
    chef,
    chat,
    seat,
    otherServer,
    mine,
    /** `person`'s Stop through `turns` (this server's unless given), noting whether Chef's call had stopped by its answer. */
    stop: async (person, turns = kit.turns) => {
      const answer = await turns.chat.stopWork(chat, kit.as(person, homeId));
      seen.abortedByAnswer = seen.aborted;
      return answer;
    },
    /** `work` (a reply, a run) ending; the cap only catches work no Stop ended, which would otherwise wait for the test's end. */
    async ended(work) {
      assert.equal(await within(work.then(() => true), 5000, false), true, "the work ended");
    },
    /** The next heartbeat of the server running Chef's work, at its real length. */
    heartbeat: () => clock.advance(RUN_LIMITS.heartbeatMs),
    /** Waits for Chef's model call to be under way (the stand-in says so); the cap only catches a call that never starts. */
    async streaming() {
      assert.equal(await within(started.then(() => true), 5000, false), true, "Chef's model call is under way");
    },
    /** What the turns warned of, each warning's arguments. */
    warnings: () => warned.mock.calls.map((call) => call.arguments)
  };
}

/** Pat asks Chef in the room; the reply runs on (its request answers once it's done or after a while). */
async function patAsks(f, text = "make the plant app") {
  const options = f.as(f.pat, f.homeId);
  const sent = await f.turns.chat.sendMessage(f.chat, { text: `<@bot:${f.chef}> ${text}` }, options);
  return f.turns.chat.reply(f.chat, { afterMessageId: sent.messages.at(-1).id }, undefined, options);
}

// A Stop of Pat's own request drops Chef's job (`dropped`, D-172); one of a routine's or a task's run doesn't.
const STOPPED_LINE = (f, { dropped = true } = {}) => ({
  text: "Stopped",
  detail: "Pat stopped Chef's work here before it finished.",
  stopped: true,
  by: "Pat",
  botId: f.chef,
  ...(dropped ? { dropped: true } : {})
});
const botTexts = async (f) => (await f.knex("messages").where({ conversation_id: f.chat, role: "bot", kind: "text" }).orderBy("id")).map((row) => row.body.text);
const lastEvent = async (f) => (await f.knex("messages").where({ conversation_id: f.chat, kind: "event" }).orderBy("id", "desc").first())?.body;

/**
 * What a Stop that ended Chef's model call leaves: no tool run after it, nothing said, the line, no run left. `atOnce`:
 * the Stop reached this server, which ended the call before the Stop answered (else it ends at the next heartbeat).
 */
async function assertStopped(f, { dropped = true, atOnce = true } = {}) {
  assert.equal(f.seen.stoppedBy?.message, `Bot ${f.chef}'s work in chat ${f.chat} was stopped by the person it works for.`, "the Stop ended its model call");
  if (atOnce) assert.equal(f.seen.abortedByAnswer, f.seen.stoppedBy, "the call was stopped by the time the Stop answered");
  assert.deepEqual(f.seen.saved, [], "the tool it would have called next never ran");
  assert.deepEqual(await lastEvent(f), STOPPED_LINE(f, { dropped }), "one line says who stopped it");
  assert.equal(await f.knex("agent_runs").where({ conversation_id: f.seat }).first(), undefined, "its run is let go, for nobody to carry on");
}

test("Pat's Stop ends Chef's reply at once on this server, mid model call: the tool never runs, nothing is said, the goal it opened pauses, and nobody carries it on", async (context) => {
  const f = await setup(context, {
    // The reply opens a goal first, which would carry the work on in rounds.
    before: async (tools, prompt) => {
      if (!prompt) await tools.createGoal.execute({ objective: "Build the plant app." });
      return null;
    }
  });
  const replying = patAsks(f);
  await f.streaming();
  assert.deepEqual(await f.stop(f.pat), { stopped: 1 });
  await f.ended(replying);
  await f.drain();
  await assertStopped(f);
  assert.deepEqual(await botTexts(f), [], "nothing Chef would have said");
  const goal = await f.knex("agent_goals").where({ conversation_id: f.seat }).first();
  assert.deepEqual([goal.status, goal.rounds, goal.round_at], ["paused", 0, null], "its goal paused, no round run or queued");
  assert.equal(f.seen.calls, 1, "nothing carries the reply or its goal on");
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("a stopped job is dropped: Chef's next turn reads no to-do list or notes for it, and reads that Pat dropped it", async (context) => {
  let next = null;
  const f = await setup(context, {
    // The stopped reply writes its to-do list and notes first; the next one answers at once, keeping what it read.
    before: async (tools, _prompt, read) => {
      if (f.seen.calls > 1) {
        next = read;
        return { text: "Nothing's under way.", transcript: [] };
      }
      await tools.updateTodos.execute({ items: [{ text: "Make the tables", status: "doing" }, { text: "Make the screens", status: "todo" }] });
      await tools.keepNotes.execute({ notes: ["The plants table is next."] });
      return null;
    }
  });
  const replying = patAsks(f);
  await f.streaming();
  assert.deepEqual(await f.stop(f.pat), { stopped: 1 });
  await f.ended(replying);
  await f.drain();
  await patAsks(f, "anything under way?");
  await f.drain();
  const cards = await f.knex("messages").where({ conversation_id: f.chat, kind: "todos" });
  assert.deepEqual(cards.map((card) => card.body.stopped), [true], "its to-do card shows it stopped");
  assert.deepEqual(next.state.split("\n").filter((line) => /^Your (to-do list|notes) for/u.test(line)), [], "no to-do list or notes in the state note");
  assert.deepEqual(
    toModelHistory(next.timeline, { botId: f.chef }).filter((entry) => String(entry.content).startsWith("(Mercbot: Pat stopped")),
    [{ role: "user", content: "(Mercbot: Pat stopped your work on the request above. It's dropped: don't do it unless they ask you to carry on.)" }]
  );
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("a Stop ends the person's whole turn in the chat: a bot they asked after the stopped one doesn't start", async (context) => {
  const f = await setup(context);
  const [shopper] = await botsOf(f, f.homeId, f.pat, ["Shopper"]);
  f.mine.add(shopper);
  await f.knex("chat_bots").insert({ conversation_id: f.chat, workspace_id: f.homeId, bot_id: shopper, position: 1 });
  const replying = patAsks(f, `and <@bot:${shopper}>, make the plant app`);
  await f.streaming();
  assert.deepEqual(await f.stop(f.pat), { stopped: 1 });
  await f.ended(replying);
  await f.drain();
  await assertStopped(f);
  assert.deepEqual(f.seen.bots, ["Chef"], "Shopper, asked next, never started");
  assert.deepEqual(await botTexts(f), []);
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("a Stop on another server ends Chef's reply at its next heartbeat, mid model call", async (context) => {
  const f = await setup(context);
  const replying = patAsks(f);
  await f.streaming();
  assert.deepEqual(await f.stop(f.pat, await f.otherServer()), { stopped: 1 });
  assert.equal(f.seen.stoppedBy, null, "the reply runs on until its server's next heartbeat");
  await f.heartbeat();
  await f.ended(replying);
  await f.drain();
  await assertStopped(f, { atOnce: false });
  assert.deepEqual(await botTexts(f), []);
  assert.equal(f.seen.calls, 1);
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("a stopped reply whose server went away is ended by the server that takes it over: no model call, the tool never runs, and its run is let go", async (context) => {
  const f = await setup(context);
  const sent = await f.turns.chat.sendMessage(f.chat, { text: `<@bot:${f.chef}> make the plant app` }, f.as(f.pat, f.homeId));
  // What a server that went away mid-reply leaves behind, its Stop asked: its start kept (no step finished yet), a
  // heartbeat gone quiet.
  await f.knex("agent_runs").insert({
    conversation_id: f.seat,
    bot_id: f.chef,
    user_id: f.pat,
    stoppable: true,
    stop_asked_at: f.knex.fn.now(),
    heartbeat_at: f.knex.raw("now() - interval '5 minutes'"),
    steps: JSON.stringify([]),
    input: JSON.stringify({ prompt: "", human: true, goalTurn: false, timeZone: "UTC", language: "", answers: Number(sent.messages.at(-1).id) })
  });
  await f.turns.resumeStalled();
  await f.drain();
  assert.equal(f.seen.calls, 0, "stopped before it carries on, it makes no model call");
  assert.deepEqual(f.seen.saved, [], "the tool never ran");
  assert.deepEqual(await botTexts(f), [], "nothing said");
  assert.deepEqual(await lastEvent(f), STOPPED_LINE(f));
  assert.equal(await f.knex("agent_runs").where({ conversation_id: f.seat }).first(), undefined, "its run is let go");
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("only the person a bot works for stops it: Kim's Stop of Chef's reply for Pat is refused and marks nothing, and Pat's own ends it", async (context) => {
  const f = await setup(context);
  const replying = patAsks(f);
  await f.streaming();
  await assert.rejects(f.stop(f.kim), { statusCode: 403, code: "bots_stop_not_yours", message: "Only the person a bot is working for can stop it." });
  const run = await f.knex("agent_runs").where({ conversation_id: f.seat }).first();
  assert.deepEqual([String(run.user_id), run.stoppable, run.stop_asked_at], [f.pat, true, null], "Pat's reply, its Stop not asked");
  assert.equal(f.seen.stoppedBy, null, "the reply goes on");
  assert.deepEqual(await f.stop(f.pat), { stopped: 1 });
  await f.ended(replying);
  await f.drain();
  await assertStopped(f);
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("a reply whose server went away is nobody's to protect: Kim's Stop answers that nothing stopped, not that it's Pat's", async (context) => {
  const f = await setup(context);
  // What a server that went away mid-reply for Pat leaves behind: a heartbeat gone quiet, past the staleness.
  await f.knex("agent_runs").insert({
    conversation_id: f.seat,
    bot_id: f.chef,
    user_id: f.pat,
    stoppable: true,
    heartbeat_at: f.knex.raw("now() - interval '5 minutes'"),
    steps: JSON.stringify([]),
    input: JSON.stringify({ prompt: "", human: true, goalTurn: false, timeZone: "UTC", language: "", answers: 0 })
  });
  assert.deepEqual(await f.stop(f.kim), { stopped: 0 });
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

/** Pat's routine Plant check on Chef in the room, its run under way with its lease ending `leaseEnds` from now (SQL). */
const patsRoutineRun = (f, leaseEnds) => f.knex("bot_routines").insert({
  workspace_id: f.homeId,
  chat_bot_id: f.seat,
  made_by: f.pat,
  name: "Plant check",
  schedule: "Every day at 8",
  instructions: "Check the plants.",
  cron: "0 8 * * *",
  timezone: "UTC",
  next_run_at: f.knex.raw("now() + interval '1 day'"),
  run_id: randomUUID(),
  run_attempts: 1,
  run_lease_until: f.knex.raw(`now() + interval '${leaseEnds}'`)
}).returning("*");

test("a routine's run whose server went away is nobody's to protect: Kim's Stop answers that nothing stopped, not that it's Pat's", async (context) => {
  const f = await setup(context);
  // What a server that went away mid-run for Pat leaves behind: the run's lease lapsed, nobody renewing it.
  await patsRoutineRun(f, "-5 minutes");
  assert.deepEqual(await f.stop(f.kim), { stopped: 0 });
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("Kim's Stop is refused while Pat's routine run holds its lease, and marks nothing", async (context) => {
  const f = await setup(context);
  const [row] = await patsRoutineRun(f, "90 seconds");
  await assert.rejects(f.stop(f.kim), { statusCode: 403, code: "bots_stop_not_yours" });
  assert.equal((await f.knex("bot_routines").where({ id: row.id }).first()).run_stop_asked_at, null);
});

/**
 * setup with the servers' Apps tasks (apps.jobs, as AppsFeature makes them on the bots' records), and Pat's watch task
 * on Chef in the room, running with its lease ending `leaseEnds` from now (SQL). Answers the setup (`f`), the task's
 * row, and the stand-in the turns reach the tasks through (`forwarded`), for another server's turns.
 */
async function withPatsTask(context, leaseEnds) {
  // The turns are made first, so they reach the tasks through a stand-in that forwards each call.
  let jobs = null;
  const forwarded = new Proxy({}, { get: (_target, name) => (name === "then" ? undefined : (...args) => jobs[name](...args)) });
  const f = await setup(context, { apps: { jobs: forwarded } });
  const runtime = await createTestResourceRuntime({ knex: f.knex });
  const { appJobs } = await runtime.own("mercbot.apps", withPlatformSearch([appJobResource]), { requires: { records: f.records } });
  jobs = createAppJobs({ appJobs });
  const [watch] = await f.knex("app_watches").insert({
    workspace_id: f.homeId,
    chat_bot_id: f.seat,
    created_by: f.pat,
    name: "New orders",
    table_id: "orders",
    on: "create",
    instructions: "Tell me about each new order.",
    cursor: f.knex.raw("pg_current_xact_id()")
  }).returning("id");
  const [task] = await f.knex("app_jobs").insert({
    workspace_id: f.homeId,
    kind: "watch",
    bot_id: f.chef,
    chat_bot_id: f.seat,
    user_id: f.pat,
    watch_id: watch.id,
    title: "Watch: New orders",
    prompt: "A new order came in.",
    status: "running",
    run_id: randomUUID(),
    attempts: 1,
    lease_until: f.knex.raw(`now() + interval '${leaseEnds}'`)
  }).returning("*");
  return { f, task, forwarded };
}

test("an Apps task whose server went away is nobody's to protect: Kim's Stop answers that nothing stopped, not that it's Pat's", async (context) => {
  const { f } = await withPatsTask(context, "-5 minutes");
  assert.deepEqual(await f.stop(f.kim), { stopped: 0 });
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("Kim's Stop is refused while Pat's Apps task holds its lease, and marks nothing", async (context) => {
  const { f, task } = await withPatsTask(context, "90 seconds");
  await assert.rejects(f.stop(f.kim), { statusCode: 403, code: "bots_stop_not_yours" });
  assert.equal((await f.knex("app_jobs").where({ id: task.id }).first()).stop_asked_at, null);
});

test("a Stop ends Chef's goal round mid model call: the tool never runs, the goal pauses, and no round follows", async (context) => {
  const f = await setup(context, {
    // Pat's reply opens the goal and answers; its round streams.
    before: async (tools, prompt) => {
      if (prompt) return null;
      await tools.createGoal.execute({ objective: "Build the plant app." });
      return { text: "I'll get going.", transcript: [] };
    }
  });
  // The reply lets its run go, and its goal's round starts.
  await patAsks(f);
  await f.streaming();
  assert.deepEqual(await f.stop(f.pat), { stopped: 1 });
  await f.drain();
  await assertStopped(f);
  assert.deepEqual(await botTexts(f), ["I'll get going."]);
  const goal = await f.knex("agent_goals").where({ conversation_id: f.seat }).first();
  assert.deepEqual([goal.status, goal.rounds, goal.round_at], ["paused", 1, null], "paused, no round queued after it");
  assert.equal(f.seen.calls, 2, "the reply and its one round");
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("a Stop on another server ends a routine's run at its next heartbeat: the tool never runs, and the routine stays on, its run ended unfailed", async (context) => {
  const f = await setup(context);
  const [row] = await patsRoutineRun(f, "90 seconds");
  const running = f.turns.runRoutine(claimedWork(row));
  await f.streaming();
  assert.deepEqual(await f.stop(f.pat, await f.otherServer()), { stopped: 1 });
  assert.equal(f.seen.stoppedBy, null, "the run goes on until its server's next heartbeat");
  await f.heartbeat();
  await f.ended(running);
  await assertStopped(f, { dropped: false, atOnce: false });
  assert.deepEqual(await botTexts(f), [], "no result, and no failure said");
  const routine = await f.knex("bot_routines").where({ id: row.id }).first();
  assert.deepEqual([routine.enabled, routine.run_id, routine.failures, routine.run_stop_asked_at], [true, null, 0, null]);
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("a Stop of a routine's run leaves Chef's job in the chat alone: its open to-do list and notes stay", async (context) => {
  const f = await setup(context);
  const items = [{ text: "Make the tables", status: "done" }, { text: "Make the screens", status: "todo" }];
  const [card] = await f.knex("messages").insert({
    workspace_id: f.homeId, conversation_id: f.chat, author_bot_id: f.chef, kind: "todos", role: "bot", body: { list: String(f.seat), items }
  }).returning("*");
  await f.knex("chat_bots").where({ id: f.seat }).update({ job_notes: JSON.stringify(["The plants table is done."]) });
  const [row] = await patsRoutineRun(f, "90 seconds");
  const running = f.turns.runRoutine(claimedWork(row));
  await f.streaming();
  assert.deepEqual(await f.stop(f.pat), { stopped: 1 });
  await f.ended(running);
  await assertStopped(f, { dropped: false });
  assert.deepEqual((await f.knex("messages").where({ id: card.id }).first()).body, { list: String(f.seat), items }, "the list stays open");
  assert.deepEqual((await f.knex("chat_bots").where({ id: f.seat }).first()).job_notes, ["The plants table is done."]);
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("a Stop on another server ends a watch's run at its next heartbeat: the tool never runs, and its task ends done", async (context) => {
  const { f, task: row, forwarded } = await withPatsTask(context, "90 seconds");
  const running = f.turns.runAppTask(claimedWork(row));
  await f.streaming();
  assert.deepEqual(await f.stop(f.pat, await f.otherServer({ apps: { jobs: forwarded } })), { stopped: 1 });
  assert.equal(f.seen.stoppedBy, null, "the run goes on until its server's next heartbeat");
  await f.heartbeat();
  await f.ended(running);
  await assertStopped(f, { dropped: false, atOnce: false });
  assert.deepEqual(await botTexts(f), [], "no result, and no failure said");
  const job = await f.knex("app_jobs").where({ id: row.id }).first();
  assert.deepEqual([job.status, job.lease_until], ["done", null], "its task ended, for no server to take over");
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

test("a Stop while a tool call is under way ends the turn at once, without waiting for the call", async (context) => {
  let finish;
  const hanging = new Promise((resolve) => (finish = resolve));
  context.after(() => finish());
  const asked = [];
  const f = await setup(context, {
    // The skill's save never answers; once it's asked, the call is under way.
    integrations: {
      createSkill: async (skill) => {
        asked.push(skill.name);
        f.seen.start();
        await hanging;
        return { ...skill, id: "skill-1" };
      }
    },
    // The reply's call asks for the skill straight away.
    before: async (tools) => {
      try {
        await tools.saveSkill.execute({ name: "Plant app", description: "Makes the plant app.", instructions: "Make it." });
      } catch (error) {
        f.seen.stoppedBy = error;
        throw error;
      }
      return { text: "Saved it.", transcript: [] };
    }
  });
  const replying = patAsks(f);
  await f.streaming();
  assert.deepEqual(await f.stop(f.pat), { stopped: 1 });
  await f.ended(replying);
  await f.drain();
  assert.deepEqual(asked, ["Plant app"], "the call had started");
  await assertStopped(f);
  assert.deepEqual(await botTexts(f), [], "nothing said, though the call never answered");
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});

// A connected app's request waiting its turn in the account's Request pace (D-96) ends with the Stop too: the tool's
// call carries its turn's end, whichever app it reaches, so the request is never sent, not even once its turn comes.
test("a Stop while a tool waits its turn in a connected account's Request pace ends the turn at once, and the request is never sent", async (context) => {
  const pacer = pacerClock(context);
  // The pacer's wait for a turn beginning: the moment it holds a timeout on its clock.
  let queued;
  const waiting = new Promise((resolve) => (queued = resolve));
  const hold = pacer.pending.add.bind(pacer.pending);
  pacer.pending.add = (timer) => (timer.every || queued(), hold(timer));
  const sent = [];
  // Gentle on 100 requests a minute: 5 at once, then a turn every 12 s; the 5 are already used.
  const appFetch = createAppRequests({ turns: memoryTurns(), systemContext: () => ({}) }).fetchFor(
    { id: "9", pace: "gentle" },
    { name: "Acme", limits: { requests: 100, seconds: 60 } },
    async (url) => (sent.push(url), new Response("{}"))
  );
  for (let at = 0; at < 5; at += 1) await appFetch("https://app.example/earlier");
  const f = await setup(context, {
    // Saving the skill sends a request to the app, which waits its turn.
    integrations: {
      createSkill: async (skill) => {
        f.seen.start();
        await appFetch("https://app.example/skill", { method: "POST" });
        return { ...skill, id: "skill-1" };
      }
    },
    before: async (tools) => {
      try {
        await tools.saveSkill.execute({ name: "Plant app", description: "Makes the plant app.", instructions: "Make it." });
      } catch (error) {
        f.seen.stoppedBy = error;
        throw error;
      }
      return { text: "Saved it.", transcript: [] };
    }
  });
  const replying = patAsks(f);
  await f.streaming();
  // The request is waiting its turn: the pacer's wait is under way (the cap only catches one that never begins).
  assert.equal(await within(waiting.then(() => true), 5000, false), true, "the pacer began its wait");
  assert.equal(pacer.timeouts(), 1, "the request waits its turn");
  assert.deepEqual(await f.stop(f.pat), { stopped: 1 });
  await f.ended(replying);
  await f.drain();
  await assertStopped(f);
  assert.deepEqual(await botTexts(f), [], "nothing said");
  assert.equal(pacer.timeouts(), 0, "its wait for a turn ended with the Stop");
  await pacer.advance(12000);
  assert.deepEqual(sent, Array(5).fill("https://app.example/earlier"), "the request was never sent, even once its turn came");
  assert.deepEqual(f.warnings(), [], "nothing warned of");
});
