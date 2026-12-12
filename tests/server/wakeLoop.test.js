import assert from "node:assert/strict";
import test from "node:test";
import { LONGEST_TIMER_MS, delayUntil } from "../../packages/notices/src/server/wakeLoop.js";

// A timer for a time far off is set for at most the longest Node keeps (2^31 - 1 ms): a longer one would run after 1 ms.
// Its owner, finding the time still ahead when it ends, sets it again (remoteMounts.js's key swap and drain).
test("a timer's delay until a time is what's left, none for a time past, and at most the longest Node keeps", () => {
  const now = Date.parse("2026-12-11T12:00:00.000Z");
  assert.equal(LONGEST_TIMER_MS, 2_147_483_647);
  assert.deepEqual(
    [delayUntil(now + 50_000, now), delayUntil(now - 5, now), delayUntil(now + 30 * 86_400_000, now)],
    [50_000, 0, 2_147_483_647]
  );
});
