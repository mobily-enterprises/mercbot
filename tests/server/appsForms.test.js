import assert from "node:assert/strict";
import test from "node:test";
import { RE2JS } from "re2js";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { limitProblem, patternProblem } from "../../packages/apps/src/shared/fieldChecks.js";
import { cleanRecord } from "../../packages/apps/src/server/validate.js";
import { field } from "../support/appFields.mjs";

// Better forms (D-140): a field's min, max and pattern as the browser and the data gate check them, the patterns a
// field may have, and buttons that branch (`if`) or ask first (`confirm`), checked, translated and kept to on public
// screens.

test("a field's min, max and pattern: what breaks them is said in words; empty is left to required", () => {
  const amount = field("f_a", "amount", "money", { min: 100, max: 50000 });
  assert.equal(limitProblem(amount, 99), "must be at least 1.00.");
  assert.equal(limitProblem(amount, 50001), "must be at most 500.00.");
  assert.equal(limitProblem(amount, 100), "");
  assert.equal(limitProblem(field("f_d", "due", "date", { min: "2026-01-01" }), "2025-12-31"), "must be at least 2026-01-01.");
  const postcode = field("f_p", "postcode", "text", { pattern: "[0-9]{4}", patternMessage: "a 4-digit postcode" });
  assert.equal(limitProblem(postcode, "600"), "should be a 4-digit postcode.");
  assert.equal(limitProblem(postcode, "6000x"), "should be a 4-digit postcode.", "the whole value");
  assert.equal(limitProblem(postcode, "6000"), "");
  assert.equal(limitProblem(field("f_q", "code", "phone", { pattern: "\\+?[0-9 ]+" }), "abc"), "isn't in the form this field takes.");
  assert.equal(limitProblem(amount, null), "");
  assert.equal(limitProblem(field("f_t", "name", "text", { min: 3 }), "a"), "", "min only on numbers, amounts and dates");
});

test("a pattern can't be one that could take very long", () => {
  for (const safe of ["[0-9]{4}", "(\\d{3})?-\\d{4}", "[A-Z]{2}[0-9]+", "(ab)+", "(a|b)"]) assert.equal(patternProblem(safe), "", safe);
  const repeated = "a repeated group can't itself repeat or have alternatives (it can take very long to check): write it without the outer repeat.";
  assert.equal(patternProblem("(a+)+"), repeated);
  assert.equal(patternProblem("(a|aa)*"), repeated);
  assert.equal(patternProblem("(x)\\1"), "a pattern can't refer back to what it matched.");
  // The rest is the JavaScript engine's own words for what's wrong.
  assert.match(patternProblem("[a-"), /^that isn't a pattern: Invalid regular expression: /u);
  assert.equal(patternProblem("a".repeat(201)), "a pattern is 1 to 200 characters.");
});

// JavaScript's own engine backtracks for about 34 seconds on the stacked repeat below; RE2 (server/patterns.js) runs in
// time linear in the value, so what the test proves is that the gate's check runs there, not how long it took.
test("the data gate checks a field's pattern on RE2's linear-time engine, and patterns match there as before", (context) => {
  const compile = context.mock.method(RE2JS, "compile");
  const table = {
    id: "t_things",
    key: "things",
    label: "Things",
    fields: [
      field("f_c", "code", "text", { pattern: "\\d*\\d*\\d*\\d*x" }),
      field("f_p", "postcode", "text", { pattern: "[0-9]{4}", patternMessage: "a 4-digit postcode" })
    ]
  };
  assert.throws(() => cleanRecord(table, { code: "1".repeat(800) }), { message: "code: isn't in the form this field takes." });
  assert.deepEqual(compile.mock.calls.map((call) => call.arguments[0]), ["^(?:\\d*\\d*\\d*\\d*x)$"], "the stacked repeat, whole, on RE2");
  assert.deepEqual(cleanRecord(table, { code: `${"1".repeat(800)}x`, postcode: "6000" }), { f_c: `${"1".repeat(800)}x`, f_p: "6000" });
  assert.throws(() => cleanRecord(table, { postcode: "600" }), { message: "postcode: should be a 4-digit postcode." });
  assert.throws(() => cleanRecord(table, { postcode: "6000x" }), { message: "postcode: should be a 4-digit postcode." });
});

test("a pattern that looks ahead or behind is refused, as the server's engine can't run it", () => {
  for (const pattern of ["[0-9]+(?=x)", "[0-9]+(?!x)", "(?<=x)[0-9]+", "(?<!x)[0-9]+"]) {
    assert.equal(patternProblem(pattern), "a pattern can't look ahead or behind.", pattern);
  }
  // Brackets that only look alike are fine.
  assert.equal(patternProblem("[(?=]+"), "");
});

const tables = [{
  id: "t_orders",
  key: "orders",
  label: "Orders",
  obsolete: false,
  titleFieldId: "f_item",
  fields: [field("f_item", "item", "text"), field("f_amount", "amount", "money"), field("f_owner", "owner", "email")]
}];
const branch = { if: { when: "=form.amount > 10000.0", then: [{ notify: "=\"Big order: \" + form.item" }], else: [{ notify: "Thanks" }] } };
const app = (button, extra = {}) => ({
  home: "add",
  screens: { add: { content: [{ type: "form", table: "orders", fields: ["item", "amount"], buttons: [button] }], ...extra.screen } },
  ...extra.app
});
const errors = (definition) => checkApp(definition, tables).map((error) => [error.path, error.message]);
const step = "screens.add.content[0].buttons[0].do[0]";

test("a button's branch and confirm: checked, kept to on public screens, stored by ids", () => {
  const save = { type: "button", label: "Save", confirm: "Add this order?", do: [{ create: { table: "orders", values: "=form.values" } }, branch] };
  assert.deepEqual(checkApp(app(save), tables), []);
  assert.deepEqual(errors(app({ ...save, do: [{ if: { when: "=form.item", then: [] } }] })), [[`${step}.if.when`, "must be bool, but this formula gives string."]], "when is yes or no");
  assert.deepEqual(errors(app({ ...save, do: [{ if: { when: "=true", then: [{ wobble: 1 }] } }] })), [
    [`${step}.if.then[0]`, "must be one of: go, create, update, markObsolete, notify, celebrate, openDialog, closeDialog, askBot, runScript, set, if, open, copy, share."]
  ]);
  assert.deepEqual(errors(app({ ...save, do: [{ if: { when: "=true", then: [], otherwise: [] } }] })), [[`${step}.if.otherwise`, "if has only when, then and else."]]);
  const open = (steps) => app({ ...save, do: steps }, { screen: { public: true }, app: { public: { home: "add", tables: { orders: { can: ["create"], read: ["item", "amount"], write: ["item", "amount"] } } } } });
  assert.deepEqual(checkApp(open([{ create: { table: "orders", values: "=form.values" } }, branch]), tables), [], "a branch of allowed steps");
  assert.deepEqual(errors(open([{ if: { when: "=true", then: [{ askBot: { bot: "Otto", task: "=\"x\"" } }] } }])), [
    [`${step}.if.then[0]`, "on a public screen, steps can go, notify, open or close a dialog, set a screen value, open an address, copy, share, or save a form; never ask a bot or mark records obsolete."]
  ], "not inside a branch either");
  const stored = toIds(app(save), tables).definition.screens.add.content[0].buttons[0].do[1];
  assert.deepEqual(stored.if.when, "=form.f_amount > 10000.0");
  assert.deepEqual(stored.if.then[0].notify, "=\"Big order: \" + form.f_item");
  assert.deepEqual(toNames(toIds(app(save), tables).definition, tables).screens.add.content[0].buttons[0].do[1], branch);
});
