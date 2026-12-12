import assert from "node:assert/strict";
import test from "node:test";
import { celSchema, evaluateFormula, formulaRecord, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// What the ready-made apps say of a date, each formula worked out as it runs, on 2026-06-08: how far off a due date is,
// in its words, tone and group, the heading a booking sits under and when a plant needs water. Several apps keep their
// own copy of the due words, so each copy is checked on its own: a change to one never shows in another.
const { TEMPLATES } = __testables;
const templateOf = (key) => TEMPLATES.find((template) => template.key === key);
/** Template `key`'s formula `call` (by its named formulas) worked out for the row given. */
const said = (key, call, row) => evaluateFormula({ row: "map" }, `=${call}`, { row }, withNamedFormulas(templateOf(key).definition.formulas, null));

function onTheEighth(context) {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
}

// No date, a day late, a week late, today, tomorrow, in four days, the last day of the week ahead and the day after it.
const DUE = ["", "2026-06-07", "2026-06-01", "2026-06-08", "2026-06-09", "2026-06-12", "2026-06-15", "2026-06-16"];
const WORDS = ["No date", "1 day late", "7 days late", "Today", "Tomorrow", "In 4 days", "In 7 days", "In 8 days"];
const TONES = ["neutral", "danger", "danger", "warning", "warning", "primary", "primary", "neutral"];
const GROUPS = ["No date", "Overdue", "Overdue", "This week", "This week", "This week", "This week", "Later"];
const dueOf = (key, formula) => DUE.map((d) => said(key, `${formula}(row.d)`, { d }));

test("Policies says how far off each review is, in its words, tone and group", (context) => {
  onTheEighth(context);
  assert.deepEqual(dueOf("policies", "due_words"), WORDS);
  assert.deepEqual(dueOf("policies", "due_tone"), TONES);
  assert.deepEqual(dueOf("policies", "due_group"), GROUPS);
});

test("Projects says how far off each milestone is, in its words, tone and group", (context) => {
  onTheEighth(context);
  assert.deepEqual(dueOf("projects", "due_words"), WORDS);
  assert.deepEqual(dueOf("projects", "due_tone"), TONES);
  assert.deepEqual(dueOf("projects", "due_group"), GROUPS);
});

test("School and activities says how far off each item is, in its words, tone and group", (context) => {
  onTheEighth(context);
  assert.deepEqual(dueOf("school", "due_words"), WORDS);
  assert.deepEqual(dueOf("school", "due_tone"), TONES);
  assert.deepEqual(dueOf("school", "due_group"), GROUPS);
});

test("Suppliers and orders says how far off each delivery is, in its words and tone", (context) => {
  onTheEighth(context);
  assert.deepEqual(dueOf("supplier_orders", "due_words"), WORDS);
  assert.deepEqual(dueOf("supplier_orders", "due_tone"), TONES);
});

test("Room bookings heads each booking by Earlier, Today, Tomorrow or its day", (context) => {
  onTheEighth(context);
  const starts = ["2026-06-05T09:00:00.000Z", "2026-06-08T10:00:00.000Z", "2026-06-09T12:00:00.000Z", "2026-06-10T08:00:00.000Z", "2026-06-22T08:00:00.000Z"];
  assert.deepEqual(starts.map((d) => said("room_bookings", "day_group(row.d)", { d })), ["Earlier", "Today", "Tomorrow", "10 Jun", "22 Jun"]);
});

test("Plant care says when each plant needs water, a day overdue in the singular", (context) => {
  onTheEighth(context);
  const plants = templateOf("plants").tables.find((table) => table.key === "plants");
  const { formula } = plants.fields.find((field) => field.key === "water_words");
  const words = (next_water) => evaluateFormula(celSchema(plants), formula, formulaRecord(plants, { name: "Fern", water_every_days: 7, next_water }), null);
  assert.deepEqual(
    ["", "2026-06-08", "2026-06-07", "2026-06-06", "2026-06-09", "2026-06-13"].map(words),
    ["Water today", "Water today", "Overdue by 1 day", "Overdue by 2 days", "Water tomorrow", "Water in 5 days"]
  );
});
