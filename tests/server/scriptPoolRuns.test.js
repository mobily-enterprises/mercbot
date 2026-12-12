import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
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
