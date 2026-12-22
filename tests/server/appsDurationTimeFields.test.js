import assert from "node:assert/strict";
import test from "node:test";
import { celSchema, evaluateFormula, formulaRecord, formulaValue, showValue } from "../../packages/apps/src/shared/formulas.js";
import { durationMinutes, durationText, timeOfDay } from "../../packages/apps/src/shared/durations.js";
import { limitProblem } from "../../packages/apps/src/shared/fieldChecks.js";
import { rowsFromSheet, toCell } from "../../packages/apps/src/shared/sheetColumns.js";
import { FIGURE_TYPES } from "../../packages/apps/src/shared/screenShape.js";
import { fromSheet } from "../../packages/apps/src/server/sheetInput.js";
import { cleanRecord } from "../../packages/apps/src/server/validate.js";
import { FIELD_TYPES, fieldChecks } from "../../packages/apps/src/server/registry.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { field } from "../support/appFields.mjs";

// A duration field (D-334) is a length of time stored in whole minutes, typed as people say it ("1h30", "90", "1:30",
// "1 h 30 m") and shown as "1 h 30 m"; a time field is a time of day stored as "HH:MM" ("9:05" is "09:05", "2:30 pm"
// is "14:30") and shown so. Each keeps its own min and max, in its own values, and records from before a table had
// them read them as not set.
const LENGTH = { ...field("f_length", "length", "duration"), label: "Length" };
const STARTS = { ...field("f_starts", "starts", "time"), label: "Starts" };
const SESSIONS = { id: "t_sessions", key: "sessions", label: "Sessions", obsolete: false, fields: [field("f_name", "name", "text"), LENGTH, STARTS] };
const refused = (input, code) => assert.throws(() => cleanRecord(SESSIONS, input), (error) => error.code === code, JSON.stringify(input));

test("durations and times are field types a table can have", () => {
  assert.deepEqual(["duration", "time"].filter((type) => FIELD_TYPES.includes(type)), ["duration", "time"]);
});

test("a duration is read from the ways people type one, as minutes", () => {
  const typed = ["90", "1h30", "1h 30m", "1 h 30 m", "1:30", "1 hour 30 minutes", "2h", "45m", "45 min", " 0 "];
  assert.deepEqual(typed.map(durationMinutes), [90, 90, 90, 90, 90, 90, 120, 45, 45, 0]);
});

test("a duration isn't read from words that aren't one", () => {
  assert.deepEqual(["", "soon", "1:75", "-5", "1.5", "h", "1h30x"].map(durationMinutes), [null, null, null, null, null, null, null]);
});

test("a duration shows its hours and minutes", () => {
  assert.deepEqual([0, 45, 60, 90, 1500].map(durationText), ["0 m", "45 m", "1 h", "1 h 30 m", "25 h"]);
});

test("a time of day is read as HH:MM from the ways people type one", () => {
  const typed = ["14:30", "9:05", "09:05", "9.05", "14:30:00", "9", "2:30 pm", "12 am", "12:15 PM", "7am"];
  assert.deepEqual(typed.map(timeOfDay), ["14:30", "09:05", "09:05", "09:05", "14:30", "09:00", "14:30", "00:00", "12:15", "07:00"]);
});

test("a time of day isn't read from words that aren't one", () => {
  assert.deepEqual(["24:00", "12:60", "13 pm", "noon", "", "1430"].map(timeOfDay), [null, null, null, null, null, null]);
});

test("a record keeps a duration as minutes and a time as HH:MM", () => {
  assert.deepEqual(cleanRecord(SESSIONS, { length: "1h30", starts: "2:30 pm" }), { f_length: 90, f_starts: "14:30" });
  assert.deepEqual(cleanRecord(SESSIONS, { length: 45 }), { f_length: 45 });
});

test("a record refuses a duration that isn't one, by its own code", () => {
  for (const length of ["soon", 1.5, -10]) refused({ length }, "apps_value_duration_invalid");
});

test("a record refuses a time that isn't one, by its own code", () => {
  refused({ starts: "25:00" }, "apps_value_time_invalid");
});

test("a duration's and a time's refusals say what they take", () => {
  assert.throws(() => cleanRecord(SESSIONS, { length: "soon" }), { message: "Length: must be a duration like 1h30, 90 or 1:30." });
  assert.throws(() => cleanRecord(SESSIONS, { starts: "noon" }), { message: "Starts: must be a time of day like 14:30." });
});

test("a duration's and a time's min and max are in their own values", () => {
  assert.deepEqual(fieldChecks("duration", { min: "15m", max: "2h" }), { min: 15, max: 120 });
  assert.deepEqual(fieldChecks("time", { min: "9:00", max: "5 pm" }), { min: "09:00", max: "17:00" });
});

test("a duration or a time outside its min and max says so in its own words", () => {
  assert.equal(limitProblem({ type: "duration", options: { max: 120 } }, 150), "must be at most 2 h.");
  assert.equal(limitProblem({ type: "time", options: { min: "09:00" } }, "08:30"), "must be at least 09:00.");
});

test("a duration's and a time's default is one of their own values", () => {
  assert.deepEqual(fieldChecks("duration", { default: "1:00" }), { default: 60 });
  assert.deepEqual(fieldChecks("time", { default: "9am" }), { default: "09:00" });
});

test("a field stored without a min, max or default takes any duration or time", () => {
  assert.deepEqual(fieldChecks("duration", {}), {});
  assert.equal(limitProblem(LENGTH, 100000), "");
});

test("a duration and a time show as people say them", () => {
  assert.equal(showValue(LENGTH, 90), "1 h 30 m");
  assert.equal(showValue(STARTS, "14:30"), "14:30");
});

test("a record from before its table had them shows them as not set", () => {
  assert.deepEqual([showValue(LENGTH, undefined), showValue(STARTS, null)], ["—", "—"]);
});

test("formulas read a duration as its minutes and a time as its HH:MM", () => {
  assert.deepEqual([celSchema(SESSIONS).length, celSchema(SESSIONS).starts], ["double", "string"]);
  assert.equal(Object.is(formulaValue(LENGTH, null), -0), true);
  const record = formulaRecord(SESSIONS, { id: "1", length: 90, starts: "14:30" });
  assert.equal(evaluateFormula({ row: celSchema(SESSIONS) }, "=row.length > 60.0 && row.starts < \"15:00\"", { row: record }), true);
});

test("a table shows a duration's and a time's column as a figure", () => {
  assert.deepEqual([FIGURE_TYPES.has("duration"), FIGURE_TYPES.has("time")], [true, true]);
});

test("a sheet's duration and time are written as shown and read back", () => {
  assert.deepEqual([toCell(LENGTH, 90, false), toCell(STARTS, "14:30", true)], ["1 h 30 m", "14:30"]);
  assert.deepEqual(cleanRecord(SESSIONS, fromSheet(SESSIONS, { f_length: "1 h 30 m", f_starts: "9:15" }, new Map())), { f_length: 90, f_starts: "09:15" });
});

test("an Excel time cell is read as its time of day", () => {
  const rows = rowsFromSheet([[new Date("1899-12-31T14:30:00Z")]], [STARTS]);
  assert.deepEqual(cleanRecord(SESSIONS, fromSheet(SESSIONS, rows[0], new Map())), { f_starts: "14:30" });
});

/** A tryout of a screen with a form for a new session, its fields `fields`. */
async function triedForm(fields) {
  const runtime = { query: async () => ({ records: [], total: 0 }), action: async () => ({ effects: [], practice: { changes: [] } }) };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const screen = { content: [{ type: "form", table: "sessions", fields, buttons: [] }] };
  const prepared = { version: { draft: true }, definition: { home: "main", screens: { main: screen } }, tables: [SESSIONS], functions: undefined };
  return trial.tryScreen({ options: {} }, { slug: "sessions" }, { prepared, phone: true });
}

test("a tryout says how a form's duration and time are typed", async () => {
  const { shown, phone } = await triedForm(["name", "length", "starts"]);
  assert.deepEqual(shown.parts[0].drawn, ["length typed as a duration like 1h30, shown 1 h 30 m", "starts with a time picker, as 14:30"]);
  assert.deepEqual(phone.parts, ['form "new sessions", length typed as a duration like 1h30, shown 1 h 30 m, starts with a time picker, as 14:30']);
});
