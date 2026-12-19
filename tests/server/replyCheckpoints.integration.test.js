import assert from "node:assert/strict";
import test from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { RUN_LIMITS } from "@jskit-ai/agent-runtime/server";
import { RunTakenOver } from "../../packages/bots/src/server/runLease.js";
import { CHECKS } from "../../packages/bots/src/server/replyChecks.js";
import { moduleClock } from "../support/moduleClock.mjs";
import { sharedNotices, startChatTurns } from "../support/botDoubles.mjs";
import { testBot } from "../support/homes.mjs";
import { memberOptions } from "../support/botRecords.mjs";

// A reply saves its steps as each one finishes, and one a stopped server left part-way is carried
// on from them by any server, with no page needed (D-48, D-19). Against the disposable test
// database, with scripted replies standing in for the model.

const call = { type: "tool-call", toolCallId: "c1", toolName: "list_files", input: {} };
const result = { type: "tool-result", toolCallId: "c1", toolName: "list_files", output: { type: "json", value: { mine: ["notes.txt"] } } };
const steps = [{ role: "assistant", content: [call] }, { role: "tool", content: [result] }];

async function setup(context, reply, more = {}) {
  const knex = await connectTestDatabase();
  const userId = (await knex("users").orderBy("id").first())?.id;
  const bot = await testBot(knex, userId, { name: `Resume ${Date.now().toString(36)}` });
  context.after(async () => {
    await knex("bots").where({ id: bot.id }).del();
    await knex.destroy();
  });
  // A reply a stopped server left is carried on in the bots' system context, for the person it worked for. Its run is
  // the bot's in its chat: the runtime's conversation is its seat (chat_bots.id).
  const kit = await startChatTurns(context, { reply, ...more });
  /** The person's request in the bot's home, as the bots routes make its options. */
  const as = (person) => memberOptions({ userId: person, homeId: bot.workspace_id });
  return { knex, userId, as, bot, service: kit.turns, drain: kit.drain, seatId: bot.chat_bot_id };
}

test("steps are saved while a reply runs, then cleared when it ends", async (context) => {
  let seenWhileRunning = null;
  const { knex, as, userId, bot, service, drain, seatId } = await setup(context, async (_bot, _history, _tools, _state, _prompt, { onSteps }) => {
    await onSteps(steps);
    seenWhileRunning = await knex("agent_runs").where({ conversation_id: seatId }).first();
    return { text: "You have notes.txt.", transcript: [...steps, { role: "assistant", content: [{ type: "text", text: "You have notes.txt." }] }] };
  });
  const sent = await service.chat.sendMessage(bot.conversation_id, { text: "What files do I have?", clientId: `c-${Date.now()}` }, as(userId));
  await service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
  await drain(10000);
  assert.deepEqual(seenWhileRunning.steps.map((message) => message.role), ["assistant", "tool"]);
  assert.equal(seenWhileRunning.input.human, true);
  assert.equal(seenWhileRunning.input.answers, Number(sent.messages[0].id));
  assert.equal(await knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "gone once the reply ends");
});

test("a reply a stopped server left part-way carries on from its saved steps", async (context) => {
  const passes = [];
  // Only this test's bot counts: resuming looks across the whole test database, so a reply some
  // other run left part-way may be carried on here too.
  let mine = null;
  const { knex, userId, bot, service, drain, seatId } = await setup(context, async (current, history, _tools, _state, prompt) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    passes.push({ history, prompt });
    return { text: "You have notes.txt.", transcript: [{ role: "assistant", content: [{ type: "text", text: "You have notes.txt." }] }] };
  });
  mine = bot.id;
  const [asked] = await knex("messages").insert({ workspace_id: bot.workspace_id, author_user_id: userId, conversation_id: bot.conversation_id, kind: "text", role: "user", body: { text: "What files do I have?" } }).returning("*");
  // What a server that stopped mid-reply leaves behind: its steps, and a heartbeat gone quiet.
  await knex("agent_runs").insert({
    conversation_id: seatId, bot_id: bot.id, user_id: userId, heartbeat_at: knex.raw("now() - interval '5 minutes'"),
    steps: JSON.stringify(steps), input: JSON.stringify({ prompt: "", human: true, goalTurn: false, timeZone: "UTC", language: "", answers: Number(asked.id) })
  });
  await service.resumeStalled();
  await drain(10000);
  assert.equal(passes.length, 1);
  assert.equal(passes[0].prompt, CHECKS.resumed, "it's told it was interrupted part-way");
  assert.deepEqual(passes[0].history.at(-1).body.transcript.map((message) => message.role), ["assistant", "tool"], "it sees its saved steps");
  const stored = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" }).orderBy("id", "desc").first();
  assert.equal(stored.body.text, "You have notes.txt.");
  // The saved steps stay, then the words the resumed pass read (D-190), so the next turn replays them as they were.
  assert.deepEqual(stored.body.transcript.map((message) => message.role), ["assistant", "tool", "user", "assistant"], "the saved steps stay in its transcript");
  assert.equal(stored.body.transcript[2].content, CHECKS.resumed);
  assert.equal(await knex("agent_runs").where({ conversation_id: seatId }).first(), undefined);
  await service.resumeStalled();
  assert.equal(passes.length, 1, "nothing left to resume");
});

test("saved steps for an older message aren't carried into a newer one", async (context) => {
  const passes = [];
  // Only this test's bot counts: resuming looks across the whole test database, so a reply some
  // other run left part-way may be carried on here too.
  let mine = null;
  const { knex, as, userId, bot, service, drain, seatId } = await setup(context, async (current, history, _tools, _state, prompt) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    passes.push({ history, prompt });
    return { text: "Hello!", transcript: [] };
  });
  mine = bot.id;
  const [older] = await knex("messages").insert({ workspace_id: bot.workspace_id, author_user_id: userId, conversation_id: bot.conversation_id, kind: "text", role: "user", body: { text: "List my files" } }).returning("*");
  await knex("agent_runs").insert({
    conversation_id: seatId, bot_id: bot.id, user_id: userId, heartbeat_at: knex.raw("now() - interval '5 minutes'"),
    steps: JSON.stringify(steps), input: JSON.stringify({ prompt: "", human: true, timeZone: "UTC", language: "", answers: Number(older.id) })
  });
  const sent = await service.chat.sendMessage(bot.conversation_id, { text: "Actually, just say hello", clientId: `n-${Date.now()}` }, as(userId));
  await service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
  await drain(10000);
  assert.equal(passes.length, 1);
  const last = passes[0].history.at(-1);
  assert.deepEqual([last.role, last.body.text, last.body.transcript], ["user", "Actually, just say hello", undefined], "it ends at the newer message, with none of the older one's steps");
  assert.equal(passes[0].prompt, "", "a fresh reply to the newer message");
});

/** A run row as a server that stopped leaves it behind: as read then, its heartbeat gone quiet. */
const leftBehind = (knex, run) => ({
  ...run,
  heartbeat_at: knex.raw("now() - interval '5 minutes'"),
  steps: run.steps === null ? null : JSON.stringify(run.steps),
  input: run.input === null ? null : JSON.stringify(run.input)
});

test("a reply whose server stopped before its first step finished is started over by any server, from the person's message", async (context) => {
  const passes = [];
  // Only this test's bot counts: resuming looks across the whole test database.
  let mine = null;
  let left = null;
  const { knex, as, userId, bot, service, drain, seatId } = await setup(context, async (current, _history, _tools, _state, prompt) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    passes.push({ prompt });
    // The first pass is where the stopped server was: in its first model call, no step finished yet. The run as it is
    // then is what that server leaves behind, and like a stopped server this pass posts nothing.
    if (passes.length === 1) {
      left = await knex("agent_runs").where({ conversation_id: seatId }).first();
      return { text: "", transcript: [] };
    }
    return { text: "You have notes.txt.", transcript: [{ role: "assistant", content: [{ type: "text", text: "You have notes.txt." }] }] };
  });
  mine = bot.id;
  const sent = await service.chat.sendMessage(bot.conversation_id, { text: "What files do I have?", clientId: `s-${Date.now()}` }, as(userId));
  await service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
  await drain(10000);
  assert.ok(left, "the run, while its first step ran");
  await knex("agent_runs").insert(leftBehind(knex, left));
  await service.resumeStalled();
  await drain(10000);
  assert.equal(passes.length, 2, "another server starts the reply over");
  assert.equal(passes[1].prompt, "", "from the person's message, as the first pass began");
  const answers = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" });
  assert.deepEqual(answers.map((message) => message.body.text), ["You have notes.txt."]);
  assert.equal(await knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "and frees its run");
});

test("a reply's run gives up its steps as the reply is posted, so a server that stopped before freeing it is never answered for twice", async (context) => {
  const passes = [];
  let mine = null;
  let left = null;
  // Set once setup answers: the chat's people hear of the reply once it's posted and before its run is freed, which is
  // where a server that stopped right after posting leaves the run.
  let seen = null;
  const notices = {
    publishEach: async (_topic, _people, event) => {
      if (!seen || left || event.type !== "messages" || !passes.length) return;
      const posted = await seen.knex("messages").where({ conversation_id: seen.bot.conversation_id, kind: "text", role: "bot" }).first();
      if (posted) left = await seen.knex("agent_runs").where({ conversation_id: seen.seatId }).first();
    }
  };
  const kit = await setup(context, async (current, _history, _tools, _state, _prompt, { onSteps }) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    passes.push(true);
    await onSteps(steps);
    return { text: "You have notes.txt.", transcript: [...steps, { role: "assistant", content: [{ type: "text", text: "You have notes.txt." }] }] };
  }, { notices });
  const { knex, as, userId, bot, service, drain, seatId } = kit;
  seen = kit;
  mine = bot.id;
  const sent = await service.chat.sendMessage(bot.conversation_id, { text: "What files do I have?", clientId: `p-${Date.now()}` }, as(userId));
  await service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
  await drain(10000);
  assert.ok(left, "the run was still there as its reply was posted");
  await knex("agent_runs").insert(leftBehind(knex, left));
  await service.resumeStalled();
  await drain(10000);
  assert.equal(passes.length, 1, "nothing answers the message again");
  const answers = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" });
  assert.deepEqual(answers.map((message) => message.body.text), ["You have notes.txt."]);
  // The run left behind stays until the bot's next claim takes it over; this test's goes now.
  await knex("agent_runs").where({ conversation_id: seatId }).del();
});

const RUN_LEASE_FILE = "bots/src/server/runLease.js";
// Where agent-runtime's resumer sets the timer of its next scan.
const AGENT_WAKE_LOOP_FILE = "agent-runtime/src/server/wakeLoop.js";

/** A model call that answers `ms` on, unless `signal` stops it first: then it fails with the signal's reason. */
const modelCall = (signal, ms) => new Promise((resolve, reject) => {
  const late = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => {
    clearTimeout(late);
    reject(signal.reason);
  }, { once: true });
});

/** The stand-in reply's passes as they start: `begin(n)` as pass n starts, and `started(n)` settles once it has. */
function passGates() {
  const gates = [];
  const gate = (n) => (gates[n] ??= Promise.withResolvers());
  return { begin: (n) => gate(n).resolve(), started: (n) => gate(n).promise };
}

test("a reply whose run another server took over, once its own server stalled past the staleness, stops at its next heartbeat and posts and frees nothing", async (context) => {
  context.mock.method(console, "warn", () => {});
  context.mock.method(console, "error", () => {});
  const passes = [];
  let mine = null;
  let stoppedBy = null;
  let firstSettled;
  const first = new Promise((resolve) => (firstSettled = resolve));
  let answerSecond;
  const second = new Promise((resolve) => (answerSecond = resolve));
  const gates = passGates();
  const reply = async (current, _history, _tools, _state, _prompt, { signal }) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    passes.push(true);
    gates.begin(passes.length);
    if (passes.length === 1) {
      // The stalled server's reply, in its model call: its answer comes 10 s on, unless its heartbeat stops it first.
      try {
        await modelCall(signal, 10_000);
      } catch (error) {
        stoppedBy = error;
        throw error;
      } finally {
        firstSettled();
      }
      return { text: "The stalled server's answer.", transcript: [] };
    }
    await second;
    return { text: "The answer of the server that took it over.", transcript: [] };
  };
  const { knex, as, userId, bot, service, drain, seatId } = await setup(context, reply);
  const other = await startChatTurns(context, { reply });
  // Each reply's heartbeat (its lease, runLease.js) beats only when the test moves its clock, at its real length.
  const clock = moduleClock(context, RUN_LEASE_FILE);
  mine = bot.id;
  const sent = await service.chat.sendMessage(bot.conversation_id, { text: "What files do I have?", clientId: `t-${Date.now()}` }, as(userId));
  const replying = service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
  await gates.started(1);
  const claimed = await knex("agent_runs").where({ conversation_id: seatId }).first();
  const startOf = (run) => (run ? new Date(run.started_at).getTime() : null);
  // This server stalls past the staleness (its heartbeat doesn't beat): to the other its run looks stale, and the other
  // takes it over and carries the reply on.
  await knex("agent_runs").where({ conversation_id: seatId }).update({ heartbeat_at: knex.raw("now() - interval '5 minutes'") });
  await other.turns.resumeStalled();
  await gates.started(2);
  // This server's next heartbeat finds its run taken over.
  await clock.advance(RUN_LIMITS.heartbeatMs);
  await first;
  const afterFirst = await knex("agent_runs").where({ conversation_id: seatId }).first();
  answerSecond();
  await replying;
  await other.drain(10000);
  await drain(10000);
  const answers = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" }).orderBy("id");
  assert.deepEqual(answers.map((message) => message.body.text), ["The answer of the server that took it over."], "one answer: the stalled server posts nothing");
  assert.ok(stoppedBy instanceof RunTakenOver, `its heartbeat stopped the stalled server's reply (${stoppedBy})`);
  assert.ok(afterFirst && startOf(afterFirst) !== startOf(claimed), "the stalled server frees nothing: the run is still the other server's");
  assert.equal(await knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "freed by the server that answered");
});

test("a stopping server hands its person's replies over at once: each stops mid model call and posts nothing, and another server carries it on straight away", async (context) => {
  context.mock.method(console, "warn", () => {});
  const passes = [];
  let mine = null;
  let stoppedBy = null;
  const gates = passGates();
  const reply = async (current, _history, _tools, _state, _prompt, { signal }) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    passes.push(true);
    gates.begin(passes.length);
    if (passes.length === 1) {
      // The stopping server's reply, in its model call: its answer comes 10 s on, unless the stop ends the call first.
      try {
        await modelCall(signal, 10_000);
      } catch (error) {
        stoppedBy = error;
        throw error;
      }
      return { text: "The stopping server's answer.", transcript: [] };
    }
    return { text: "Carried on by the other server.", transcript: [] };
  };
  const notices = sharedNotices();
  const { knex, as, userId, bot, service, drain, seatId } = await setup(context, reply, { notices });
  const other = await startChatTurns(context, { reply, notices });
  // The other server's resumer, its scans held (agent-runtime's wake loop, on a clock this test never moves): a reply it
  // carries on is one the stopping server's word sent it, not one a scan found once the run went stale.
  moduleClock(context, AGENT_WAKE_LOOP_FILE);
  const resumer = other.turns.startResumer();
  context.after(() => resumer.drain(1000));
  mine = bot.id;
  const sent = await service.chat.sendMessage(bot.conversation_id, { text: "What files do I have?", clientId: `h-${Date.now()}` }, as(userId));
  const replying = service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
  await gates.started(1);
  await service.handOverReplies();
  // Carried on at once: with the resumer's scans held, only the stopping server's word starts the second pass.
  await gates.started(2);
  await replying;
  await other.drain(10000);
  await drain(10000);
  assert.ok(stoppedBy instanceof RunTakenOver, `the stop ended its model call (${stoppedBy})`);
  const answers = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" });
  assert.deepEqual(answers.map((message) => message.body.text), ["Carried on by the other server."], "one answer");
  assert.equal(await knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "freed by the server that answered");
});

test("a reply whose model call fails while its server runs ends with its account of it, posted as before", async (context) => {
  context.mock.method(console, "error", () => {});
  let mine = null;
  // The agent loop as a failed model call ends it: told to throwIf, it ends with its account unless that says throw.
  const { knex, as, userId, bot, service, drain, seatId } = await setup(context, async (current, _history, _tools, _state, _prompt, { throwIf }) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    const error = new Error("The provider is down.");
    if (throwIf(error, [])) throw error;
    const account = "Something went wrong on my side before I could look.";
    return { text: account, transcript: [{ role: "assistant", content: account }], account };
  });
  mine = bot.id;
  const sent = await service.chat.sendMessage(bot.conversation_id, { text: "What files do I have?", clientId: `f-${Date.now()}` }, as(userId));
  await service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
  await drain(10000);
  const answers = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" });
  assert.deepEqual(answers.map((message) => message.body.text), ["Something went wrong on my side before I could look."]);
  assert.equal(await knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "its run is freed, for nobody to carry on");
});

test("a reply whose model call fails once its server is stopping is handed over, posting nothing, and carried on after a restart with no other server", async (context) => {
  context.mock.method(console, "warn", () => {});
  const passes = [];
  let mine = null;
  const gates = passGates();
  const failing = Promise.withResolvers();
  const reply = async (current, _history, _tools, _state, _prompt, { throwIf }) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    passes.push(true);
    gates.begin(passes.length);
    if (passes.length > 1) return { text: "Carried on after the restart.", transcript: [] };
    // The stopping server's model call fails (its connection reset as the server went down), as the agent loop tells it.
    await failing.promise;
    const error = new Error("The connection was reset.");
    if (throwIf(error, [])) throw error;
    const account = "The request: what files do I have?";
    return { text: account, transcript: [{ role: "assistant", content: account }], account };
  };
  const { knex, as, userId, bot, service, seatId } = await setup(context, reply);
  mine = bot.id;
  const sent = await service.chat.sendMessage(bot.conversation_id, { text: "What files do I have?", clientId: `r-${Date.now()}` }, as(userId));
  const replying = service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
  await gates.started(1);
  const handingOver = service.handOverReplies();
  failing.resolve();
  await Promise.all([handingOver, replying]);
  assert.deepEqual(await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" }), [], "nothing posted");
  assert.ok(await knex("agent_runs").where({ conversation_id: seatId }).first(), "its run is kept for a server to carry on");

  // The same copy's one server, started again on the same database: its resumer carries the reply on.
  const restarted = await startChatTurns(context, { reply });
  await restarted.turns.resumeStalled();
  await gates.started(2);
  await restarted.drain(10000);
  const answers = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" });
  assert.deepEqual(answers.map((message) => message.body.text), ["Carried on after the restart."]);
  assert.equal(await knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "freed by the server that answered");
});

const SORRY = "Sorry, something went wrong on my side and I couldn't finish that. Ask me again and I'll pick it up from where things are.";

/** The failures a reply hands to the server's record (`fastify.failures`, D-312), as the test keeps them. */
function keptFailures() {
  const kept = [];
  return { kept, failures: { record: (failure) => kept.push(failure) } };
}

test("a reply that fails ends with its sorry and a reference, which the failure is logged and recorded under", async (context) => {
  const logged = context.mock.method(console, "error", () => {});
  const { kept, failures } = keptFailures();
  let mine = null;
  const { knex, as, userId, bot, service, drain, seatId } = await setup(context, async (current) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    throw new Error("The disk is full.");
  }, { failures });
  mine = bot.id;
  const sent = await service.chat.sendMessage(bot.conversation_id, { text: "What files do I have?", clientId: `e-${Date.now()}` }, as(userId));
  await service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
  await drain(10000);
  const answers = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" });
  const ref = kept[0]?.ref;
  assert.match(String(ref), /^[A-HJKMNP-Z2-9]{4}$/u);
  assert.deepEqual(answers.map((message) => [message.body.text, message.body.ref]), [[`${SORRY} If it keeps happening, mention Ref ${ref}.`, ref]]);
  assert.deepEqual(kept.map(({ source, message, route, userId: who, homeId }) => ({ source, message, route, userId: who, homeId })), [
    { source: "server", message: "The disk is full.", route: "bot reply", userId: String(userId), homeId: String(bot.workspace_id) }
  ]);
  assert.deepEqual(logged.mock.calls.map((call) => call.arguments).filter(([line]) => String(line).includes("reply failed")), [
    [`Bot ${bot.id}'s reply failed (Ref ${ref}): The disk is full.`]
  ]);
  assert.equal(await knex("agent_runs").where({ conversation_id: seatId }).first(), undefined);
});

test("a reply carried on after its server stopped counts on its run how many times it was carried on", async (context) => {
  let mine = null;
  let input = null;
  const { knex, userId, bot, service, drain, seatId } = await setup(context, async (current) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    input = (await knex("agent_runs").where({ conversation_id: seatId }).first())?.input;
    return { text: "You have notes.txt.", transcript: [] };
  });
  mine = bot.id;
  const [asked] = await knex("messages").insert({ workspace_id: bot.workspace_id, author_user_id: userId, conversation_id: bot.conversation_id, kind: "text", role: "user", body: { text: "What files do I have?" } }).returning("*");
  await knex("agent_runs").insert(leftBehind(knex, {
    conversation_id: seatId, bot_id: bot.id, user_id: userId, steps,
    input: { prompt: "", human: true, goalTurn: false, timeZone: "UTC", language: "", answers: Number(asked.id), resumes: 1 }
  }));
  await service.resumeStalled();
  await drain(10000);
  assert.equal(input?.resumes, 2);
});

test("a reply whose servers stopped while it ran three times isn't carried on again: it ends with its sorry and a reference", async (context) => {
  context.mock.method(console, "error", () => {});
  const { kept, failures } = keptFailures();
  let mine = null;
  let passes = 0;
  const { knex, userId, bot, service, drain, seatId } = await setup(context, async (current) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    passes += 1;
    return { text: "You have notes.txt.", transcript: [] };
  }, { failures });
  mine = bot.id;
  const [asked] = await knex("messages").insert({ workspace_id: bot.workspace_id, author_user_id: userId, conversation_id: bot.conversation_id, kind: "text", role: "user", body: { text: "What files do I have?" } }).returning("*");
  // Started once and carried on twice, each time its server stopped: this take-over would be its fourth try.
  await knex("agent_runs").insert(leftBehind(knex, {
    conversation_id: seatId, bot_id: bot.id, user_id: userId, steps,
    input: { prompt: "", human: true, goalTurn: false, timeZone: "UTC", language: "", answers: Number(asked.id), resumes: 2 }
  }));
  await service.resumeStalled();
  await drain(10000);
  const answers = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" });
  const ref = kept[0]?.ref;
  assert.deepEqual([passes, answers.map((message) => message.body.text), kept.map((failure) => failure.message)],
    [0, [`${SORRY} If it keeps happening, mention Ref ${ref}.`], ["its server stopped 3 times while it ran"]]);
  assert.equal(await knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "its run is freed");
});

// The page asks again every 30 seconds while it waits (useChatWork.js), and its ask claims a run gone stale as the
// resumer does: a take-over from the page counts the same, or a reply that keeps stopping its servers is carried on
// for as long as a page stays open.
test("a reply whose servers stopped while it ran three times isn't carried on by the page's ask either", async (context) => {
  context.mock.method(console, "error", () => {});
  const { kept, failures } = keptFailures();
  let mine = null;
  let passes = 0;
  const { knex, as, userId, bot, service, drain, seatId } = await setup(context, async (current) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    passes += 1;
    return { text: "You have notes.txt.", transcript: [] };
  }, { failures });
  mine = bot.id;
  const [asked] = await knex("messages").insert({ workspace_id: bot.workspace_id, author_user_id: userId, conversation_id: bot.conversation_id, kind: "text", role: "user", body: { text: "What files do I have?" } }).returning("*");
  await knex("agent_runs").insert(leftBehind(knex, {
    conversation_id: seatId, bot_id: bot.id, user_id: userId, steps,
    input: { prompt: "", human: true, goalTurn: false, timeZone: "UTC", language: "", answers: Number(asked.id), resumes: 2 }
  }));
  await service.chat.reply(bot.conversation_id, { afterMessageId: asked.id }, undefined, as(userId));
  await drain(10000);
  const answers = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" });
  const ref = kept[0]?.ref;
  assert.deepEqual([passes, answers.map((message) => message.body.text), answers.map((message) => message.body.answers)],
    [0, [`${SORRY} If it keeps happening, mention Ref ${ref}.`], [Number(asked.id)]]);
});

// The owner: a reply that dies on the server says so, never silence. A server can stop in a reply's first moments, its
// run claimed and its turn still being set up (its tools, the chat read): the run must already say what started it,
// or no server takes it up and the person's message stays unanswered with no word.
test("a reply whose server stopped as it began, before its turn was set up, is started over by any server", async (context) => {
  const passes = [];
  let mine = null;
  let left = null;
  let readRun = null;
  const notices = {
    publishEach: async (_channel, _people, event) => {
      // The chat hears the bot start working as its reply begins: the run as it is then is what a server stopping
      // there leaves behind.
      if (event.type === "working" && event.working && !event.status && String(event.botId) === String(mine) && !left) {
        left = await readRun();
      }
    }
  };
  const { knex, as, userId, bot, service, drain, seatId } = await setup(context, async (current, _history, _tools, _state, prompt) => {
    if (String(current.id) !== String(mine)) return { text: "", transcript: [] };
    passes.push({ prompt });
    // Like the stopped server, the first pass posts nothing.
    if (passes.length === 1) return { text: "", transcript: [] };
    return { text: "You have notes.txt.", transcript: [] };
  }, { notices });
  readRun = () => knex("agent_runs").where({ conversation_id: seatId }).first();
  mine = bot.id;
  const sent = await service.chat.sendMessage(bot.conversation_id, { text: "What files do I have?", clientId: `b-${Date.now()}` }, as(userId));
  await service.chat.reply(bot.conversation_id, { afterMessageId: sent.messages[0].id }, undefined, as(userId));
  await drain(10000);
  assert.ok(left, "the run, as its reply began");
  await knex("agent_runs").insert(leftBehind(knex, left));
  await service.resumeStalled();
  await drain(10000);
  const answers = await knex("messages").where({ conversation_id: bot.conversation_id, kind: "text", role: "bot" });
  assert.deepEqual([passes.length, answers.map((message) => [message.body.text, message.body.answers])],
    [2, [["You have notes.txt.", Number(sent.messages[0].id)]]]);
  assert.equal(await knex("agent_runs").where({ conversation_id: seatId }).first(), undefined, "and frees its run");
});
