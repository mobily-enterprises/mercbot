import assert from "node:assert/strict";
import test from "node:test";
import { earliest, startWakeLoop } from "../../packages/notices/src/server/wakeLoop.js";

// The wake loop every background loop waits with (D-15, D-222, wakeLoop.js), on a clock the test moves
// (context.mock.timers, its setTimeout and Date): when it looks again after each kind of look, what wakeAt and stop do,
// and `earliest`. Each loop's own work is a stand-in look that keeps when it ran.

// 12:00:30 UTC: thirty seconds past a whole minute.
const START = Date.UTC(2026, 11, 12, 12, 0, 30);

/** A few turns of the event loop, for what a look's end starts (its promise's `then`) to run. */
async function settled() {
  for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

/**
 * The test's clock at START, and a loop whose look answers `answers` in turn (a value, or an Error it throws; null once
 * they run out), keeping in `looks` how long after START each look ran. Stopped when the test ends.
 */
async function looping(context, answers = [], settings = {}) {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: START });
  const looks = [];
  const queue = [...answers];
  const loop = startWakeLoop({
    ...settings,
    look: async () => {
      looks.push(Date.now() - START);
      const answer = queue.length ? queue.shift() : null;
      if (answer instanceof Error) throw answer;
      return typeof answer === "function" ? answer() : answer;
    }
  });
  context.after(() => loop.stop());
  await settled();
  /** Moves the clock `ms` on, and lets what its timers start run. */
  const pass = async (ms) => {
    context.mock.timers.tick(ms);
    await settled();
  };
  return { loop, looks, pass };
}

test("a loop looks at once, and again a minute after a look that names no time", async (context) => {
  const { looks, pass } = await looping(context);
  assert.deepEqual(looks, [0]);
  await pass(59_999);
  assert.deepEqual(looks, [0]);
  await pass(1);
  assert.deepEqual(looks, [0, 60_000]);
});

test("a look that names a time within the minute is followed by the next look then", async (context) => {
  const { looks, pass } = await looping(context, [START + 20_000]);
  await pass(19_999);
  assert.deepEqual(looks, [0]);
  await pass(1);
  assert.deepEqual(looks, [0, 20_000]);
});

test("a look that throws is heard, and the loop looks again five seconds later", async (context) => {
  const heard = [];
  const unreachable = new Error("database unreachable");
  const { looks, pass } = await looping(context, [unreachable], { failed: (error) => heard.push(error) });
  assert.deepEqual(heard, [unreachable]);
  await pass(4_999);
  assert.deepEqual(looks, [0]);
  await pass(1);
  assert.deepEqual(looks, [0, 5_000]);
});

test("a look that names a time already past is followed by the next look a second later, never at once", async (context) => {
  const { looks, pass } = await looping(context, [new Date(START - 5_000)]);
  assert.deepEqual(looks, [0], "it doesn't look again at once");
  await pass(999);
  assert.deepEqual(looks, [0]);
  await pass(1);
  assert.deepEqual(looks, [0, 1_000]);
});

test("a loop on the minute looks again a second past the next whole minute after a look that names no time", async (context) => {
  const { looks, pass } = await looping(context, [], { onTheMinute: true });
  // From 12:00:30 to 12:01:01.
  await pass(30_999);
  assert.deepEqual(looks, [0]);
  await pass(1);
  assert.deepEqual(looks, [0, 31_000]);
});

test("wakeAt brings the next look forward to the time it names", async (context) => {
  const { loop, looks, pass } = await looping(context);
  loop.wakeAt(START + 10_000);
  await pass(9_999);
  assert.deepEqual(looks, [0]);
  await pass(1);
  assert.deepEqual(looks, [0, 10_000]);
});

test("wakeAt during a look has the sleep after it end no later than the time it names", async (context) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  // The first look waits for the test, then names no time: the minute's sleep, which wakeAt shortens.
  const { loop, looks, pass } = await looping(context, [() => gate.then(() => null)]);
  loop.wakeAt(START + 10_000);
  release();
  await settled();
  await pass(9_999);
  assert.deepEqual(looks, [0]);
  await pass(1);
  assert.deepEqual(looks, [0, 10_000]);
});

test("stop waits for the look in progress to end, and no look follows", async (context) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { loop, looks, pass } = await looping(context, [() => gate.then(() => null)]);
  let stopped = false;
  const stopping = loop.stop().then(() => { stopped = true; });
  await settled();
  assert.equal(stopped, false, "the look is still running");
  release();
  await stopping;
  await pass(120_000);
  assert.deepEqual(looks, [0]);
});

// A server's bot loops tell when their first looks have ended (botLoops.js looked): the work due as they started is
// claimed by then, so a test waits on it, never on a window of time.
test("looked settles once the first look has ended, after the look a wake during it asked for", async (context) => {
  const gates = [];
  const gate = () => new Promise((resolve) => gates.push(resolve)).then(() => null);
  const { loop, looks } = await looping(context, [gate, gate]);
  let looked = false;
  loop.looked.then(() => { looked = true; });
  loop.wake();
  gates.shift()();
  await settled();
  // Read while the look the wake asked for still runs, and asserted once it has ended, so a failure leaves no look running.
  const meanwhile = { looks: [...looks], looked };
  gates.shift()();
  await settled();
  assert.deepEqual({ meanwhile, looked }, { meanwhile: { looks: [0, 0], looked: false }, looked: true });
});

test("earliest is the first of the times it's given, as a Date, leaving missing ones out", () => {
  assert.deepEqual(
    earliest(null, "2026-12-12T12:00:05.000Z", undefined, new Date("2026-12-12T12:00:03.000Z"), Date.UTC(2026, 11, 12, 12, 0, 4)),
    new Date("2026-12-12T12:00:03.000Z")
  );
  assert.equal(earliest(null, undefined, "not a time"), null);
  assert.equal(earliest(), null);
});
