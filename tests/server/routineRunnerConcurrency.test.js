import assert from "node:assert/strict";
import test from "node:test";
import { startRoutineRunner } from "../../packages/bots/src/server/routineRunner.js";
import { moduleClock } from "../support/moduleClock.mjs";

// A server runs at most two routines at once (routineRunner.js): a third due one waits for one of them, and is claimed
// as soon as one ends, not at the loop's next look just past the next whole minute (D-15, D-222).

/** Turns of the event loop, for what the runner starts to settle. */
async function turns(count = 20) {
  for (let turn = 0; turn < count; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

test("a server runs two routines at once, and claims a third due one as soon as one of them ends", async (context) => {
  // The loop's sleep until the next whole minute never passes here: only the end of a run brings the next claim.
  moduleClock(context, "notices/src/server/wakeLoop.js");
  const due = ["1", "2", "3"].map((id) => ({ id, name: `Routine ${id}`, cron: "0 9 * * *", timezone: "UTC", nextRunAt: null }));
  const claimed = [];
  const finish = new Map();
  const work = {
    claimRoutine: async () => {
      const routine = due.shift() ?? null;
      if (routine) claimed.push(routine.id);
      return routine;
    },
    claimStalledRoutine: async () => null,
    renewRoutineRun: async () => true,
    changeRoutineRun: async () => null,
    now: () => "now()"
  };
  // Each run goes on until the test ends it.
  const run = (routine) => new Promise((resolve) => finish.set(routine.id, resolve));
  const runner = startRoutineRunner({ work, systemContext: () => ({}), run });
  context.after(async () => {
    for (const end of finish.values()) end();
    await runner.drain();
  });

  await turns();
  assert.deepEqual(claimed, ["1", "2"], "two at once: the third waits");
  assert.deepEqual([...finish.keys()], ["1", "2"]);

  finish.get("1")();
  await turns();
  assert.deepEqual(claimed, ["1", "2", "3"], "claimed as soon as the first ended, before the next minute");
  assert.deepEqual([...finish.keys()], ["1", "2", "3"]);
});
