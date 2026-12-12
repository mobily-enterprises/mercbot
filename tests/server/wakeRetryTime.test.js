import assert from "node:assert/strict";
import test from "node:test";
import { launchWithRetry, retryable } from "../../packages/computer/src/server/wakeLimits.js";

// A wake's first try that fails in a way a second may not is tried once more on a fresh desktop (wakeLimits.js
// launchWithRetry), but only while a minute of the wake is left: a second try needs that long. The time is the test's
// own clock, held still.

const NOW = Date.parse("2026-12-10T09:00:00.000Z");

/** Tries `launchWithRetry` with `left` milliseconds of the wake to go, its first try failing as a retryable step does. */
async function triedWith(context, left) {
  context.mock.timers.enable({ apis: ["Date"], now: NOW });
  context.mock.method(console, "warn", () => {});
  const steps = [];
  const computer = { computerId: "7", profile: null };
  const outcome = await launchWithRetry(computer, NOW + left, {
    launch: async () => {
      steps.push("launch");
      if (steps.length === 1) throw retryable(new Error("The bot's browser didn't answer (connect)."));
    },
    teardown: async () => {
      steps.push("teardown");
    }
  }).then(() => "started", (error) => error.message);
  return { steps, outcome };
}

test("a failed first try with less than a minute of the wake left isn't tried again", async (context) => {
  assert.deepEqual(await triedWith(context, 59_999), { steps: ["launch"], outcome: "The bot's browser didn't answer (connect)." });
});

test("a failed first try with a minute of the wake left is tried again on a fresh desktop", async (context) => {
  assert.deepEqual(await triedWith(context, 60_000), { steps: ["launch", "teardown", "launch"], outcome: "started" });
});
