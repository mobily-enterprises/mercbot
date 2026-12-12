import assert from "node:assert/strict";
import test from "node:test";
import { removeFieldFromApp } from "../../packages/apps/src/shared/removal.js";

// Removing a field from an app (D-35, D-165): a quick-add box whose Enter only used the field would add nothing. One
// bound to a screen value stays a plain box, without its Enter and its suggestions; any other goes. A box whose Enter
// adds without the field stays as it was.
const F = "f_aisle0000000000";
const box = (extra) => ({ type: "input", onEnter: [{ create: { table: "t_items", values: { [F]: "=input.value" } } }], ...extra });
const keep = { type: "input", label: "Keep", onEnter: [{ create: { table: "t_items", values: { f_name: "=input.value" } } }] };
const app = (content) => ({ home: "list", screens: { list: { state: { q: { type: "string" } }, content } } });

test("a bound quick-add box whose Enter used only the removed field stays, without its Enter and suggestions", () => {
  const { definition, changes } = removeFieldFromApp(app([box({ bind: "state.q", label: "Find", suggest: "=data.known" }), keep]), F);
  assert.deepEqual(definition.screens.list.content, [{ type: "input", bind: "state.q", label: "Find" }, keep]);
  assert.deepEqual(changes, [{ screen: "list", kind: "quick add", label: "input at content/0" }]);
});

test("an unbound quick-add box whose Enter used only the removed field goes", () => {
  const { definition, changes } = removeFieldFromApp(app([keep, box({ label: "Add" })]), F);
  assert.deepEqual(definition.screens.list.content, [keep]);
  assert.deepEqual(changes, [{ screen: "list", kind: "part", label: "input at content/1" }]);
});
