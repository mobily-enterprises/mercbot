import assert from "node:assert/strict";
import test, { after } from "node:test";
import { evaluateFormula, useDaySource, useTimeZoneSource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// The quality pass (6 Dec, the person's standing rule): an all-day event is kept at midday UTC on its day, which is the
// next day east of UTC+12, and Agenda showed it "at 12:00" (or 01:00 the next day in Auckland), grouped by that moment.
// Events now say they're all day (the calendar layer writes `all_day`), and Agenda says so, on the event's own day and in
// its own day's group, in every time zone; a timed event keeps its time there.
const calendar = __testables.TEMPLATES.find((template) => template.key === "calendar");
const agenda = calendar.definition.screens.upcoming.content.find((node) => node.type === "records");
const functions = withNamedFormulas(calendar.definition.formulas);
const variables = { row: "map" };
after(() => {
  useTimeZoneSource(() => "UTC");
  useDaySource(() => null);
});

/** What Agenda shows of `row` in a home in `zone` on 4 March 2030: its line and its day's group. */
function shown(zone, row) {
  useTimeZoneSource(() => zone);
  useDaySource(() => "2030-03-04");
  const of = (formula) => evaluateFormula(variables, formula, { row }, functions);
  return [of(agenda.supporting), of(agenda.groupBy)];
}

const allDay = { title: "Sports day", starts: "2030-03-04T12:00:00.000Z", all_day: true };
const timed = { title: "Swim", starts: "2030-03-04T20:00:00.000Z", all_day: false };

test("Agenda shows an all-day event on its own day, all day, in Auckland, in Pago Pago and in UTC", () => {
  for (const zone of ["Pacific/Auckland", "Pacific/Pago_Pago", "UTC"]) {
    assert.deepEqual(shown(zone, allDay), ["4 Mar · All day", "Today"], zone);
  }
});

test("Agenda shows a timed event at its time in the home's time zone", () => {
  assert.deepEqual([shown("Pacific/Auckland", timed), shown("Pacific/Pago_Pago", timed)], [["5 Mar, 09:00", "Tomorrow"], ["4 Mar, 09:00", "Today"]]);
});
