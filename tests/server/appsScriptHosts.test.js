import assert from "node:assert/strict";
import test from "node:test";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";

// What each kind of script may reach of the home's layers and mail (D-246, D-249, D-254, D-256), run in the sandbox as
// its tests are: a button's and a job's have the calendars, address books, the layers' nudge and the mail; a screen's
// data runs as whoever opens the screen and could copy what it reads into records everyone sees (D-136, amended), so it
// has none of them, nor has a rule.

const SEEN = "async function main() { return [typeof calendars, typeof addressBooks, typeof layers, typeof mail]; }";

test("a button's and a job's scripts reach the home's calendars, address books, layers and mail, and a screen's data and a rule none of them", async (context) => {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const seen = {};
  for (const kind of ["action", "job", "source", "rule"]) {
    const [result] = await runTests({ key: "peek", kind, summary: "peek", code: SEEN, tests: [{ name: "peek", input: {}, expect: null }] }, []);
    seen[kind] = result.got ?? result.error;
  }
  const all = ["object", "object", "object", "object"];
  const none = ["undefined", "undefined", "undefined", "undefined"];
  assert.deepEqual(seen, { action: all, job: all, source: none, rule: none });
});
