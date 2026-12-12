import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// Training records' mark_renewed as a person's records of a course grow (D-141): it reads the changed records in one
// call, then the person's records of the course a hundred a call, and saves its marks a hundred a call, within a job
// run's 200 record calls, each record saved counting as one. Each run is one of the script's own tests, on the script
// checks' records, its record calls counted as it makes them.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

/** Ana's `count` records of First aid, a year apart, the newest last; the run is for a change to the newest. */
async function renewing(count) {
  const records = {
    courses: [{ name: "First aid", valid_months: 36 }],
    training_records: Array.from({ length: count }, (_, index) => ({ who: "Ana", course: "1", completed_on: `${1700 + index}-06-01` }))
  };
  const { value, calls } = await runTemplateScript(pool, "training", "mark_renewed", { input: { changes: [{ action: "create", record: { id: String(count) } }] }, records });
  return {
    value,
    reads: calls.filter((call) => call.operation === "list").length,
    saved: calls.filter((call) => call.operation === "updateMany").map((call) => call.args[1].length)
  };
}

test("mark_renewed marks a person's 2 earlier records of a course in 2 reads and one save", async () => {
  assert.deepEqual(await renewing(3), { value: { marked: 2 }, reads: 2, saved: [2] });
});

test("mark_renewed marks every one of 149 earlier records past the first hundred, reading them a hundred a call", async () => {
  assert.deepEqual(await renewing(150), { value: { marked: 149 }, reads: 3, saved: [100, 49] });
});

test("mark_renewed marks what its run's 200 record calls leave room for, and no more", async () => {
  // 1 read of the change, 4 pages of 100 (the last empty), then 195 marks: 200 calls.
  assert.deepEqual(await renewing(300), { value: { marked: 195 }, reads: 5, saved: [100, 95] });
});

test("mark_renewed unmarks a record that is the latest again, and marks the one it outdates", async () => {
  // Ana's 2026 record was marked renewed by one dated 2027 that was then changed to 2023: the 2026 one counts again.
  const records = {
    courses: [{ name: "First aid", valid_months: 36 }],
    training_records: [
      { who: "Ana", course: "1", completed_on: "2026-06-01", renewed: true },
      { who: "Ana", course: "1", completed_on: "2023-06-01" }
    ]
  };
  const { value, calls } = await runTemplateScript(pool, "training", "mark_renewed", { input: { changes: [{ action: "update", record: { id: "2" } }] }, records });
  assert.deepEqual(value, { marked: 2 });
  assert.deepEqual(calls.filter((call) => call.operation === "updateMany").map((call) => call.args[1]), [[{ id: "1", values: { renewed: false } }, { id: "2", values: { renewed: true } }]]);
});
