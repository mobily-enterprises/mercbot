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

// The server's clock, which the test sets: the rule counts "now" from it (Date), never from the day the test runs.
const at = (context, iso) => context.mock.timers.enable({ apis: ["Date"], now: new Date(iso) });

test("a claimed routine's next run is after the run claimed, on a server whose clock is behind the database's", (context) => {
  at(context, "2026-12-02T10:00:00.000Z");
  const nextRunOf = nextRunRule(context);
  // The database's clock says the run at 09:00 two days from now is due; this server's clock is still at today.
  const claimed = { cron: "0 9 * * *", timezone: "UTC", nextRunAt: "2026-12-04T09:00:00.000Z" };
  assert.equal(nextRunOf(claimed), "2026-12-05T09:00:00.000Z");
});

test("a claimed routine's runs missed while every server was down collapse into one: its next run is counted from now", (context) => {
  // A moment before today's run: the next is today's, not the day after the last one missed.
  at(context, "2026-12-02T08:59:59.999Z");
  const nextRunOf = nextRunRule(context);
  const missed = { cron: "0 9 * * *", timezone: "UTC", nextRunAt: "2026-11-27T09:00:00.000Z" };
  assert.equal(nextRunOf(missed), "2026-12-02T09:00:00.000Z");
});

test("a routine's run that fails outside its chat's turn is logged with the routine, never dropped silently", async (context) => {
  const logged = [];
  context.mock.method(console, "error", (...args) => logged.push(args.map(String).join(" ")));
  let due = { id: "7", name: "Morning", cron: "0 9 * * *", timezone: "UTC", nextRunAt: null };
  let failed;
  const ended = new Promise((resolve) => {
    failed = resolve;
  });
  const work = {
    claimRoutine: async () => {
      const routine = due;
      due = null;
      return routine;
    },
    claimStalledRoutine: async () => null,
    renewRoutineRun: async () => true,
    changeRoutineRun: async () => null,
    now: () => "now()"
  };
  const run = async () => {
    setImmediate(failed);
    throw new Error("the database went away");
  };
  const runner = startRoutineRunner({ work, systemContext: () => ({}), run });
  await ended;
  await runner.drain();
  assert.deepEqual(logged, ['Routine 7 ("Morning") failed: the database went away. Its lease runs out, and another run tries it again.']);
});
