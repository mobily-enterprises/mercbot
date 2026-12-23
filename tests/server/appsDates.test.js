import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, isTimeZone, periodLabel, useTimeZoneSource } from "../../packages/apps/src/shared/formulas.js";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { field } from "../support/appFields.mjs";

// Dates in formulas (D-140): days and months added, days between, a week's Monday and a month's first, all on plain
// YYYY-MM-DD dates; "today" in the home's time zone; a totals group's period as people read it.
const run = (source, values = {}, variables = {}) => evaluateFormula(variables, source, values);
const plain = (value) => (typeof value === "bigint" ? Number(value) : value);

test("adding days and months, and the days between two dates", () => {
  assert.equal(run('=addDays("2026-11-27", 7)'), "2026-12-04");
  assert.equal(run('=addDays("2026-03-01", -1)'), "2026-02-28");
  assert.equal(run('=addDays("2028-02-28", 1)'), "2028-02-29", "a leap year");
  assert.equal(run('=addDays("2026-11-27", 2.0)'), "2026-11-29", "a number field's value");
  assert.equal(run('=addMonths("2026-01-31", 1)'), "2026-02-28", "kept within the month");
  assert.equal(run('=addMonths("2028-01-31", 1)'), "2028-02-29");
  assert.equal(run('=addMonths("2026-11-15", -12)'), "2025-11-15");
  assert.equal(run('=addDays("", 3)'), "", "no date, no date");
  assert.equal(plain(run('=daysBetween("2026-11-27", "2026-12-25")')), 28);
  assert.equal(plain(run('=daysBetween("2026-12-25", "2026-11-27")')), -28);
  assert.equal(plain(run('=daysBetween("2026-03-28", "2026-03-30")')), 2, "across a clock change it's still days");
  assert.equal(run('=startOfWeek("2026-11-29")'), "2026-11-23", "a Sunday's week began on Monday");
  assert.equal(run('=startOfWeek("2026-11-23")'), "2026-11-23");
  assert.equal(run('=startOfMonth("2026-11-27")'), "2026-11-01");
});

test("today is in the home's time zone, and in UTC when the home's zone doesn't exist", (context) => {
  context.after(() => useTimeZoneSource(() => "UTC"));
  // Noon in UTC: already the next day in Kiribati, still the same day in American Samoa.
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-27T12:00:00Z") });
  const todayIn = (zone) => {
    useTimeZoneSource(() => zone);
    return run("=today()");
  };
  assert.deepEqual(["Pacific/Kiritimati", "Pacific/Pago_Pago", "Not/AZone"].map(todayIn), ["2026-11-28", "2026-11-27", "2026-11-27"]);
  useTimeZoneSource(() => "Pacific/Kiritimati");
  assert.equal(plain(run('=daysSince("2026-11-20")')), 8, "daysSince counts from the home's today");
  assert.equal(isTimeZone("Europe/Rome"), true);
  assert.equal(isTimeZone("Mars/Base"), false);
});

// A moment (a date and time field) falls on a day in the home's time zone, which is the day every date function uses: 5pm
// in UTC on 1 December is already the 2nd in Sydney, so it's tomorrow there, and it shows as 2 Dec.
test("a moment is the day it falls on in the home's time zone, in every date function", (context) => {
  context.after(() => useTimeZoneSource(() => "UTC"));
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-30T21:00:00Z") });
  useTimeZoneSource(() => "Australia/Sydney");
  const swimming = "2026-12-01T17:00:00.000Z";
  assert.equal(run("=today()"), "2026-12-01");
  assert.equal(plain(run(`=daysBetween(today(), "${swimming}")`)), 1, "tomorrow in Sydney");
  assert.equal(run(`=formatDate("${swimming}", "d MMM")`), "2 Dec");
  assert.equal(run(`=addDays("${swimming}", 1)`), "2026-12-03");
  assert.equal(run(`=startOfMonth("${swimming}")`), "2026-12-01");
  useTimeZoneSource(() => "UTC");
  assert.equal(plain(run(`=daysBetween("2026-11-30", "${swimming}")`)), 1, "in UTC, the 1st");
  assert.equal(run('=formatDate("not a date", "d MMM")'), "", "nothing that isn't a date");
  // A moment's time of day, in the home's time zone (5pm UTC is 4am the next day in Sydney); a date has none.
  useTimeZoneSource(() => "Australia/Sydney");
  assert.equal(run(`=formatDate("${swimming}", "d MMM, HH:mm")`), "2 Dec, 04:00");
  useTimeZoneSource(() => "UTC");
  assert.equal(run(`=formatDate("${swimming}", "HH:mm")`), "17:00");
  assert.equal(run('=formatDate("2026-12-01", "d MMM HH:mm")'), "1 Dec", "a date has no time of day");
});

// A Builder writes the month and the weekday in full as often as short ("d MMMM yyyy" drew "22 DecM 2026"), so each
// pattern letter is read whole, and a month's or weekday's name put in is never read as a pattern again.
test("formatDate writes a month and a weekday in full or short, a day with two digits, and a name put in stays as it is", () => {
  assert.equal(run('=formatDate("2026-12-22", "d MMMM yyyy")'), "22 December 2026");
  assert.equal(run('=formatDate("2026-12-22", "EEEE d MMM")'), "Tuesday 22 Dec");
  assert.equal(run('=formatDate("2026-12-22", "EEE, dd/MM/yyyy")'), "Tue, 22/12/2026");
  assert.equal(run('=formatDate("2026-03-05", "dd MMMM")'), "05 March", "March and May keep their M");
  assert.equal(run('=formatDate("2026-05-04", "EEEE d MMMM")'), "Monday 4 May");
  assert.equal(run('=formatDate("2026-05-04", "Added d MMM")'), "Added 4 May", "a word with a d in it stays a word");
});

test("a period's group as people read it, and the check of a grouping by period", () => {
  assert.equal(periodLabel("month", "2026-11-01"), "Nov 2026");
  assert.equal(periodLabel("week", "2026-11-23"), "Week of 23 Nov 2026");
  assert.equal(periodLabel("year", "2026-01-01"), "2026");
  assert.equal(periodLabel("day", "2026-11-27"), "27 Nov 2026");
  assert.equal(periodLabel("month", null), "(none)");
  const tables = [{ id: "t1", key: "orders", label: "Orders", titleFieldId: "f1", fields: [field("f1", "name", "text"), field("f2", "ordered_on", "date"), field("f3", "amount", "money")] }];
  const app = (query) => ({ home: "s", screens: { s: { data: { q: query }, content: [{ type: "totals", label: "By month", rows: "=data.q" }] } } });
  assert.deepEqual(checkApp(app({ from: "orders", groupBy: "ordered_on", by: "month", sum: "amount" }), tables), []);
  assert.deepEqual(checkApp(app({ from: "orders", groupBy: "name", by: "month" }), tables), [{ path: "screens.s.data.q.by", message: "needs groupBy to be a date field." }]);
  assert.deepEqual(checkApp(app({ from: "orders", groupBy: "ordered_on", by: "fortnight" }), tables), [{ path: "screens.s.data.q.by", message: "groups a date by day, week, month, year." }]);
});
