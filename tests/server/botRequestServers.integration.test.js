import assert from "node:assert/strict";
import test from "node:test";
import { RUN_LIMITS } from "@jskit-ai/agent-runtime/server";
import { RunTakenOver } from "../../packages/bots/src/server/runLease.js";
import { sharedNotices, startChatTurns } from "../support/botDoubles.mjs";
import { askingChat, lastText, requestOf, settle } from "../support/botRequestChats.mjs";
import { moduleClock } from "../support/moduleClock.mjs";

// A request's step between servers (D-15, D-46), against the disposable test database, with scripted replies in place
// of the model: a step whose server stopped is picked up by another, a late heartbeat takes no lease back, and a
// stopping server hands its step over at once (tests/support/botRequestChats.mjs).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("a step whose server stopped is picked up by another server", async (context) => {
  const f = await askingChat(context, ["Asker", "Builder"], {
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        await tools.answerRequest.execute({ answer: "Made it." });
        return { text: "Sent.", transcript: [] };
      }
      if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make it." });
      return { text: "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder");
  await f.drain(10000);
  // Pretend the first server took the next step and then stopped: its lease runs out.
  await f.knex("bot_requests").where({ conversation_id: f.chat }).update({ status: "working", answer: null, next_step: "target_turn", lease_until: f.knex.raw("now() - interval '1 second'"), run_after: f.knex.fn.now() });
  await f.knex("agent_runs").whereIn("conversation_id", f.seats).del();
  await settle(f);
  const request = await requestOf(f);
  assert.equal(request.status, "done");
  assert.equal(request.answer, "Made it.");
});

// A step's heartbeat renews its lease while the turn runs, without waiting for the renewal (botRequests.js). On a busy
// machine a renewal can reach the database only after the step has ended and let go of its lease: it must not take the
// lease back, or the next step (here the asking bot's turn with the answer) waits two minutes for a lease no server
// holds, with no attempt or error to show for it.
test("a heartbeat that lands after its step let go of the lease doesn't take it back: the asking bot's turn runs at once", async (context) => {
  // The step's heartbeat beats only when the test moves its clock, at its real length.
  const clock = moduleClock(context, "bots/src/server/botRequests.js");
  const slow = { armed: false, land: null, renewed: 0 };
  const f = await askingChat(context, ["Asker", "Builder"], {
    records: (records) => ({
      ...records,
      work: {
        ...records.work,
        // The armed renewal waits until the step's next change lets go of its lease, and lands just after it.
        extendLease: (...args) => {
          if (!slow.armed) return records.work.extendLease(...args);
          slow.armed = false;
          return new Promise((resolve, reject) => {
            slow.land = () => records.work.extendLease(...args).then(() => (slow.renewed += 1)).then(resolve, reject);
          });
        },
        changeRequest: async (id, changes, options, filters) => {
          const changed = await records.work.changeRequest(id, changes, options, filters);
          if (changes.leaseUntil === null && slow.land) {
            const land = slow.land;
            slow.land = null;
            await land();
          }
          return changed;
        }
      }
    }),
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        // Its turn outlasts a heartbeat.
        slow.armed = true;
        await clock.advance(RUN_LIMITS.heartbeatMs);
        await tools.answerRequest.execute({ answer: "Made it." });
        return { text: "Sent.", transcript: [] };
      }
      if (!prompt) await tools.askBot.execute({ bot: f.name("Builder"), brief: "Make it." });
      return { text: prompt ? "All done." : "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder");
  await f.drain(10000);
  await f.turns.requests.runDue();
  await f.drain(10000);
  assert.equal(slow.renewed, 1, "the heartbeat's renewal landed after the step let go");
  const request = await requestOf(f);
  assert.deepEqual([request.status, request.next_step, request.lease_until, request.attempts], ["done", null, null, 0]);
  assert.equal(await lastText(f, f.bots.Asker), "All done.");
});

test("a server that stops hands its request's step over at once: the asked bot's turn stops mid model call, and another server carries it on straight away", async (context) => {
  context.mock.method(console, "warn", () => {});
  const notices = sharedNotices();
  let started = false;
  let stoppedBy = null;
  let startedNow = null;
  const startedHere = new Promise((resolve) => (startedNow = resolve));
  let answeredNow = null;
  const answeredThere = new Promise((resolve) => (answeredNow = resolve));
  const asker = (current, tools, prompt) => (String(current.id) !== String(f.bots.Builder.id) && !prompt
    ? tools.askBot.execute({ bot: f.name("Builder"), brief: "Make it." })
    : null);
  // On this server the Builder's model call answers 25 s on, unless something stops it first.
  const f = await askingChat(context, ["Asker", "Builder"], {
    notices,
    reply: async (current, _history, tools, _state, prompt, { signal }) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        started = true;
        startedNow();
        stoppedBy = await new Promise((resolve) => {
          const late = setTimeout(() => resolve(null), 25_000);
          signal?.addEventListener("abort", () => {
            clearTimeout(late);
            resolve(signal.reason);
          }, { once: true });
        });
        if (stoppedBy) throw stoppedBy;
        await tools.answerRequest.execute({ answer: "Made it late, on the stopping server." });
        return { text: "Sent.", transcript: [] };
      }
      await asker(current, tools, prompt);
      return { text: "OK.", transcript: [] };
    }
  });
  // The other server's Builder answers.
  const other = await startChatTurns(context, {
    notices,
    reply: async (current, _history, tools, _state, prompt) => {
      if (String(current.id) === String(f.bots.Builder.id)) {
        await tools.answerRequest.execute({ answer: "Made it on the other server." });
        answeredNow();
        return { text: "Sent.", transcript: [] };
      }
      await asker(current, tools, prompt);
      return { text: "OK.", transcript: [] };
    }
  });
  await f.ask("Ask the Builder");
  const stepping = f.turns.requests.runDue();
  // This server's Builder starts its turn, or the step ends without it.
  await Promise.race([startedHere, stepping]);
  assert.ok(started, "this server's Builder started its turn");
  // The other server's loop: it looks once now (the step is this server's), and its own interval runs on a clock the
  // test never moves, so only the notice can wake it again.
  moduleClock(context, "bots/src/server/botRequests.js");
  const runner = other.turns.requests.start();
  context.after(() => runner.drain(1000));

  const stopping = performance.now();
  await f.turns.requests.start().drain(20_000);
  const took = performance.now() - stopping;
  await stepping;
  // The other server's Builder answers, woken by the handover's notice alone; a coarse bound fails a handover that never comes.
  let bound = null;
  await Promise.race([answeredThere, new Promise((resolve) => (bound = setTimeout(resolve, 10_000)))]);
  clearTimeout(bound);
  await f.drain(10000);
  await other.drain(10000);
  assert.ok(took < 5000, `handed over without waiting for the drain's time (${Math.round(took)} ms)`);
  assert.ok(stoppedBy instanceof RunTakenOver, `the stop ended its model call (${stoppedBy})`);
  const request = await requestOf(f);
  assert.deepEqual([request.status, request.answer, request.attempts, request.turns], ["done", "Made it on the other server.", 0, 1], "carried on as the same turn, no attempt counted");
});
