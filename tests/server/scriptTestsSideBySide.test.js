import assert from "node:assert/strict";
import test from "node:test";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";

// A script's tests run side by side in the script pool (D-35, amended 2026-12-18), which runs as many as it has workers
// and queues the rest; their results stay in the tests' order, however they finish.

/** A pool standing in for the script pool: each run answers its input after `input.ticks` turns, the most in flight kept. */
function countingPool() {
  const seen = { inFlight: 0, most: 0 };
  return {
    seen,
    run: async ({ input }) => {
      seen.inFlight += 1;
      seen.most = Math.max(seen.most, seen.inFlight);
      for (let tick = 0; tick < input.ticks; tick += 1) await new Promise((resolve) => setImmediate(resolve));
      seen.inFlight -= 1;
      return { value: input.answer, logs: [] };
    }
  };
}

test("a script's 3 tests are all in the pool at once, their results in the tests' order", async () => {
  const pool = countingPool();
  const { runTests } = createScriptChecks({ pool, ready: null });
  // The first test finishes last.
  const tests = [3, 2, 1].map((ticks, index) => ({ name: `t${index + 1}`, input: { ticks, answer: index }, expect: index === 1 ? "no" : index }));
  const results = await runTests({ key: "echo", kind: "action", summary: "Echo", code: "async function main(input) { return input.answer }", tests }, []);
  assert.equal(pool.seen.most, 3);
  assert.deepEqual(results, [
    { name: "t1", passed: true },
    { name: "t2", passed: false, expected: "no", got: 1, logs: [] },
    { name: "t3", passed: true }
  ]);
});
