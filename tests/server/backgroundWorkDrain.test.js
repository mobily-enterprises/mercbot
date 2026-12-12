import assert from "node:assert/strict";
import test from "node:test";
import { createBackgroundWork, settledWithin } from "../../packages/bots/src/server/backgroundWork.js";

// A server shutting down drains its background work (D-19): the work that work starts as it ends too, and never past the
// time it was given; and a wait for work leaves no timer behind to keep a closed server's process alive.

/** Lets every promise that can settle now settle: setImmediate runs after them, and no test here moves it. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a drain waits for work that background work starts as it ends", async () => {
  const background = createBackgroundWork();
  let releaseFollowUp;
  const followUp = new Promise((resolve) => {
    releaseFollowUp = resolve;
  });
  let followUpDone = false;
  // A finished reply that answers a message which arrived meanwhile: its follow-up is added as it ends.
  background.add(Promise.resolve().then(() => background.add(followUp.then(() => {
    followUpDone = true;
  }))));
  let drained = false;
  const draining = background.drain(10000).then(() => {
    drained = true;
  });
  await settle();
  assert.equal(drained, false, "the follow-up is still running");
  releaseFollowUp();
  await draining;
  assert.equal(followUpDone, true);
});

test("a drain gives up at its deadline on work that never ends", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-12T10:00:00Z") });
  const background = createBackgroundWork();
  background.add(new Promise(() => {}));
  let drained = false;
  const draining = background.drain(20000).then(() => {
    drained = true;
  });
  context.mock.timers.tick(19999);
  await settle();
  assert.equal(drained, false, "a millisecond before its deadline it still waits");
  context.mock.timers.tick(1);
  await settle();
  assert.equal(drained, true, "at its deadline it ends");
  await draining;
});

test("a wait for work that hasn't settled ends with nothing when its time is up", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let answer = "still waiting";
  const waiting = settledWithin(new Promise(() => {}), 20000).then((value) => {
    answer = value;
  });
  context.mock.timers.tick(19999);
  await settle();
  assert.equal(answer, "still waiting");
  context.mock.timers.tick(1);
  await waiting;
  assert.equal(answer, undefined);
});

test("a wait for work that settled first leaves no timer behind", async () => {
  const timers = () => process.getActiveResourcesInfo().filter((resource) => resource === "Timeout").length;
  const before = timers();
  assert.equal(await settledWithin(Promise.resolve("done"), 2000), "done");
  assert.equal(timers(), before);
});
