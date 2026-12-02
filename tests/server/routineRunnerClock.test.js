import assert from "node:assert/strict";
import test from "node:test";
import { startRoutineRunner } from "../../packages/bots/src/server/routineRunner.js";

// A routine is due by the database's clock (D-15), and the run that claims it moves its next run on before it runs, so
// exactly one server runs it. That next run comes after the one claimed, even on a server whose own clock is behind the
// database's: counted from the server's clock alone, it would be the very run just claimed, due again at once.

/** The runner's next-run rule, as it hands it to the claim. */
function nextRunRule(context) {
  let nextRunOf = null;
  const work = {
    claimRoutine: async (rule) => ((nextRunOf = rule), null),
    claimStalledRoutine: async () => null
  };
  const runner = startRoutineRunner({ work, systemContext: () => ({}), run: async () => {} });
  context.after(() => runner.drain());
  assert.equal(typeof nextRunOf, "function", "the runner's first scan asked for a due routine");
  return nextRunOf;
}

/** 09:00 UTC on the day `days` from today. */
const nineOclock = (days) => {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + days);
  day.setUTCHours(9, 0, 0, 0);
  return day.toISOString();
};

test("a claimed routine's next run is after the run claimed, on a server whose clock is behind the database's", (context) => {
  const nextRunOf = nextRunRule(context);
  // The database's clock says the run at 09:00 two days from now is due; this server's clock is still at today.
  const claimed = { cron: "0 9 * * *", timezone: "UTC", nextRunAt: nineOclock(2) };
  assert.equal(nextRunOf(claimed), nineOclock(3));
});

test("a claimed routine's runs missed while every server was down collapse into one: its next run is counted from now", (context) => {
  const nextRunOf = nextRunRule(context);
  const missed = { cron: "0 9 * * *", timezone: "UTC", nextRunAt: nineOclock(-5) };
  const firstAfterNow = Date.parse(nineOclock(0)) > Date.now() ? nineOclock(0) : nineOclock(1);
  assert.equal(nextRunOf(missed), firstAfterNow);
});
