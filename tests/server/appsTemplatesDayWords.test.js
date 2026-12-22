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
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content), ...(node.tabs || []).flatMap((tab) => partsIn(tab.content))]);
const said = (key, call, row) => evaluateFormula({ row: "map" }, `=${call}`, { row }, withNamedFormulas(templateOf(key).definition.formulas, null));

function onTheEighth(context) {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
}

// No date, a day late, a week late, today, tomorrow, in four days, the last day of the week ahead and the day after it.
const DUE = ["", "2026-06-07", "2026-06-01", "2026-06-08", "2026-06-09", "2026-06-12", "2026-06-15", "2026-06-16"];
const TONES = ["neutral", "danger", "danger", "warning", "warning", "primary", "primary", "neutral"];
const dueOf = (key, formula) => DUE.map((d) => said(key, `${formula}(row.d)`, { d }));

// Policies, Projects and School list their dates in the platform's dateWords and dateBand (D-334): "Yesterday" for a
// day late, a heading for today, and the week ahead is the next 6 days.
const BAND_WORDS = ["", "Yesterday", "7 days late", "Today", "Tomorrow", "In 4 days", "In 7 days", "In 8 days"];
const BAND_TONES = ["neutral", "danger", "danger", "warning", "neutral", "neutral", "neutral", "neutral"];
const BANDS = ["No date", "Overdue", "Overdue", "Today", "This week", "This week", "Later", "Later"];
/** The words, tone and heading of the list on `screen` grouped by a date band, for each due date, its date in `field`. */
function bandedList(key, screen, field) {
  const list = partsIn(templateOf(key).definition.screens[screen].content).find((part) => part.type === "records" && /dateBand/u.test(part.groupBy || ""));
  const each = (formula) => DUE.map((d) => evaluateFormula({ row: "map" }, formula, { row: { [field]: d } }, withNamedFormulas(templateOf(key).definition.formulas, null)));
  return [each(list.chip.value), each(list.chip.tone), each(list.groupBy)];
}

test("Policies says how far off each review is, in its words, tone and group", (context) => {
  onTheEighth(context);
  assert.deepEqual(bandedList("policies", "policies", "next_review"), [BAND_WORDS, BAND_TONES, BANDS]);
});

test("Projects says how far off each milestone is, in its words, tone and group", (context) => {
  onTheEighth(context);
  assert.deepEqual(bandedList("projects", "milestones", "due"), [BAND_WORDS, BAND_TONES, BANDS]);
});

test("School and activities says how far off each item is, in its words, tone and group", (context) => {
  onTheEighth(context);
  assert.deepEqual(bandedList("school", "todo", "due"), [BAND_WORDS, BAND_TONES, BANDS]);
});

// Arriving soon's chip says it in the platform's dateWords (D-334): "Yesterday" for a day late.
test("Suppliers and orders says how far off each delivery is, in its words and tone", (context) => {
  onTheEighth(context);
  const arriving = templateOf("supplier_orders").definition.screens.orders.content[1].content[0];
  const words = (expected) => evaluateFormula({ row: "map" }, arriving.chip.value, { row: { expected } }, withNamedFormulas(templateOf("supplier_orders").definition.formulas, null));
  assert.deepEqual(DUE.map(words), ["", "Yesterday", "7 days late", "Today", "Tomorrow", "In 4 days", "In 7 days", "In 8 days"]);
  assert.deepEqual(dueOf("supplier_orders", "due_tone"), TONES);
});

test("Room bookings heads each booking by Earlier, Today, Tomorrow or its day", (context) => {
  onTheEighth(context);
  const starts = ["2026-06-05T09:00:00.000Z", "2026-06-08T10:00:00.000Z", "2026-06-09T12:00:00.000Z", "2026-06-10T08:00:00.000Z", "2026-06-22T08:00:00.000Z"];
  const { groupBy } = templateOf("room_bookings").definition.screens.bookings.content.find((part) => part.type === "records");
  const heading = (starts) => evaluateFormula({ row: "map" }, groupBy, { row: { starts } }, withNamedFormulas(templateOf("room_bookings").definition.formulas, null));
  assert.deepEqual(starts.map(heading), ["Earlier", "Today", "Tomorrow", "10 Jun", "22 Jun"]);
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
