import assert from "node:assert/strict";
import test from "node:test";
import { startAppJobRunner } from "../../packages/bots/src/server/appJobRunner.js";
import { moduleClock } from "../support/moduleClock.mjs";

// A server runs at most two of Apps' queued tasks at once (D-35, D-15): it claims a third only when one of its two ends,
// leaving the rest to other servers meanwhile. The runner's lease beats and its loop's sleeps are held on a clock the test
// never moves, so only the tasks' own ends drive it.

/** Lets the runner's own promises settle, a turn of the event loop at a time, until `done` or 50 turns; no time passes. */
async function settled(done) {
  for (let turns = 0; !done() && turns < 50; turns += 1) await new Promise((resolve) => setImmediate(resolve));
}

test("a server runs two queued tasks at once, and claims the third only when one of them ends", async (context) => {
  moduleClock(context, ["packages/bots/src/server/", "packages/notices/src/server/wakeLoop.js"]);
  const queued = [1, 2, 3].map((id) => ({ id, workspaceId: 7 }));
  let claims = 0;
  const finished = [];
  const jobs = {
    withTransaction: (options, work) => work(options),
    claimNext: async () => ((claims += 1), queued.shift() || null),
    claimStalled: async () => null,
    nextDue: async () => null,
    renew: async () => true,
    release: async () => true,
    finish: async (job, status) => finished.push([job.id, status])
  };
  // Each task runs until the test lets it end.
  const ran = [];
  const ends = new Map();
  const run = (job) => new Promise((resolve) => {
    ran.push(job.id);
    ends.set(job.id, resolve);
  });
  const runner = startAppJobRunner({ jobs, systemContext: () => ({ forWorkspace: () => ({}) }), notices: { subscribe: () => () => {} }, run });

  await settled(() => ran.length > 2);
  assert.deepEqual([ran, claims, queued.length], [[1, 2], 2, 1], "two running, the third still queued and not asked for");

  ends.get(1)();
  await settled(() => ran.length === 3);
  assert.deepEqual([ran, finished], [[1, 2, 3], [[1, "done"]]]);

  ends.get(2)();
  ends.get(3)();
  await settled(() => finished.length === 3);
  await runner.drain();
  assert.deepEqual(finished, [[1, "done"], [2, "done"], [3, "done"]]);
});
