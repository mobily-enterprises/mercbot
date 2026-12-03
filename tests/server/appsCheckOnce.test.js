import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds } from "../../packages/apps/src/shared/definitions.js";

// The save check (D-35) says each problem once, where the Builder wrote it: a filter on worked-out text, a record
// page's own action without its icon, and an object a definition made in code uses in two places.
const field = (id, key, type, options = {}) => ({ id, key, label: key, type, options, obsolete: false });
const tables = [{
  id: "t_items",
  key: "items",
  label: "Items",
  obsolete: false,
  fields: [
    field("f_name", "name", "text", { required: true }),
    field("f_qty", "qty", "number"),
    field("f_aisle", "aisle", "text"),
    field("f_done", "done", "yesno"),
    field("f_label", "label", "text", { formula: '=f_name + " × " + string(int(f_qty))' })
  ]
}];
const messages = (definition) => checkApp(definition, tables).map((error) => `${error.path}: ${error.message}`);
const list = { type: "records", kind: "list", from: "items", name: "item", title: "=row.name", supporting: "=row.aisle", empty: "Nothing yet." };
const app = (screens) => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "List", icon: "check" }] },
  screens: { list: { content: [list] }, ...screens }
});

test("a filter on a calculated text field is refused in one message, saying why", () => {
  const definition = app({
    list: {
      data: { items: { from: "items", where: '=label == "Pens × 2"' } },
      content: [{ type: "list", rows: "=data.items", title: "=row.name", empty: "Nothing yet." }]
    }
  });
  assert.deepEqual(messages(definition), [
    "screens.list.data.items.where: \"label\" is a calculated field, and a filter runs in the database, where it isn't stored, so it can't use it yet. " +
      "Use the fields it's worked out from (name, qty), or show it in a column."
  ]);
});

test("a record page's own action without an icon is named at that action, where the Builder wrote it", () => {
  const definition = app({
    item: {
      params: { id: { type: "string" } },
      parent: "list",
      content: [{ type: "record", from: "items", name: "item", fields: ["aisle"], actions: [{ label: "Watered", do: [{ update: { record: "=row", set: { done: true } } }] }] }]
    }
  });
  assert.deepEqual(messages(definition), [
    "screens.item.content[0].actions[0].icon: shows as an icon button in the bar: one of search, edit, back, save, add, open, check, close, person, mail, " +
      "phone, calendar, week, chart, star, cart, box, shop, tag, kitchen, hourglass, done, unlock, lock, money, clock, place, notes, document, picture, alert, idea."
  ]);
});

test("an object a definition uses in two places is checked in each as it is, with no errors of its own", () => {
  // A definition made in code may give two screens one query object, and two lists one columns array.
  const query = { from: "items", sort: "name", where: "=qty > 0.0" };
  const columns = [{ label: "Name", value: "=row.name" }, { label: "Aisle", value: "=row.aisle" }, { label: "Quantity", value: "=row.qty" }];
  const table = { type: "table", rows: "=data.items", columns, empty: "Nothing yet." };
  const definition = {
    home: "a",
    navigation: { items: [{ screen: "a", label: "A", icon: "check" }, { screen: "b", label: "B", icon: "box" }] },
    screens: { a: { data: { items: query }, content: [table] }, b: { data: { items: query }, content: [{ ...table }] } }
  };
  assert.deepEqual(messages(definition), []);
  const stored = toIds(definition, tables);
  assert.deepEqual(stored.errors, []);
  assert.deepEqual([stored.definition.screens.a.data.items, stored.definition.screens.b.data.items], [
    { from: "t_items", sort: "f_name", where: "=f_qty > 0.0" },
    { from: "t_items", sort: "f_name", where: "=f_qty > 0.0" }
  ]);
});
