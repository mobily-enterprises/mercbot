import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { pickedAnswer, scriptWrites } from "../../packages/apps/src/shared/listParts.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { CATALOG, needsOf } from "../../packages/apps/src/server/tableCatalog.js";

// A screen's list picked from another query's script (`{ of, pick }`, the speed pass): the query it picks from runs the
// script once for every list picked from its answer, so Shopping's Kitchen runs `kitchen` once for its three lists. The
// save check holds such a query to naming a script query of its screen and a list's name, and nothing else; its answer
// is the named list, read as a script's own list is.

const shopping = __testables.TEMPLATES.find((template) => template.key === "shopping_list");

/** Shopping's tables (its own and the shared ones it uses), as a home has them. */
function shoppingTables() {
  const shared = new Set();
  const add = (key) => {
    if (shared.has(key)) return;
    shared.add(key);
    needsOf(CATALOG.get(key)).forEach(add);
  };
  (shopping.uses || []).forEach(add);
  const own = [...[...shared].map((key) => CATALOG.get(key)), ...shopping.tables.filter((table) => !shared.has(table.key))];
  return own.map((table) => ({
    id: `t_${table.key}`,
    key: table.key,
    label: table.key,
    obsolete: false,
    fields: table.fields.map((field) => ({ id: `f_${table.key}_${field.key}`, key: field.key, label: field.key, type: field.type, options: { required: field.required, choices: field.choices, target: field.target && `t_${field.target}` }, obsolete: false }))
  }));
}
const scripts = shopping.scripts.map((script) => ({ key: script.key, kind: script.kind, params: script.settings?.params || [], writes: scriptWrites(script.code) }));

/** The save check's problems with Shopping's Kitchen given `data` in place of its own. */
function kitchenWith(data) {
  const definition = structuredClone(shopping.definition);
  definition.screens.kitchen.data = data;
  return checkApp(definition, shoppingTables(), { scripts });
}

const RUN = { script: "kitchen", input: { only: "screen" } };
const OTHERS = { first: { of: "kitchen", pick: "first" }, more: { of: "kitchen", pick: "more" } };

test("a list picked from a script query of its screen, by a list's name, passes the save check", () => {
  assert.deepEqual(kitchenWith({ kitchen: RUN, things: { of: "kitchen", pick: "things" }, ...OTHERS }), []);
});

test("a list picked from a query that runs no script is refused, naming the screen's script queries", () => {
  assert.deepEqual(kitchenWith({ kitchen: RUN, things: { of: "units", pick: "things" }, units: { from: "shopping_units" }, ...OTHERS }), [{
    path: "screens.kitchen.data.things.of",
    message: "names another query of this screen that runs a script, whose answer holds the list to pick. Queries that run one: kitchen."
  }]);
});

test("a list picked without a list's name is refused", () => {
  assert.deepEqual(kitchenWith({ kitchen: RUN, things: { of: "kitchen", pick: "=row.things" }, ...OTHERS }), [{
    path: "screens.kitchen.data.things.pick",
    message: 'names the list to take from that script\'s answer, e.g. "first" for { "first": [...] }.'
  }]);
});

test("a list picked from a script has no settings besides of and pick", () => {
  assert.deepEqual(kitchenWith({ kitchen: RUN, things: { of: "kitchen", pick: "things", sort: "item" }, ...OTHERS }), [{
    path: "screens.kitchen.data.things.sort",
    message: "a query that picks from another's script has only of and pick."
  }]);
});

test("a picked list is the named list of the script's answer, read as a script's own list, and nothing there is none", () => {
  const answered = { things: [{ item: "Milk" }], totals: [{ label: "Open", value: 2 }], one: { item: "Milk" } };
  assert.deepEqual(pickedAnswer(answered, "things"), { records: [{ item: "Milk" }] });
  assert.deepEqual(pickedAnswer(answered, "totals"), { records: [{ label: "Open", value: 2, key: "Open", count: 2, total: 2 }] });
  assert.deepEqual(pickedAnswer(answered, "one"), { record: { item: "Milk" } });
  assert.deepEqual([pickedAnswer(answered, "gone"), pickedAnswer([{ item: "Milk" }], "things")], [{ records: [] }, { records: [] }]);
});
