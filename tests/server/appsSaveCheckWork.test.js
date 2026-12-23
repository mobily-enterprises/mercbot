import assert from "node:assert/strict";
import test from "node:test";
import { checkAppTests } from "../../packages/apps/src/shared/appTests.js";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { scriptWrites } from "../../packages/apps/src/shared/listParts.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { withCopies } from "../../packages/apps/src/shared/viewCopies.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// What a save's check works out once (the speed pass): an app's tests look for each screen's line items and buttons once,
// however many steps press on it; an app without a view's copy is checked as it is, never copied first; the names a
// formula may use (its variables) are written out as its environment's key once for each set of them, not once a
// formula, in a check and in a formula worked out on a screen.

const calendar = __testables.TEMPLATES.find((template) => template.key === "content_calendar");

test("an app's tests look at each screen's line items once, however many steps press on it", (context) => {
  // Three screens of one button each, and ten tests pressing all three: after the first step on the home screen, a step
  // names no screen, so every screen is looked through for its button.
  const screen = (label) => ({ content: [{ type: "button", label, do: [{ notify: label }] }] });
  const definition = {
    home: "a",
    screens: { a: screen("Go A"), b: screen("Go B"), c: screen("Go C") },
    tests: Array.from({ length: 10 }, (_, index) => ({ name: `round ${index + 1}`, steps: [{ press: "Go A" }, { press: "Go B" }, { press: "Go C", expect: { shows: ["Go C"] } }] }))
  };
  const stringify = context.mock.method(JSON, "stringify");
  const reported = [];
  checkAppTests(definition, { report: (path, message) => reported.push({ path, message }) });
  assert.deepEqual(reported, []);
  // A screen's line items are looked for in its content, written out once to find any (lines.js expandLines).
  const contents = Object.values(definition.screens).map((screen) => screen.content);
  const lookedAt = stringify.mock.calls.filter((call) => contents.includes(call.arguments[0])).length;
  assert.equal(lookedAt, 3, "each screen's line items looked for once");
});

test("an app without a view's copy is checked as it is, never copied first", () => {
  const definition = calendar.definition;
  assert.equal(withCopies(definition, []), definition);
  const copying = { screens: { main: { content: [{ type: "view", view: "board", copy: true }] } } };
  const views = [{ key: "board", number: 2, body: { content: [{ type: "text", value: "Board" }] } }];
  assert.deepEqual(withCopies(copying, views), {
    screens: {
      main: { content: [{ type: "view", screen: "view-board" }] },
      "view-board": { content: [{ type: "text", value: "Board" }], copiedFrom: { view: "board", version: 2 } }
    }
  });
});

test("the save check writes out each set of a formula's variables once, however many formulas use it", (context) => {
  const learn = __testables.TEMPLATES.find((template) => template.key === "learn_to_program");
  const scripts = learn.scripts.map((script) => ({ key: script.key, kind: script.kind, params: script.settings?.params || [], writes: scriptWrites(script.code) }));
  const tables = templateTables(learn);
  const stringify = context.mock.method(JSON, "stringify");
  assert.deepEqual(checkApp(learn.definition, tables, { scripts }), []);
  // A screen's formulas' variables: its state and params, and what its parts add (a row, a form), never its content.
  const variables = stringify.mock.calls.map((call) => call.arguments[0])
    .filter((value) => value && typeof value === "object" && "state" in value && "params" in value && !("content" in value));
  assert.notEqual(variables.length, 0, "Learn to program's formulas have variables written out");
  assert.equal(variables.length, new Set(variables).size, "each set of variables written out once in one check of Learn to program");
});

test("a formula worked out on a screen writes out its variables once", (context) => {
  const variables = { state: { count: "double" }, params: {}, data: {} };
  const stringify = context.mock.method(JSON, "stringify");
  assert.equal(evaluateFormula(variables, "=state.count + 1.0", { state: { count: 2 }, params: {}, data: {} }), 3);
  assert.equal(stringify.mock.calls.filter((call) => call.arguments[0] === variables).length, 1);
});
