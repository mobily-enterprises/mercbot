import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { field } from "../support/appFields.mjs";

// A table column's chip takes a tone, as the chip part and a list row's chip do: one of the chip's tones, or a formula of
// the row giving one. A wrong tone, and a tone on a column that isn't a chip, are refused in the Builder's words.
const tables = [{ id: "t_todos", key: "todos", label: "To-dos", obsolete: false, fields: [field("f_name", "name", "text"), field("f_state", "state", "choice", { choices: ["Late", "Done"] }), field("f_cost", "cost", "money")] }];
const problems = (column) => checkApp({
  home: "a",
  screens: { a: { data: { all: { from: "todos" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }, { label: "Cost", value: "=row.cost" }, { label: "State", value: "=row.state", ...column }], empty: "No to-dos." }] } }
}, tables).map((error) => [error.path, error.message]);
const at = "screens.a.content[0].columns[2].tone";

test("a chip column's tone formula of the row is accepted", () => {
  assert.deepEqual(problems({ display: "chip", tone: '=row.state == "Late" ? "danger" : "success"' }), []);
});

test("a chip column's tone word is accepted", () => {
  assert.deepEqual(problems({ display: "chip", tone: "warning" }), []);
});

test("a chip column's tone that is no tone is refused, listing the tones", () => {
  assert.deepEqual(problems({ display: "chip", tone: "scarlet" }), [[at, "is one of success, neutral, warning, danger, primary, red, orange, amber, yellow, green, teal, blue, indigo, purple, pink, brown, grey, gray, or a formula of the row giving one."]]);
});

test("a tone on a column that isn't a chip is refused", () => {
  assert.deepEqual(problems({ tone: "danger" }), [[at, 'colours a chip: give the column "display": "chip" too.']]);
});
