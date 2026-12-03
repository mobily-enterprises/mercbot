import assert from "node:assert/strict";
import test from "node:test";
import { everyFreeTick } from "../../packages/files/src/server/gvisor.js";

// A sandbox's memory is read from outside every second (a run) or five (a computer's session) with `runsc events`,
// which can take up to its 10 s timeout on a busy server. A tick while the last read still runs is skipped, so a slow
// read never has more started beside it: the reads it would add are the load that made it slow.
test("a sandbox's memory watch starts no read while the last one still runs, and goes on once it answers", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  let reads = 0;
  let answer = () => {};
  const timer = everyFreeTick(() => {
    reads += 1;
    return new Promise((resolve) => {
      answer = resolve;
    });
  }, 1000);
  context.after(() => clearInterval(timer));
  context.mock.timers.tick(1000);
  for (let second = 0; second < 9; second += 1) context.mock.timers.tick(1000);
  assert.equal(reads, 1, "nine ticks while the first read runs start no other");
  answer();
  await new Promise(setImmediate);
  context.mock.timers.tick(1000);
  assert.equal(reads, 2, "the next tick after it answered reads again");
});
