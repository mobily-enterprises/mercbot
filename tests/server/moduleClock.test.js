import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test, { after } from "node:test";
import { moduleClock } from "../support/moduleClock.mjs";
import { tempFolder } from "../support/tempFolder.mjs";

// The clock a test moves for one module's own timers (tests/support/moduleClock.mjs), which over forty test files rely
// on: each of its rules is proved here on a small module of the file's own, which sets its timers itself or through a
// library it calls, and reads its own clock.
const dir = await tempFolder({ after }, "mb-module-clock-");
const MODULE = path.join(dir, "clockModule.mjs");
const LIBRARY = path.join(dir, "clockLibrary.mjs");
await writeFile(LIBRARY, "export const wait = (ms, work) => setTimeout(work, ms);\n");
await writeFile(MODULE, `import { wait } from "./clockLibrary.mjs";
export const later = (ms, work) => setTimeout(work, ms);
export const repeat = (ms, work) => setInterval(work, ms);
export const stop = (timer) => clearTimeout(timer);
export const stopRepeating = (timer) => clearInterval(timer);
export const laterNoting = (ms, seen) => setTimeout(() => seen.push(performance.now()), ms);
export const repeatNoting = (ms, seen) => setInterval(() => seen.push(performance.now()), ms);
export const readings = () => ({ now: performance.now(), date: Date.now() });
export const laterThroughLibrary = (ms, work) => wait(ms, work);
export const laterNextTurn = (ms, work) => setImmediate(() => setTimeout(work, ms));
`);
const mod = await import(pathToFileURL(MODULE).href);
// A time no real reading reaches in a test: ten days.
const FAR = 10 * 24 * 3_600_000;

test("a module's timer asked for longer than Node can time runs after 1 ms, as Node runs it", async (context) => {
  // A delay past the longest Node can time (2^31 - 1 ms, about 24.8 days) runs after 1 ms, as Node runs it, never after
  // the time asked: a test never proves a wait Node wouldn't keep. A module sleeping until a far-off time would spin.
  const clock = moduleClock(context, MODULE);
  context.mock.method(process, "emitWarning", () => {});
  const ran = [];
  mod.later(2 ** 31, () => ran.push("timeout"));
  const every = mod.repeat(2 ** 32, () => ran.push("interval"));
  await clock.advance(1);
  mod.stopRepeating(every);
  assert.deepEqual(ran, ["timeout", "interval"]);
});

test("a module's timer runs only once the clock reaches its time", async (context) => {
  const clock = moduleClock(context, MODULE);
  const ran = [];
  mod.later(10, () => ran.push("ran"));
  await clock.advance(9);
  assert.deepEqual(ran, []);
  await clock.advance(1);
  assert.deepEqual(ran, ["ran"]);
});

test("a module's due timers run in the order of their times, not the order they were set", async (context) => {
  const clock = moduleClock(context, MODULE);
  const ran = [];
  mod.later(30, () => ran.push(30));
  mod.later(10, () => ran.push(10));
  mod.later(20, () => ran.push(20));
  await clock.advance(30);
  assert.deepEqual(ran, [10, 20, 30]);
});

test("the module's performance.now reads each timer's own time as it runs", async (context) => {
  const clock = moduleClock(context, MODULE);
  const seen = [];
  mod.laterNoting(25, seen);
  mod.laterNoting(5, seen);
  await clock.advance(40);
  assert.deepEqual(seen, [5, 25]);
  assert.equal(mod.readings().now, 40);
});

test("performance.now outside the module reads the real time, not the moved clock", async (context) => {
  const realNow = performance.now.bind(performance);
  const clock = moduleClock(context, MODULE);
  await clock.advance(FAR);
  const before = realNow();
  const read = performance.now();
  const afterwards = realNow();
  assert.equal(mod.readings().now, FAR);
  assert.ok(before <= read && read <= afterwards, `the test read ${read}, the real time then being ${before} to ${afterwards}`);
});

test("a module's interval runs again every period", async (context) => {
  const clock = moduleClock(context, MODULE);
  const seen = [];
  const every = mod.repeatNoting(10, seen);
  await clock.advance(35);
  mod.stopRepeating(every);
  assert.deepEqual(seen, [10, 20, 30]);
});

test("clearInterval stops a module's interval", async (context) => {
  const clock = moduleClock(context, MODULE);
  const seen = [];
  const every = mod.repeatNoting(10, seen);
  await clock.advance(10);
  mod.stopRepeating(every);
  await clock.advance(100);
  assert.deepEqual(seen, [10]);
  assert.equal(clock.pending.size, 0);
});

test("clearTimeout takes a module's timer away, and its other timers still run", async (context) => {
  const clock = moduleClock(context, MODULE);
  const ran = [];
  const gone = mod.later(10, () => ran.push("cleared"));
  mod.later(20, () => ran.push("kept"));
  mod.stop(gone);
  await clock.advance(20);
  assert.deepEqual(ran, ["kept"]);
  assert.equal(clock.pending.size, 0);
});

test("a timer set outside the module runs in Node, on the real time, and isn't held", async (context) => {
  const clock = moduleClock(context, MODULE);
  // Checked before the wait, so a timer held wrongly fails here rather than waiting forever.
  const ran = new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(clock.made, []);
  await ran;
});

test("clearTimeout of a timer set outside the module clears it in Node", async (context) => {
  moduleClock(context, MODULE);
  const ran = [];
  const cleared = setTimeout(() => ran.push("cleared"), 0);
  clearTimeout(cleared);
  // Node runs timers of the same delay in the order they were set: once this one has run, the cleared one would have.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(ran, []);
});

test("a module's timer answers hasRef, unref and ref as Node's do", async (context) => {
  const clock = moduleClock(context, MODULE);
  const timer = mod.later(10, () => {});
  assert.equal(timer.hasRef(), true);
  assert.equal(timer.unref(), timer);
  assert.equal(timer.hasRef(), false);
  assert.equal(timer.ref(), timer);
  assert.equal(timer.hasRef(), true);
  await clock.advance(10);
});

test("with dates, the module's Date.now reads the moved clock from the real time the clock was made", async (context) => {
  const before = Date.now();
  const clock = moduleClock(context, MODULE, { dates: true });
  const made = Date.now();
  await clock.advance(FAR);
  const read = mod.readings().date;
  assert.ok(before + FAR <= read && read <= made + FAR, `the module read ${read}, the clock made between ${before} and ${made}`);
});

test("with dates, Date.now outside the module reads the real time", async (context) => {
  const realDate = Date.now;
  const clock = moduleClock(context, MODULE, { dates: true });
  await clock.advance(FAR);
  const before = realDate();
  const read = Date.now();
  const afterwards = realDate();
  assert.ok(before <= read && read <= afterwards, `the test read ${read}, the real time then being ${before} to ${afterwards}`);
});

test("without dates, the module's Date.now reads the real time", async (context) => {
  const clock = moduleClock(context, MODULE);
  await clock.advance(FAR);
  const before = Date.now();
  const read = mod.readings().date;
  const afterwards = Date.now();
  assert.ok(before <= read && read <= afterwards, `the module read ${read}, the real time then being ${before} to ${afterwards}`);
});

test("with within, a timer a library sets while the module calls it is the module's", async (context) => {
  const clock = moduleClock(context, MODULE, { within: true });
  const ran = [];
  mod.laterThroughLibrary(10_000, () => ran.push("ran"));
  assert.equal(clock.pending.size, 1);
  await clock.advance(10_000);
  assert.deepEqual(ran, ["ran"]);
});

test("without within, a timer a library sets while the module calls it runs in Node", async (context) => {
  const clock = moduleClock(context, MODULE);
  // Checked before the wait, so a timer held wrongly fails here rather than waiting forever.
  const ran = new Promise((resolve) => mod.laterThroughLibrary(0, resolve));
  assert.deepEqual(clock.made, []);
  await ran;
});

test("passTimeout waits for the module's next timeout and answers none waiting when it passed their length", async (context) => {
  const clock = moduleClock(context, MODULE);
  const ran = [];
  mod.laterNextTurn(100, () => ran.push("ran"));
  assert.deepEqual(await clock.passTimeout(100), []);
  assert.deepEqual(ran, ["ran"]);
  assert.equal(clock.now(), 100);
});

test("passTimeout answers the module's timeouts still waiting when it passed less than their length", async (context) => {
  const clock = moduleClock(context, MODULE);
  mod.laterNextTurn(100, () => {});
  const waiting = await clock.passTimeout(40);
  assert.equal(waiting.length, 1);
  assert.equal(waiting[0], clock.made[0]);
  await clock.advance(60);
  assert.equal(clock.timeouts(), 0);
});

test("passTimeout waits for a timeout, not for an interval the module set", async (context) => {
  const clock = moduleClock(context, MODULE);
  const seen = [];
  const every = mod.repeatNoting(30, seen);
  const ran = [];
  mod.laterNextTurn(100, () => ran.push("ran"));
  assert.deepEqual(await clock.passTimeout(100), []);
  mod.stopRepeating(every);
  assert.deepEqual([seen, ran], [[30, 60, 90], ["ran"]]);
});

// Its sixty turns take milliseconds: the test's own limit only catches passTimeout waiting forever, as it did unbounded.
test("passTimeout fails, naming the module's files, when the module sets no timeout within its limit", { timeout: 10_000 }, async (context) => {
  // passTimeout's limit is real time, read through performance.now as the clock is made: here each reading is a second
  // later, so the limit comes after sixty turns of the event loop instead of a minute.
  let real = 0;
  Object.defineProperty(performance, "now", { value: () => (real += 1000), configurable: true, writable: true });
  try {
    const clock = moduleClock(context, [MODULE, LIBRARY]);
    await assert.rejects(clock.passTimeout(500), { message: `passTimeout(500) waited 60 s for a timeout from ${MODULE}, ${LIBRARY}, and it set none.` });
  } finally {
    // The clock's mocks end first, so none puts this reading back once the test ends; then Node's own is read again.
    context.mock.reset();
    delete performance.now;
  }
});
