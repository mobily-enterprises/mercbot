import assert from "node:assert/strict";
import test from "node:test";
import { csvCell, csvDollars } from "../../packages/account/src/server/reports.js";

// A spending report's CSV (reports.js): its amounts in dollars with every digit kept, and its cells safe to open in a
// spreadsheet. usage.integration.test.js streams whole reports through them.

test("an amount is written in dollars with every digit of its nanodollars kept, and no trailing zeros", () => {
  assert.deepEqual([csvDollars(1), csvDollars("123456789012"), csvDollars(-5e8), csvDollars(0)], ["0.000000001", "123.456789012", "-0.5", "0"]);
});

test("a cell a spreadsheet would read as a formula starts with a quote; a number, a comma and nothing are written as such", () => {
  assert.deepEqual([csvCell("+1"), csvCell("@a"), csvCell("-2"), csvCell(-2), csvCell("a,b"), csvCell(null)], ["'+1", "'@a", "'-2", "-2", "\"a,b\"", ""]);
});
