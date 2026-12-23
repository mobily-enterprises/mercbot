import assert from "node:assert/strict";
import test from "node:test";
import { cadenceOf, unitOf } from "../../packages/apps/src/shared/repeats.js";

// Repeating records (D-334, packages/apps/src/shared/repeats.js): the unit a choice's words say, and how often a record
// repeats by its own fields, none when they say no number or unit, so no next record is made.

test("a choice's words name the unit they say, in any case and form", () => {
  const units = ["Daily", "every 2 days", "Weekly", "Weeks", "monthly", "every month", "Yearly", "Annually", "annual", "Years"].map(unitOf);
  assert.deepEqual(units, ["day", "day", "week", "week", "month", "month", "year", "year", "year", "year"]);
});

test("words that name no unit, or none, give no unit", () => {
  assert.deepEqual(["Sometimes", "Fortnightly", "weekday", "", null, undefined].map(unitOf), [null, null, null, null, null, null]);
});

const repeat = { date: "f1", every: "f2", unit: "f3", done: { field: "f4", value: true } };

test("a record's number and choice fields give how often it repeats", () => {
  assert.deepEqual(cadenceOf(repeat, { f2: 3, f3: "Weekly" }), { every: 3, unit: "week" });
  assert.deepEqual(cadenceOf(repeat, { f2: 1000, f3: "Monthly" }), { every: 1000, unit: "month" });
});

test("a record whose number is 0, past 1000, not whole or empty repeats no more", () => {
  for (const every of [0, 1001, 1.5, null, ""]) assert.equal(cadenceOf(repeat, { f2: every, f3: "Weekly" }), null, String(every));
});

test("a record whose choice names no unit repeats no more", () => {
  assert.equal(cadenceOf(repeat, { f2: 2, f3: "Sometimes" }), null);
  assert.equal(cadenceOf(repeat, { f2: 2 }), null);
});
