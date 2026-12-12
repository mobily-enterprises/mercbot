import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { sameValue } from "../../packages/apps/src/shared/appTests.js";
import { buttonsOf } from "../../packages/apps/src/shared/presses.js";
import { field } from "../support/appFields.mjs";

// An app's own tests (D-175): the save check's refusals of a test's day, its expected saves and the row a step presses
// on; how a test compares what it got with what it says (sameValue, behind every saved test's check); and the labels a
// step presses a quick-add box and a table's row click by.
const tables = [{ id: "t_items", key: "items", label: "Items", obsolete: false, fields: [field("f_name", "name", "text", { required: true }), field("f_aisle", "aisle", "text")] }];
const app = (tests) => ({
  home: "list",
  screens: {
    list: {
      data: { all: { from: "items" } },
      content: [
        { type: "input", label: "Add", icon: "add", onEnter: [{ create: { table: "items", values: { name: "=input.value" } } }] },
        { type: "list", rows: "=data.all", title: "=row.name", empty: "Nothing yet.", onOpen: [{ notify: "Open" }] }
      ]
    }
  },
  tests
});
/** One test typing into Add, with `extra` on the test and `step` on its one step. */
const typing = (extra = {}, step = {}) => [{ name: "Adding", steps: [{ press: "Add (Enter)", typed: "milk", expect: { notify: "Added" }, ...step }], ...extra }];
/** One test opening an item named by `row`. */
const opening = (row) => typing({}, { press: "(open an item)", typed: undefined, row });
const problems = (tests) => checkApp(app(tests), tables).map((error) => [error.path, error.message]);
const saves = (count) => Array.from({ length: count }, () => ({ table: "items", action: "create" }));
const TODAY = 'is the day the test runs on, "YYYY-MM-DD", such as "2026-06-01": give it to a test about dates, so it passes on any day it\'s run.';
const SAVED = 'is a list of at most 10 saves: [{ "table": "wants", "action": "create", "values": { "name": "Milk" } }]; an empty list says nothing was saved.';
const ROW_VALUES = 'names a row by up to 5 of its values, such as { "name": "Milk" }.';
const ROW_FIXED = 'names the row the press is on by its values, such as { "name": "Milk" }; never by a fixed id.';

test("the cases' tests are sound without their one mistake", () => {
  assert.deepEqual(problems(typing({ today: "2026-06-01" })), []);
  assert.deepEqual(problems(typing({ today: "2028-02-29" })), []);
  assert.deepEqual(problems(typing({}, { expect: { saved: saves(10) } })), []);
  assert.deepEqual(problems(opening({ a: 1, b: 2, c: 3, d: 4, e: 5 })), []);
});

test("a test's day that isn't written YYYY-MM-DD is refused", () => {
  assert.deepEqual(problems(typing({ today: "1 June 2026" })), [["tests[0].today", TODAY]]);
});

test("a test's day in a month that doesn't exist is refused", () => {
  assert.deepEqual(problems(typing({ today: "2026-13-01" })), [["tests[0].today", TODAY]]);
});

test("a test's day past its month's last day is refused", () => {
  for (const today of ["2026-02-30", "2026-02-29", "2026-04-31"]) assert.deepEqual(problems(typing({ today })), [["tests[0].today", TODAY]], today);
});

test("more than 10 expected saves are refused", () => {
  assert.deepEqual(problems(typing({}, { expect: { saved: saves(11) } })), [["tests[0].steps[0].expect.saved", SAVED]]);
});

test("expected saves that aren't a list are refused", () => {
  assert.deepEqual(problems(typing({}, { expect: { saved: { table: "items", action: "create" } } })), [["tests[0].steps[0].expect.saved", SAVED]]);
});

test("a row named by none of its values is refused", () => {
  assert.deepEqual(problems(opening({})), [["tests[0].steps[0].row", ROW_VALUES]]);
});

test("a row named by more than 5 of its values is refused", () => {
  assert.deepEqual(problems(opening({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 })), [["tests[0].steps[0].row", ROW_VALUES]]);
});

test("a row named by empty words is refused", () => {
  assert.deepEqual(problems(opening("")), [["tests[0].steps[0].row", ROW_FIXED]]);
});

test("a row named by a number is refused", () => {
  assert.deepEqual(problems(opening(5)), [["tests[0].steps[0].row", ROW_FIXED]]);
});

// sameValue: what a screen or a save has, against what a test says.
test("text matches whatever its case and the spaces round it", () => {
  assert.equal(sameValue("  Milk ", "MILK"), true);
  assert.equal(sameValue("Milk", "Milks"), false);
});

test("a link matches by the title it shows", () => {
  assert.equal(sameValue({ id: "3", label: "Milk" }, "milk "), true);
  assert.equal(sameValue({ id: "3", label: "Milk" }, "3"), false);
});

test("a number matches as a number, never an empty value as nought", () => {
  assert.equal(sameValue("1.50", 1.5), true);
  assert.equal(sameValue(2, 2), true);
  assert.equal(sameValue("2", 3), false);
  assert.equal(sameValue("", 0), false);
  assert.equal(sameValue(null, 0), false);
});

test("null matches an empty value, and nothing else", () => {
  assert.equal(sameValue("", null), true);
  assert.equal(sameValue(undefined, null), true);
  assert.equal(sameValue(null, null), true);
  assert.equal(sameValue({ id: "3", label: "" }, null), true);
  assert.equal(sameValue("x", null), false);
  assert.equal(sameValue(0, null), false);
  assert.equal(sameValue(false, null), false);
});

test("yes or no matches exactly", () => {
  assert.equal(sameValue(true, true), true);
  assert.equal(sameValue(false, false), true);
  assert.equal(sameValue("true", true), false);
  assert.equal(sameValue(1, true), false);
  assert.equal(sameValue(false, true), false);
});

// The labels a test's step presses by (presses.js): app_try and the save check find buttons by them.
test("an unlabelled quick-add box is pressed as (quick add) (Enter), with what's typed", () => {
  assert.deepEqual(buttonsOf({ content: [{ type: "input", bind: "state.q", onEnter: [{ notify: "Added" }] }] }), [{ label: "(quick add) (Enter)", press: "content/0/onEnter", typed: true }]);
});

test("a table's row click is pressed as (row click), on a row", () => {
  assert.deepEqual(buttonsOf({ content: [{ type: "table", rows: "=data.all", columns: [], onRowClick: [{ notify: "Open" }] }] }), [{ label: "(row click)", press: "content/0/onRowClick", row: true }]);
});

test("a list row's trailing button and its Undo are pressed by the button's label, the Undo as <label> (Undo)", () => {
  const list = { type: "list", rows: "=data.low", title: "=row.item", trailing: { button: { label: "Add", do: [{ notify: "Added" }], undo: [{ notify: "Taken back" }] } } };
  assert.deepEqual(buttonsOf({ content: [list] }), [
    { label: "Add", press: "content/0/trailing/button/do", row: true },
    { label: "Add (Undo)", press: "content/0/trailing/button/undo", row: true }
  ]);
});
