import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { losingTheRace, runTemplateScript } from "../support/templateScripts.mjs";

// The Habit tracker's tick and its undo, what they write (check_in and check_out), run as the template's own tests run
// them, each record call kept: a template's script tests compare only what a script returns.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

/** Walk, with ticks on `days`; each call's operation, table and first argument after it. */
async function run(script, days, today = "2026-06-17") {
  const records = { habits: [{ name: "Walk", active: true }], habit_checks: days.map((day) => ({ habit: "1", day })) };
  const { value, calls } = await runTemplateScript(pool, "habits", script, { today, input: { habit: "1" }, records });
  return { value, writes: calls.filter((call) => ["create", "update", "markObsolete"].includes(call.operation)).map(({ operation, args }) => [operation, ...args]) };
}

test("ticking a habit makes today's tick", async () => {
  assert.deepEqual(await run("check_in", ["2026-06-16"]), { value: { notify: "Walk: done today." }, writes: [["create", "habit_checks", { habit: "1", day: "2026-06-17" }]] });
});

test("ticking a habit already ticked today makes no second tick", async () => {
  assert.deepEqual(await run("check_in", ["2026-06-17"]), { value: { notify: "Walk: done today." }, writes: [] });
});

test("taking today's tick back puts away today's tick only", async () => {
  assert.deepEqual(await run("check_out", ["2026-06-16", "2026-06-17"]), { value: {}, writes: [["markObsolete", "habit_checks", "2"]] });
});

// A double tap (or two devices) at the same moment: both find no tick today, and the habit's one tick a day lets one in
// (Habit and day, unique), so the other finds that tick and says the same, never failing.
test("ticking a habit a second time at the same moment finds the first tap's tick and says it's done", async () => {
  const records = { habits: [{ name: "Walk", active: true }], habit_checks: [] };
  const { value, calls } = await runTemplateScript(pool, "habits", "check_in", { today: "2026-06-17", input: { habit: "1" }, records }, losingTheRace("habit_checks"));
  assert.deepEqual({ value, creates: calls.filter((call) => call.operation === "create").length }, { value: { notify: "Walk: done today." }, creates: 1 });
});

// Today's habits are every active one, past a page of them: a home with 101 gets 101 rows.
test("today's habits lists every active habit, past a page of 100", async () => {
  const habits = Array.from({ length: 101 }, (_, index) => ({ name: `Habit ${String(index + 1).padStart(3, "0")}`, per_week: 7, active: true }));
  const { value } = await runTemplateScript(pool, "habits", "today_habits", { today: "2026-06-17", input: null, records: { habits, habit_checks: [] } });
  assert.deepEqual([value.length, value[0].name, value[100].name], [101, "Habit 001", "Habit 101"]);
});

// A habit put away (its record, as a removal leaves it) takes no tick: records.get still returns a put-away record, so
// check_in reads it live, as Study's answer and finish read theirs.
test("ticking a habit that was put away says it's no longer there and makes no tick", async () => {
  const records = { habits: [{ name: "Walk", active: true, obsolete: true }], habit_checks: [] };
  const { value, calls } = await runTemplateScript(pool, "habits", "check_in", { today: "2026-06-17", input: { habit: "1" }, records });
  assert.deepEqual({ value, creates: calls.filter((call) => call.operation === "create").length }, { value: { notify: "That habit is no longer there." }, creates: 0 });
});
