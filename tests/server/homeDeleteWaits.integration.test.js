import assert from "node:assert/strict";
import test from "node:test";
import { waitingOn } from "../support/lockWaits.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The tests' wait for a statement stuck on a lock (tests/support/lockWaits.mjs waitingOn) ends with its own
// failure when nothing waits, also in a test that holds Date (holdToday, mock.timers' Date): its bound runs on the
// machine's own clock. The test's own time limit only catches a wait that never ends.
test("a wait for a lock that never comes fails with its own words while Date is held", { timeout: 5_000 }, async (context) => {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-14T09:00:00.000Z") });
  await assert.rejects(waitingOn(knex, { statement: "update nothing here", withinMs: 200 }), {
    message: "nothing waited on a lock running update nothing here"
  });
});
