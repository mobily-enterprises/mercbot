import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, headingOrder, useDaySource, useTimeZoneSource } from "../../packages/apps/src/shared/formulas.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { groupRows } from "../../src/components/apps/appLists.js";
import { field } from "../support/appFields.mjs";

// A date in words and its band (dateWords, dateBand): how far it is from the home's today, which is fixed here at
// Sunday 1 March 2026, and a list grouped by a band, whose headings come in the bands' order.
useDaySource(() => "2026-03-01");
const run = (source, values = {}, variables = {}) => evaluateFormula(variables, source, values);
const words = (date) => run(`=dateWords("${date}")`);
const band = (date) => run(`=dateBand("${date}")`);

test("a date in words says Today, Tomorrow and Yesterday for the days around today", () => {
  assert.deepEqual(["2026-03-01", "2026-03-02", "2026-02-28"].map(words), ["Today", "Tomorrow", "Yesterday"]);
});

test("a date in words says how many days away it is, up to 14", () => {
  assert.deepEqual(["2026-03-06", "2026-03-07", "2026-03-08", "2026-03-15"].map(words), ["In 5 days", "In 6 days", "In 7 days", "In 14 days"]);
});

test("a date in words says how many days late a date before yesterday is", () => {
  assert.deepEqual(["2026-02-26", "2026-01-01"].map(words), ["3 days late", "59 days late"]);
});

test("a date in words beyond 14 days says the day, and its year when it isn't this one", () => {
  assert.deepEqual(["2026-03-16", "2027-01-04"].map(words), ["on 16 Mar", "on 4 Jan 2027"]);
});

test("a date in words is empty for no date", () => {
  assert.equal(run("=dateWords(row.due)", { row: { due: "" } }, { row: { due: "string" } }), "");
});

test("a moment in words is the day it falls on in the home's time zone", (context) => {
  context.after(() => useTimeZoneSource(() => "UTC"));
  useTimeZoneSource(() => "Australia/Perth");
  assert.equal(words("2026-03-01T20:00:00Z"), "Tomorrow", "8 pm UTC is 4 am the next day in Perth");
});

test("a date's band is Overdue before today, Today, This week for the next 6 days, then Later", () => {
  assert.deepEqual(
    ["2026-02-28", "2026-03-01", "2026-03-02", "2026-03-07", "2026-03-08", "2026-03-16"].map(band),
    ["Overdue", "Today", "This week", "This week", "Later", "Later"]
  );
});

test("a date's band is No date for no date", () => {
  assert.equal(run("=dateBand(row.due)", { row: { due: "" } }, { row: { due: "string" } }), "No date");
});

test("a list grouped by a date's band has its headings in the bands' order, not its rows' order", () => {
  const rows = ["", "2026-03-20", "2026-03-03", "2026-03-01", "2026-02-20", "2026-03-04"].map((due, id) => ({ id, due }));
  const groupBy = "=dateBand(row.due)";
  const grouped = groupRows(rows, (row) => run(groupBy, { row }, { row: { due: "string" } }), headingOrder(groupBy));
  assert.deepEqual(grouped.map((group) => [group.heading, group.rows.map((row) => row.id)]), [
    ["Overdue", [4]],
    ["Today", [3]],
    ["This week", [2, 5]],
    ["Later", [1]],
    ["No date", [0]]
  ]);
});

test("a list grouped by anything else keeps its headings in their first rows' order", () => {
  assert.equal(headingOrder("=row.aisle"), null);
  assert.equal(headingOrder(undefined), null);
  const rows = [{ aisle: "Dairy" }, { aisle: "Bakery" }];
  assert.deepEqual(groupRows(rows, (row) => row.aisle, headingOrder("=row.aisle")).map((group) => group.heading), ["Dairy", "Bakery"]);
});

test("a tryout lists a list grouped by a date's band in the bands' order, as the list draws it", async () => {
  const TASKS = { id: "t_tasks", key: "tasks", label: "Tasks", obsolete: false, fields: [field("f_title", "title", "text"), field("f_due", "due", "date")] };
  const records = [
    { id: "1", title: "Later one", due: "2026-03-20" },
    { id: "2", title: "Late one", due: "2026-02-20" },
    { id: "3", title: "Today's", due: "2026-03-01" }
  ];
  const runtime = { query: async () => ({ records: structuredClone(records), total: 3 }), action: async () => ({}) };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const definition = { data: { tasks: { from: "tasks" } }, content: [{ type: "list", rows: "=data.tasks", title: "=row.title", groupBy: "=dateBand(row.due)" }] };
  const prepared = { version: { draft: true }, definition: { home: "main", screens: { main: definition } }, tables: [TASKS], functions: undefined };
  const { shown } = await trial.tryScreen({ options: {} }, { slug: "jobs" }, { prepared });
  assert.deepEqual(shown.parts[0].items.map((item) => [item.group, item.title]), [["Overdue", "Late one"], ["Today", "Today's"], ["Later", "Later one"]]);
});

test("a heading of Done beside a date's bands comes after them all", () => {
  const rows = [{ id: 0, done: true, due: "2026-02-20" }, { id: 1, done: false, due: "" }, { id: 2, done: false, due: "2026-03-01" }];
  const groupBy = '=row.done ? "Done" : dateBand(row.due)';
  const grouped = groupRows(rows, (row) => run(groupBy, { row }, { row: { done: "bool", due: "string" } }), headingOrder(groupBy));
  assert.deepEqual(grouped.map((group) => group.heading), ["Today", "No date", "Done"]);
});
