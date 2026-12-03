import assert from "node:assert/strict";
import test from "node:test";
import { HAND_OVER_MS, RUN_LEASE, RunTakenOver, handOverRuns, keepLease } from "../../packages/bots/src/server/runLease.js";
import { startAppJobRunner } from "../../packages/bots/src/server/appJobRunner.js";
import { startRoutineRunner } from "../../packages/bots/src/server/routineRunner.js";
import { moduleClock } from "../support/moduleClock.mjs";

// A run stops at its next step as soon as its server can't be sure it holds the run's lease, so two
// servers never work on one run at once (D-59), and one stopped for its lease leaves its run to the
// server that carries it on. The real lease (90 s, renewed every 20 s), the runners' scans and the hand-over's
// wait pass on a clock the test moves: the timers and the steady clock the bots' own server modules, and the loop they
// wait in (wakeLoop.js), set and read.
const BEAT = RUN_LEASE.heartbeatMs;
const clockOf = (context) => moduleClock(context, ["packages/bots/src/server/", "packages/notices/src/server/wakeLoop.js"]);

/** A promise that settles only once `signal` aborts, as an agent loop's model call does. */
const untilAborted = (signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));

/** Lets the runner's own promises (its claims, a run's end) settle, a turn of the event loop at a time; no time passes. */
async function settled(done) {
  for (let turns = 0; !done() && turns < 50; turns += 1) await new Promise((resolve) => setImmediate(resolve));
}

const quiet = (context) => context.mock.method(console, "warn", () => {});

test("a lease another server took over stops its run with RunTakenOver", async (context) => {
  quiet(context);
  const clock = clockOf(context);
  let renewals = 0;
  const lease = keepLease(async () => (renewals += 1) < 3, "Routine 1 (\"News\")");
  context.after(lease.stop);
  await clock.advance(2 * BEAT);
  assert.equal(lease.signal.aborted, false, "held while its renewals went through");
  await clock.advance(BEAT);
  assert.equal(renewals, 3);
  assert.equal(lease.signal.reason instanceof RunTakenOver, true);
});

test("a lease no renewal goes through for (a paused server, a lost database) is given up at least a beat before it could lapse", async (context) => {
  quiet(context);
  const clock = clockOf(context);
  const failing = keepLease(() => Promise.reject(new Error("connection refused")), "Task 1");
  const stuck = keepLease(() => new Promise(() => {}), "Task 2");
  context.after(() => [failing, stuck].forEach((lease) => lease.stop()));
  // Beats at 20 s and 40 s keep trying: the lease (90 s) less two beats hasn't passed.
  await clock.advance(2 * BEAT);
  assert.deepEqual([failing.signal.aborted, stuck.signal.aborted], [false, false], "kept trying for most of the lease");
  // The beat at 60 s finds more than 50 s without a renewal, and gives it up 30 s before it could lapse.
  await clock.advance(BEAT);
  assert.deepEqual([failing.signal.reason instanceof RunTakenOver, stuck.signal.reason instanceof RunTakenOver], [true, true]);
});

test("a lease whose renewals go through holds, and stop() ends its renewals", async (context) => {
  const clock = clockOf(context);
  let renewals = 0;
  const lease = keepLease(async () => ((renewals += 1), true), "Task 1");
  await clock.advance(2 * RUN_LEASE.seconds * 1000);
  assert.equal(lease.signal.aborted, false);
  assert.equal(renewals, 9, "a renewal every beat of two whole leases");
  lease.stop();
  await clock.advance(3 * BEAT);
  assert.equal(renewals, 9, "no renewal after stop()");
  assert.equal(clock.pending.size, 0);
});

test("handing runs over at shutdown stops them, and releases at once only the ones that stopped in time", async (context) => {
  quiet(context);
  const clock = clockOf(context);
  const running = new Map();
  const released = [];
  const runOf = (name, { stops }) => {
    const lease = keepLease(async () => true, name);
    const run = (stops ? untilAborted(lease.signal) : new Promise(() => {})).catch(() => {}).finally(() => {
      lease.stop();
      running.delete(run);
    });
    running.set(run, { lease, release: async () => released.push(name) });
    return lease;
  };
  const stopping = runOf("stops at its next step", { stops: true });
  const stuck = runOf("stuck in a call", { stops: false });
  context.after(stuck.stop);
  let handed = null;
  const handing = handOverRuns(running).then((count) => (handed = count));
  await clock.advance(HAND_OVER_MS - 1);
  assert.equal(stopping.signal.reason instanceof RunTakenOver, true);
  assert.equal(stuck.signal.aborted, true);
  assert.deepEqual([handed, released], [null, []], "waits its whole time for the run still in a call");
  await clock.advance(1);
  await handing;
  assert.equal(handed, 1);
  assert.deepEqual(released, ["stops at its next step"], "a run still going keeps its lease, which lapses once this server has gone");
});

test("the app job runner finishes a task that ended, and leaves one stopped for its lease to the server carrying it on", async (context) => {
  quiet(context);
  clockOf(context);
  const queued = [
    { id: 1, workspaceId: 7, outcome: "done" },
    { id: 2, workspaceId: 7, outcome: "fails" },
    { id: 3, workspaceId: 7, outcome: "taken over" }
  ];
  const finished = [];
  const ran = [];
  const jobs = {
    withTransaction: (options, work) => work(options),
    claimNext: async () => queued.shift() || null,
    claimStalled: async () => null,
    nextDue: async () => null,
    renew: async () => true,
    release: async () => true,
    finish: async (job, status) => finished.push([job.id, status])
  };
  const runner = startAppJobRunner({
    jobs,
    systemContext: () => ({ forWorkspace: () => ({}) }),
    notices: { subscribe: () => () => {} },
    run: async (job) => {
      ran.push(job.id);
      if (job.outcome === "fails") throw new Error("The model is down.");
      if (job.outcome === "taken over") throw new RunTakenOver(`Task ${job.id}`);
    }
  });
  // Two at a time; the third is claimed as soon as one of the first two ends, not at the next scan.
  await settled(() => ran.length === 3 && finished.length === 2);
  await runner.drain();
  assert.deepEqual(ran, [1, 2, 3]);
  assert.deepEqual(finished.sort(), [[1, "done"], [2, "failed"]]);
});

// A task that failed is marked failed for its app, and its error goes to the log: the server's people can see why.
test("the app job runner logs a task that failed, with its error", async (context) => {
  quiet(context);
  clockOf(context);
  const logged = context.mock.method(console, "error", () => {});
  const failure = new Error("The model is down.");
  const queued = [{ id: 2, workspaceId: 7 }];
  const finished = [];
  const jobs = {
    withTransaction: (options, work) => work(options),
    claimNext: async () => queued.shift() || null,
    claimStalled: async () => null,
    nextDue: async () => null,
    renew: async () => true,
    release: async () => true,
    finish: async (job, status) => finished.push([job.id, status])
  };
  const runner = startAppJobRunner({
    jobs,
    systemContext: () => ({ forWorkspace: () => ({}) }),
    notices: { subscribe: () => () => {} },
    run: async () => {
      throw failure;
    }
  });
  await settled(() => finished.length === 1);
  await runner.drain();
  assert.deepEqual(finished, [[2, "failed"]]);
  assert.deepEqual(logged.mock.calls.map((call) => call.arguments), [["Apps task 2 failed:", failure]]);
});

test("draining the routine runner hands over a run still going: it stops, and its lease ends at once", async (context) => {
  quiet(context);
  clockOf(context);
  let routine = { id: 4, name: "News" };
  const changes = [];
  let signal = null;
  const work = {
    claimRoutine: async () => {
      const due = routine;
      routine = null;
      return due;
    },
    claimStalledRoutine: async () => null,
    renewRoutineRun: async () => true,
    changeRoutineRun: async (_routine, fields) => changes.push(fields),
    now: () => "now()"
  };
  const runner = startRoutineRunner({
    work,
    systemContext: () => ({}),
    run: (_routine, runSignal) => ((signal = runSignal), untilAborted(runSignal))
  });
  await settled(() => signal);
  await runner.drain();
  assert.equal(signal.reason instanceof RunTakenOver, true, "stopped at its next step");
  assert.deepEqual(changes, [{ runLeaseUntil: "now()" }], "its lease ends now, so another server carries it on at once");
});

/** Notices as the servers share them (packages/notices): what each publishes, and each topic's listeners here. */
function sharedNotices() {
  const listeners = new Map();
  const published = [];
  return {
    published,
    publish: async (topic, key, event) => {
      published.push([topic, String(key)]);
      for (const listener of listeners.get(`${topic}:${key}`) ?? []) listener(event);
    },
    subscribe: (topic, key, listener) => {
      const name = `${topic}:${key}`;
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(listener);
      return () => listeners.get(name)?.delete(listener);
    }
  };
}

// A graceful stop waits for no lease to lapse and for no run to finish (the owner's "Will they restart immediately?"):
// each run still going stops at once, mid model call too, and its lease ends as soon as it has stopped, and the other
// servers hear it and claim it straight away, not at their next scan.
test("a stopping server's routine runner hands its runs over at once, without waiting for them to finish, and tells the other servers", async (context) => {
  quiet(context);
  const clock = clockOf(context);
  let routine = { id: 4, name: "News" };
  const changes = [];
  let signal = null;
  const notices = sharedNotices();
  const work = {
    claimRoutine: async () => {
      const due = routine;
      routine = null;
      return due;
    },
    claimStalledRoutine: async () => null,
    renewRoutineRun: async () => true,
    changeRoutineRun: async (_routine, fields) => changes.push(fields),
    now: () => "now()"
  };
  const runner = startRoutineRunner({
    work,
    systemContext: () => ({}),
    notices,
    run: (_routine, runSignal) => ((signal = runSignal), untilAborted(runSignal))
  });
  await settled(() => signal);
  // No time passes on the drain: the hand-over's wait is held, so finishing proves none of it was waited out.
  await runner.drain();
  assert.equal(signal.reason instanceof RunTakenOver, true, "stopped mid call");
  assert.deepEqual(changes, [{ runLeaseUntil: "now()" }]);
  assert.deepEqual(notices.published, [["routines", "all"]], "the other servers are told");
  assert.equal(clock.pending.size, 0, "nothing of the runner's is left waiting");
});

test("a routine runner claims at once when another server hands routines over, not at its next scan", async (context) => {
  quiet(context);
  clockOf(context);
  const notices = sharedNotices();
  let claims = 0;
  const work = {
    claimRoutine: async () => ((claims += 1), null),
    claimStalledRoutine: async () => null,
    renewRoutineRun: async () => true,
    changeRoutineRun: async () => {},
    now: () => "now()"
  };
  const runner = startRoutineRunner({ work, systemContext: () => ({}), notices, run: async () => {} });
  context.after(() => runner.drain());
  await settled(() => false);
  assert.equal(claims, 1, "its first scan, then none until its next");
  await notices.publish("routines", "all", {});
  await settled(() => claims === 2);
  assert.equal(claims, 2, "it looked again as soon as it heard");
});

test("a stopping server's app job runner hands its tasks over at once and tells the other servers", async (context) => {
  quiet(context);
  const clock = clockOf(context);
  const queued = [{ id: 9, workspaceId: 7 }];
  const released = [];
  let signal = null;
  const notices = sharedNotices();
  const jobs = {
    withTransaction: (options, work) => work(options),
    claimNext: async () => queued.shift() || null,
    claimStalled: async () => null,
    nextDue: async () => null,
    renew: async () => true,
    release: async (job) => (released.push(job.id), true),
    finish: async () => {}
  };
  const runner = startAppJobRunner({
    jobs,
    systemContext: () => ({ forWorkspace: () => ({}) }),
    notices,
    run: (_job, runSignal) => ((signal = runSignal), untilAborted(runSignal))
  });
  await settled(() => signal);
  // No time passes on the drain: the hand-over's wait is held, so finishing proves none of it was waited out.
  await runner.drain();
  assert.deepEqual(released, [9]);
  assert.deepEqual(notices.published, [["apps-jobs", "all"]], "the other servers are told");
  assert.equal(clock.pending.size, 0, "nothing of the runner's is left waiting");
});

test("an app job runner told during a scan looks again before the scan ends, so the task handed over isn't left to the next one", async (context) => {
  quiet(context);
  clockOf(context);
  const notices = sharedNotices();
  let claims = 0;
  const jobs = {
    withTransaction: (options, work) => work(options),
    claimNext: async () => ((claims += 1), null),
    claimStalled: async () => null,
    nextDue: async () => null,
    renew: async () => true,
    release: async () => true,
    finish: async () => {}
  };
  const runner = startAppJobRunner({ jobs, systemContext: () => ({ forWorkspace: () => ({}) }), notices, run: async () => {} });
  context.after(() => runner.drain());
  // The first scan is still under way (its first claim answered nothing, the stalled claim not yet) when another server
  // hands a task over.
  assert.equal(claims, 1);
  await notices.publish("apps-jobs", "all", {});
  await settled(() => claims === 2);
  assert.equal(claims, 2, "it looked again as soon as it heard");
});
