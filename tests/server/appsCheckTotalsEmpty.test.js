import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { field } from "../support/appFields.mjs";

// Totals and charts take "empty", the words their empty state says, as a list does: plain words, never a formula, at
// most 120 characters; anything else is refused in the Builder's words.
const tables = [{ id: "t_sales", key: "sales", label: "Sales", obsolete: false, fields: [field("f_month", "month", "text"), field("f_amount", "amount", "money")] }];
const problems = (part) => checkApp({ home: "a", screens: { a: { data: { byMonth: { from: "sales", groupBy: "month", sum: "amount" } }, content: [{ rows: "=data.byMonth", label: "By month", ...part }] } } }, tables)
  .map((error) => [error.path, error.message]);
const REFUSAL = 'is what it says when it has nothing to show, in plain words (at most 120 characters), such as "No sales yet."';

test("a totals part's empty words are accepted", () => {
  assert.deepEqual(problems({ type: "totals", empty: "No sales yet." }), []);
});

test("a chart's empty words are accepted", () => {
  assert.deepEqual(problems({ type: "chart", empty: "No sales to chart yet." }), []);
});

test("a totals part's empty that is a formula is refused", () => {
  assert.deepEqual(problems({ type: "totals", empty: "=data.byMonth" }), [["screens.a.content[0].empty", REFUSAL]]);
});

test("a chart's empty longer than 120 characters is refused", () => {
  assert.deepEqual(problems({ type: "chart", empty: "x".repeat(121) }), [["screens.a.content[0].empty", REFUSAL]]);
});
