import assert from "node:assert/strict";
import test from "node:test";
import { celSchema, evaluateFormula, formulaRecord, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { moveButtons } from "../../packages/apps/src/shared/pieceMoves.js";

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

// A screen's test presses a button whatever its showIf says, so which projects are offered which move of their status
// (D-334, the record page's "Move to …") is checked here, each move's showIf worked out as the page does.
test("Projects offers each project the moves of its status, cancelling one too, and a project saved with none is planned", () => {
  const record = partOf("projects", "project", (part) => part.type === "record");
  assert.equal(record.moves, "status");
  const field = templateTables(templateOf("projects")).find((table) => table.key === "projects").fields.find((entry) => entry.key === "status");
  const offered = (status) => moveButtons(field)
    .filter((button) => forRow("projects", "projects", button.showIf, { name: "Website", starts: "2026-06-01", ends: "2026-06-30", status }))
    .map((button) => button.label);
  assert.deepEqual(Object.fromEntries(["", "Planned", "Active", "On hold", "Done", "Cancelled"].map((status) => [status, offered(status)])), {
    // One with none reads as Planned, so it's offered Planned and Planned's moves.
    "": ["Move to Planned", "Move to Active", "Move to Cancelled"],
    Planned: ["Move to Active", "Move to Cancelled"],
    Active: ["Move to On hold", "Move to Done", "Move to Cancelled"],
    "On hold": ["Move to Active", "Move to Done", "Move to Cancelled"],
    Done: ["Move to Active"],
    Cancelled: ["Move to Active"]
  });
  // A project starts Planned, and one saved before without a status is filled with it by the app's upgrade.
  assert.equal(templateOf("projects").tables.find((table) => table.key === "projects").fields.find((entry) => entry.key === "status").default, "Planned");
  assert.deepEqual(templateOf("projects").upgrades.flatMap((upgrade) => upgrade.steps), [{ fill: { table: "projects", field: "status", value: "Planned" } }]);
});

// A chart by week over a window counted back from today opens part way through a week on any day but Monday, so its
// oldest point is a partial week read as a slump: each window counted back opens on a Monday (startOfWeek(today())).
test("every ready-made chart by week opens its window on a Monday, so its oldest week is whole", () => {
  const queries = (key, screens) => Object.entries(screens || {}).flatMap(([screen, { data = {} }]) => Object.entries(data).map(([name, query]) => [`${key}.${screen}.${name}`, query]));
  const partial = TEMPLATES.flatMap((template) => queries(template.key, template.definition.screens))
    .filter(([, query]) => query && query.by === "week" && /addDays\(today\(\)/u.test(String(query.where || "")))
    .map(([where]) => where);
  assert.deepEqual(partial, []);
});
