import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { appWaiting, endingAppRequests, hearingAppWaits } from "../../packages/account/src/server/appWaits.js";
import { createAppRequests } from "../../packages/integrations/src/server/appRequests.js";
import { memoryTurns } from "../support/appKey.mjs";
import { moduleClock } from "../support/moduleClock.mjs";

// The pool scripts run in (D-35): a run its wall time ends says so in words, and a run started while another's host call
// is being answered (a rule checking a script's write) skips the queue, so a full pool can't wait on itself.
const POOL = "apps/src/server/scriptPool.js";
const LIMITS = { cpuMs: 300, memory: 16 * 1024 * 1024 };

/** A run whose host call never answers, out of time once its wall time passes on the moved clock: its refusal's words. */
async function outOfTime(context, wallMs) {
  const clock = moduleClock(context, POOL);
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  let heard;
  const called = new Promise((resolve) => {
    heard = resolve;
  });
  const run = pool.run({
    code: "async function main() { await records.list('slow') }",
    input: null,
    ...LIMITS,
    wallMs,
    host: { records: { list: true } },
    call: () => (heard(), new Promise(() => {}))
  }).catch((error) => error);
  await called;
  await clock.advance(wallMs);
  return (await run).message;
}

test("a run past a wall limit under a second is said to run longer than its limit of less than a second", async (context) => {
  assert.equal(await outOfTime(context, 300), "it ran longer than its limit of less than a second");
});

test("a run past a one-second wall limit is said to run longer than 1 second", async (context) => {
  assert.equal(await outOfTime(context, 1000), "it ran longer than 1 second");
});

test("a run past a wall limit of several seconds is said in whole seconds", async (context) => {
  assert.equal(await outOfTime(context, 2500), "it ran longer than 3 seconds");
});

// JSKIT's 10 s a test catches a pool that waits on itself, which would never finish.
test("a run started while another run's host call is answered skips the queue, so a full pool still answers", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const inner = (group, name, args) => pool.run({ code: "function main(input) { return input.n * 2 }", input: { n: args[0] }, ...LIMITS, wallMs: 10_000, host: {}, call: async () => null });
  const outer = await pool.run({
    code: "async function main() { return await rules.check(21) }",
    input: null,
    ...LIMITS,
    wallMs: 10_000,
    host: { rules: { check: true } },
    call: async (group, name, args) => (await inner(group, name, args)).value
  });
  assert.equal(outer.value, 42);
});

// A worker that never says it's ready (its thread starved on a machine out of memory) once held its run's place for ever:
// the pool waited on it with no limit, so every place it had filled with them and no script of the server ran again,
// nothing saying why. Its start is bounded by the run's wall time: the worker is stopped, the run refused in words, and
// its place goes to the next run.
test("a worker that doesn't start within its run's wall time is stopped, the run refused, and the next run gets the place", async (context) => {
  const clock = moduleClock(context, POOL);
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const run = () => pool.run({ code: "function main() { return 1 }", input: null, ...LIMITS, wallMs: 2000, host: {}, call: async () => null });
  const first = run().catch((error) => error);
  // The worker starts in real time, which the moved clock outruns: its start is past its 2 s before it's ready.
  await clock.passTimeout(2000);
  assert.equal((await first).message, "the sandbox didn't start within 2 seconds");
  assert.equal((await run()).value, 1);
});

// A run that fails other than as a script fails (here an input JSON can't carry, which only the server could hand it) is
// said as the sandbox failing, and its worker is retired: the next run still answers.
test("a run the sandbox itself fails is said as the sandbox failing, and the next run still answers", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const run = (input) => pool.run({ code: "function main(input) { return input }", input, ...LIMITS, wallMs: 10_000, host: {}, call: async () => null });
  const failed = await run(10n).catch((error) => error);
  assert.equal(failed.message, "the sandbox failed: Do not know how to serialize a BigInt");
  assert.deepEqual((await run({ n: 1 })).value, { n: 1 });
});

/**
 * A pool whose one worker is warm, started by a run in `startedIn` (work such as another bot's step), and a script whose
 * one host call is `call`, for the run under test.
 */
async function warmPool(context, startedIn) {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const run = (call) => pool.run({ code: "async function main() { return await connected.run() }", input: null, ...LIMITS, wallMs: 10_000, host: { connected: { run: true } }, call });
  await startedIn(() => run(async () => null));
  return run;
}

// A bot's tool call that runs an app's script (appTools.js, scripts.runTool) carries its turn's end to the script's
// connected-app calls, as to its own (D-172, D-96): a worker answers each run's host calls in the run's own context,
// whoever started it, so a Stop during the script sends nothing more to the app.
test("a script run in a bot's tool call has its connected-app requests ended by that call's Stop, on a worker started elsewhere", async (context) => {
  const run = await warmPool(context, (work) => work());
  const sent = [];
  const paced = createAppRequests({ turns: memoryTurns(), systemContext: () => ({}) })
    .fetchFor({ id: "7", pace: "normal" }, { name: "Acme", limits: { requests: 100, seconds: 1 } }, async (url) => (sent.push(url), new Response("{}")));
  const stop = new AbortController();
  const failed = await endingAppRequests(stop.signal, () => run(async () => {
    stop.abort(new Error("Pat stopped it."));
    await paced("https://app.example/");
  })).catch((error) => error);
  assert.equal(failed.message, "Error: Pat stopped it.", "the script failed with the Stop, as the sandbox says a host call's error");
  assert.deepEqual(sent, [], "nothing sent to the app");
});

// The step that runs a script hears its waits for an app, so its status line names the app (stepLine.js), never the step
// whose run started the worker.
test("a script's waits for an app are told to the step that runs it, not the one whose run started its worker", async (context) => {
  const earlier = [];
  const run = await warmPool(context, (work) => hearingAppWaits((...wait) => earlier.push(wait), work));
  const heard = [];
  await hearingAppWaits((...wait) => heard.push(wait), () => run(async () => appWaiting("Acme", "pace", 5000)));
  assert.deepEqual(heard, [["Acme", "pace", 5000]]);
  assert.deepEqual(earlier, []);
});
