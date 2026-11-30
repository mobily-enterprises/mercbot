import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// A template's script that adds up a table's history adds it up in the store, never over one page of records (a list
// gives at most 100): Pocket money's balances, Budget's month and Habits' week stay right past a page.
const template = (key) => __testables.TEMPLATES.find((entry) => entry.key === key);
const tablesOf = (entry) => entry.tables.map(({ key, fields }) => ({
  id: `t_${key}`,
  key,
  label: key,
  obsolete: false,
  fields: fields.map(({ key: fieldKey, type, label, target, ...options }) => ({ id: `f_${key}_${fieldKey}`, key: fieldKey, label: label || fieldKey, type, options: { ...options, target: target && `t_${target}` }, obsolete: false }))
}));
const times = (count, make) => Array.from({ length: count }, (_value, index) => make(index));

async function run(context, templateKey, scriptKey, test) {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { runTests } = createScriptChecks({ pool, ready: null });
  const entry = template(templateKey);
  const script = entry.scripts.find((candidate) => candidate.key === scriptKey);
  const [result] = await runTests({ ...script, tests: [{ name: "past a page", ...test }] }, tablesOf(entry));
  return result;
}

test("Pocket money's balances add up every money move, past a page", async (context) => {
  const moves = [...times(120, () => ({ kid: "1", on: "2026-06-01", kind: "Allowance", amount: 100 })), ...times(30, () => ({ kid: "1", on: "2026-06-02", kind: "Spent", amount: 50 }))];
  const result = await run(context, "pocket_money", "kids_money", {
    input: null,
    records: { kids: [{ name: "Maya", goal: 20000 }], money_moves: moves },
    expect: [{ id: "1", name: "Maya", photo: null, saving_for: "", goal: 20000, balance: 10500, left: 9500 }]
  });
  assert.deepEqual([result.passed, result.error ?? null], [true, null], JSON.stringify(result));
});

test("Budget's month adds up every transaction out this month, past a page", async (context) => {
  const result = await run(context, "budget", "month_categories", {
    input: null,
    today: "2026-06-15",
    records: {
      budget_categories: [{ name: "Groceries", kind: "Needs", monthly_limit: 40000 }],
      transactions: [...times(130, () => ({ on: "2026-06-02", description: "Shop", category: "1", direction: "Out", amount: 100 })), { on: "2026-05-30", description: "Last month", category: "1", direction: "Out", amount: 999 }]
    },
    expect: [{ id: "1", name: "Groceries", kind: "Needs", limit: 40000, spent: 13000 }]
  });
  assert.deepEqual([result.passed, result.error ?? null], [true, null], JSON.stringify(result));
});

test("Habits' week counts every tick this week, past a page", async (context) => {
  const names = times(20, (index) => `Habit ${String(index + 10)}`);
  const days = ["2026-06-15", "2026-06-16", "2026-06-17", "2026-06-18", "2026-06-19", "2026-06-20"];
  const result = await run(context, "habits", "today_habits", {
    input: null,
    today: "2026-06-20",
    records: {
      habits: names.map((name) => ({ name, per_week: 7, active: true })),
      habit_checks: names.flatMap((_name, index) => days.map((day) => ({ habit: String(index + 1), day })))
    },
    expect: names.map((name, index) => ({ id: String(index + 1), name, why: "", per_week: 7, done_today: true, this_week: 6 }))
  });
  assert.deepEqual([result.passed, result.error ?? null], [true, null], JSON.stringify(result));
});
