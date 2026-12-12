import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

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
