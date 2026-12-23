import assert from "node:assert/strict";
import test from "node:test";
import { createComputerHolds, holdEndingListeners } from "../../packages/computer/src/server/computerHolds.js";

// D-153 (computerHolds.js): five minutes before a hand-over's hold of a computer ends, its bot is told. A bot that was busy
// then (its turn couldn't start) is told again at the next round of the idle timer, while the hold lasts; and who hears it
// answers whether every bot could start. The time is the test's own clock, moved as the idle timer's rounds come.

const T0 = Date.parse("2026-12-10T09:00:00.000Z");
const MINUTE = 60_000;

/** Waits until what a round started has finished: telling the bot, and what its answer changes (its `warning` ends). */
const settled = async (computer) => {
  while (computer.warning) await new Promise(setImmediate);
};

test("a held computer's bot that was busy when told its hold ends is told again at the next round, and no more once it heard", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: T0 });
  const told = [];
  const holds = createComputerHolds({ holdEnding: async (computerId) => told.push(computerId) > 1 });
  const computer = { computerId: "1", state: "awake" };
  holds.hold(computer, true);
  context.mock.timers.tick(55 * MINUTE + 30_000);
  holds.warnIfEnding(computer);
  await settled(computer);
  assert.deepEqual(told, ["1"], "told, but its bot was busy");
  context.mock.timers.tick(30_000);
  holds.warnIfEnding(computer);
  await settled(computer);
  assert.deepEqual(told, ["1", "1"], "told again at the next round");
  context.mock.timers.tick(30_000);
  holds.warnIfEnding(computer);
  await settled(computer);
  assert.deepEqual(told, ["1", "1"], "it heard, so it's told no more");
});

test("who hears a hold ending answers false when one of them couldn't start, and true when every one could", async () => {
  const place = { chatId: "4", workspaceId: "3" };
  const heard = [];
  const listeners = holdEndingListeners(async () => place);
  listeners.onHoldEnding(async (event) => (heard.push(event), true));
  const stopBusy = listeners.onHoldEnding(async () => false);
  assert.equal(await listeners.told(9), false);
  stopBusy();
  assert.equal(await listeners.told(9), true);
  assert.deepEqual(heard, [{ computerId: "9", place }, { computerId: "9", place }]);
});

test("a hold ending on a computer with no place in a chat is told to nobody, and counts as heard", async () => {
  const listeners = holdEndingListeners(async () => null);
  listeners.onHoldEnding(async () => assert.fail("nobody hears it"));
  assert.equal(await listeners.told(9), true);
});
