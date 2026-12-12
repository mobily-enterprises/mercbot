import assert from "node:assert/strict";
import test from "node:test";
import { jobEnded } from "../../packages/bots/src/server/botReplies.js";

// A bot's working folder is emptied as its job ends (D-184): when its reply is posted, unless its goal goes on to another
// round; the shell itself keeps it while one of the bot's commands still runs.
const partsWith = (goal, clear = async () => true) => {
  const cleared = [];
  return {
    cleared,
    parts: { goals: { openGoal: async () => goal }, work: { clear: async (id) => (cleared.push(id), clear(id)) } }
  };
};
const seat = { id: "36", chat_id: "31", chat_bot_id: 23 };

test("a reply ends the bot's job: its working folder is emptied", async () => {
  // The engine's open goal is an active or a paused one; a complete or blocked goal is never answered as open.
  const { parts, cleared } = partsWith(null);
  await jobEnded(parts, seat);
  assert.deepEqual(cleared, ["23"], "no open goal");
});

test("a goal still going keeps it for its next round, paused for a card's answer too", async () => {
  for (const status of ["active", "paused"]) {
    const going = partsWith({ status });
    await jobEnded(going.parts, seat);
    assert.deepEqual(going.cleared, [], status);
  }
});

test("a turn with no seat has no working folder to empty", async () => {
  const seatless = partsWith(null);
  await jobEnded(seatless.parts, { ...seat, chat_bot_id: null });
  assert.deepEqual(seatless.cleared, []);
});

test("emptying that fails never fails the reply", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { parts } = partsWith(null, async () => {
    throw new Error("bucket unreachable");
  });
  await jobEnded(parts, seat);
  assert.deepEqual(console.warn.mock.calls.map((call) => call.arguments), [["Emptying bot 36's working folder in chat 31 failed: bucket unreachable"]]);
});
