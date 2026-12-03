import assert from "node:assert/strict";
import diagnosticsChannel from "node:diagnostics_channel";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { IDLE_MS, createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { moduleClock } from "../support/moduleClock.mjs";

/** Every worker thread started while the test runs, and the ones still running (a thread that ended has id -1). */
function workerThreads(context) {
  const started = [];
  const heard = ({ worker }) => started.push(worker);
  diagnosticsChannel.subscribe("worker_threads", heard);
  context.after(() => diagnosticsChannel.unsubscribe("worker_threads", heard));
  const terminate = context.mock.method(Worker.prototype, "terminate");
  return {
    started,
    /** Waits for every ending asked of a worker so far, then counts the workers still running. */
    async running() {
      await Promise.all(terminate.mock.calls.map((call) => call.result));
      return started.filter((worker) => worker.threadId !== -1).length;
    }
  };
}

const run = (pool) => pool.run({ code: "async function main(input) { return input.n * 2 }", input: { n: 21 }, cpuMs: 300, memory: 16 * 1024 * 1024, wallMs: 3000, host: {}, call: async () => null });

test("the script pool's warm workers stop after 10 minutes with no run, and the next run starts one again", async (context) => {
  const clock = moduleClock(context, "scriptPool.js");
  const threads = workerThreads(context);
  const pool = createScriptPool({ warm: 2, size: 4 });
  context.after(() => pool.close());

  const answers = await Promise.all([run(pool), run(pool)]);
  assert.deepEqual(answers.map((answer) => answer.value), [42, 42]);
  assert.equal(await threads.running(), 2, "both runs' workers stay warm");

  await clock.advance(IDLE_MS - 1);
  assert.equal(await threads.running(), 2, "a moment short of the idle time they are still warm");
  await clock.advance(1);
  assert.equal(await threads.running(), 0, "after 10 idle minutes no worker runs");

  assert.equal((await run(pool)).value, 42);
  assert.equal(threads.started.length, 3, "the run after them started a new worker");
  assert.equal(await threads.running(), 1);
});

test("a run before the 10 idle minutes are up starts them again", async (context) => {
  const clock = moduleClock(context, "scriptPool.js");
  const threads = workerThreads(context);
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());

  await run(pool);
  await clock.advance(IDLE_MS - 1000);
  await run(pool);
  await clock.advance(IDLE_MS - 1000);
  assert.equal(threads.started.length, 1, "the warm worker was reused");
  assert.equal(await threads.running(), 1, "9 minutes 59 since its last run, it's still warm");
  await clock.advance(1000);
  assert.equal(await threads.running(), 0);
});
