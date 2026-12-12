import assert from "node:assert/strict";
import test from "node:test";
import { celSchema, evaluateFormula, formulaRecord, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// What the ready-made apps work out from a record, each formula as it runs, on 2026-06-08: a bill's next due date after
// it's paid, how far through its days a plant is, and the name an item has on a calendar.
const { TEMPLATES } = __testables;
const templateOf = (key) => TEMPLATES.find((template) => template.key === key);
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content), ...(node.tabs || []).flatMap((tab) => partsIn(tab.content))]);
const partOf = (key, screen, found) => partsIn(templateOf(key).definition.screens[screen].content).find(found);
/** A part's formula worked out for a row of `table`, as a screen's list gives it (formulaRecord). */
const forRow = (key, table, formula, record) => {
  const shape = templateOf(key).tables.find((entry) => entry.key === table);
  return evaluateFormula({ row: celSchema(shape) }, formula, { row: formulaRecord(shape, record) }, withNamedFormulas(templateOf(key).definition.formulas, null));
};

function onTheEighth(context) {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
}

test("Bills and subscriptions moves a bill paid on 8 June on by a week, month, quarter or year", (context) => {
  onTheEighth(context);
  const next = (every) => forRow("subscriptions", "bills", "=next_after(row.next_due, row.every)", { name: "Rent", next_due: "2026-06-08", every });
  assert.deepEqual(["Week", "Month", "Quarter", "Year"].map(next), ["2026-06-15", "2026-07-08", "2026-09-08", "2027-06-08"]);
});

test("Bills and subscriptions leaves a one-off bill due today once paid early, and on its own day once paid late", (context) => {
  onTheEighth(context);
  const next = (next_due) => forRow("subscriptions", "bills", "=next_after(row.next_due, row.every)", { name: "Repair", next_due, every: "Once" });
  assert.deepEqual(["2026-06-20", "2026-06-01"].map(next), ["2026-06-08", "2026-06-01"]);
});

test("Plant care's Coming up bar fills by the pace a plant is watered at, else its days as set", (context) => {
  onTheEighth(context);
  const { life } = partOf("plants", "plants", (part) => part.life);
  const plant = { name: "Fern", water_every_days: 4, last_watered: "2026-06-05", next_water: "2026-06-11" };
  assert.deepEqual([forRow("plants", "plants", life.used, { ...plant, pace_days: 6 }), forRow("plants", "plants", life.days, { ...plant, pace_days: 6 })], [0.5, 3]);
  assert.deepEqual([forRow("plants", "plants", life.used, plant), forRow("plants", "plants", life.days, plant)], [0.25, 3]);
});

test("School and activities names each item on its calendar by the child it's for", () => {
  const { title } = partOf("school", "calendar", (part) => part.kind === "calendar");
  const name = (child) => forRow("school", "school_items", title, { title: "Science museum trip", child, due: "2026-06-12" });
  assert.deepEqual(["Maya", ""].map(name), ["Maya: Science museum trip", "Science museum trip"]);
});

// A screen's test presses a button whatever its showIf says, and "Start" is in the project's own fields' names
// ("starts"), so which projects are offered Start is checked here, by its showIf.
test("Projects offers Start to a project with no status or a planned one, and no other", () => {
  const { showIf } = partOf("projects", "project", (part) => part.type === "record").actions.find((action) => action.label === "Start");
  const offered = (status) => forRow("projects", "projects", showIf, { name: "Website", starts: "2026-06-01", ends: "2026-06-30", status });
  assert.deepEqual(["", "Planned", "Active", "On hold", "Done", "Cancelled"].map(offered), [true, true, false, false, false, false]);
});
