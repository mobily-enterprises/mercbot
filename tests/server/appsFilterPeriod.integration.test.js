import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, holdRegistryClock } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asOwner } from "../support/templateTests.mjs";

// A records piece narrowed by a period of a date field (D-334): `period` names the field, and a choice above the records
// picks This week (Monday to Sunday), This month, Last month or Some days, from and to a day the person picks; the
// list query keeps the records whose date falls in it, in the database. Nothing picked shows every record. The test's
// clock is held on Wednesday 13 March 2030, noon UTC, the home's today.

const TODAY = Date.parse("2030-03-13T12:00:00.000Z");
const DUES = {
  "Last Sunday": "2030-03-10",
  Monday: "2030-03-11",
  Sunday: "2030-03-17",
  "Next Monday": "2030-03-18",
  "March 1": "2030-03-01",
  "March 31": "2030-03-31",
  "February 1": "2030-02-01",
  "February 28": "2030-02-28",
  "January 31": "2030-01-31",
  Undated: null
};

/** A home with a tasks table and an app whose screen `list` holds a list piece with `settings`; the save's errors. */
async function tasksApp(context, slug, settings, fields = []) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const ctx = await asOwner(home);
  const { registry, gate, apps, runtime } = home.apps;
  await registry.createTable(ctx.actor, {
    key: "tasks",
    fields: [{ key: "name", type: "text", required: true }, { key: "due", type: "date" }, { key: "visit", type: "datetime" }, { key: "notes", type: "text" }, ...fields]
  }, home.options);
  await apps.createApp(ctx.actor, { name: "Tasks" }, home.options);
  const piece = { type: "records", kind: "list", from: "tasks", name: "task", empty: "No tasks yet.", ...settings };
  const saved = await apps.saveDraft(ctx.actor, "tasks", { home: "list", screens: { list: { content: [piece] } } }, "v1", home.options);
  const errors = saved.errors.map((error) => `${error.path}: ${error.message}`);
  if (errors.length) return { errors };
  await apps.publish(ctx.actor, "tasks", {}, home.options);
  const appId = (await apps.find("tasks", home.options)).id;
  const ask = (state = {}) => runtime.query(ctx, { slug: appId, version: "live", screen: "list", query: "tasks_shown", state });
  /** The names of the tasks shown with the screen's state as `state` says, in name order. */
  const shown = async (state) => (await ask(state)).records.map((row) => row.name).sort();
  return { errors, home, ctx, gate, ask, shown };
}

test("a piece's period narrows its records to the days picked", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: TODAY });
  const { errors, ctx, gate, shown } = await tasksApp(context, "apps-period-narrows", { period: "due" });
  assert.deepEqual(errors, []);
  for (const [name, due] of Object.entries(DUES)) await gate.create(ctx, "tasks", { name, ...(due ? { due } : {}) });

  await context.test("nothing picked shows every record", async () => {
    assert.equal((await shown({})).length, 10);
  });
  await context.test("This week is Monday to Sunday of today's week", async () => {
    assert.deepEqual(await shown({ tasks_period: "week" }), ["Monday", "Sunday"]);
  });
  await context.test("This month is today's month, its first day to its last", async () => {
    assert.deepEqual(await shown({ tasks_period: "month" }), ["Last Sunday", "March 1", "March 31", "Monday", "Next Monday", "Sunday"]);
  });
  await context.test("Last month is the month before today's", async () => {
    assert.deepEqual(await shown({ tasks_period: "last_month" }), ["February 1", "February 28"]);
  });
  await context.test("Some days are from and to the days picked, both kept", async () => {
    assert.deepEqual(await shown({ tasks_period: "days", tasks_period_from: "2030-02-28", tasks_period_to: "2030-03-10" }), ["February 28", "Last Sunday", "March 1"]);
  });
  await context.test("Some days with only a first day are that day on", async () => {
    assert.deepEqual(await shown({ tasks_period: "days", tasks_period_from: "2030-03-17" }), ["March 31", "Next Monday", "Sunday"]);
  });
  await context.test("Some days with only a last day are up to that day", async () => {
    assert.deepEqual(await shown({ tasks_period: "days", tasks_period_to: "2030-02-01" }), ["February 1", "January 31"]);
  });
});

test("a period over a field that isn't a date is refused, naming the date fields", async (context) => {
  const words = "is the date field whose days its period choice narrows the records by (This week, This month, Last month, Some days): tasks has due.";
  assert.deepEqual((await tasksApp(context, "apps-period-text", { period: "notes" })).errors, [`screens.list.content[0].period: ${words}`]);
  assert.deepEqual((await tasksApp(context, "apps-period-moment", { period: "visit" })).errors, [`screens.list.content[0].period: ${words}`]);
});

test("a calendar's period is refused: it shows its own days", async (context) => {
  const { errors } = await tasksApp(context, "apps-period-calendar", { kind: "calendar", date: "due", period: "due" });
  assert.deepEqual(errors, ["screens.list.content[0].period: a calendar shows its own days: leave period out."]);
});

test("a piece saved without a period shows every record, as before", async (context) => {
  const { errors, ctx, gate, shown } = await tasksApp(context, "apps-period-older", {});
  assert.deepEqual(errors, []);
  await gate.create(ctx, "tasks", { name: "Old", due: "2001-01-01" });
  assert.deepEqual(await shown({ tasks_period: "week" }), ["Old"]);
});

test("a period's records cost the same statements at a few records as at hundreds", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: TODAY });
  holdRegistryClock(context);
  const { home, ctx, gate, ask } = await tasksApp(context, "apps-period-cost", { period: "due" });
  // A task a day from 1 January 2030 on.
  const task = (index) => ({ name: `Task ${String(index).padStart(3, "0")}`, due: new Date(Date.UTC(2030, 0, 1 + index)).toISOString().slice(0, 10) });
  const seed = async (from, count) => {
    for (let start = from; start < from + count; start += 100) {
      await gate.createMany(ctx, "tasks", Array.from({ length: Math.min(100, from + count - start) }, (_, offset) => task(start + offset)));
    }
  };
  const read = async () => {
    let answer = null;
    const queries = await queriesDuring(home.knex, async () => (answer = await ask({ tasks_period: "month" })));
    return { queries, total: answer.total };
  };
  await seed(0, 80);
  await ask({ tasks_period: "month" }); // the app and its tables, read once
  const few = await read();
  await seed(80, 320);
  const many = await read();
  assert.deepEqual([few.total, many.total], [21, 31], "March's tasks: up to the 21st, then every day of it");
  assert.equal(many.queries, few.queries);
});
