import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { buttonsOf } from "../../packages/apps/src/shared/presses.js";
import * as runtime from "../../packages/apps/src/server/runtime.js";
import { field } from "../support/appFields.mjs";

// A record page's own actions and a card's buttons ask first (`confirm`, words or a formula of the record) and offer
// Undo (`undo`, steps run on the same record), as a list row's menu item asks and its trailing button offers Undo
// (D-334): the save check takes both, and the parts they stand for carry them to the bar and the cards.
const tables = [{
  id: "t_items",
  key: "items",
  label: "Items",
  obsolete: false,
  fields: [field("f_name", "name", "text", { required: true }), field("f_done", "done", "yesno")]
}];
const app = (list, item) => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "Items", icon: "check" }] },
  screens: {
    list: { data: { all: { from: "items" } }, content: list },
    item: item ?? { params: { id: { type: "string" } }, title: "=data.item.name", parent: "list", data: { item: { record: "items", id: "=params.id" } }, content: [{ type: "field", label: "Name", value: "=data.item.name" }] }
  }
});
const messages = (definition) => checkApp(definition, tables).map((error) => `${error.path}: ${error.message}`);
const cardsPiece = (actions) => ({ type: "records", kind: "cards", from: "items", name: "item", title: "=row.name", empty: "No items yet.", open: "item", actions });
const recordPage = (actions) => ({ params: { id: { type: "string" } }, parent: "list", content: [{ type: "record", from: "items", name: "item", fields: ["name"], actions }] });
const withPage = (actions) => app([cardsPiece()], recordPage(actions));
const mark = (record, done) => [{ update: { record, set: { done } } }];
const putAway = [{ markObsolete: { record: "=row" } }];
const bar = (definition) => expandApp(definition, tables).screens.item.content.find((part) => part.type === "actions");

test("a card's button that asks first in words of its record is saved, and its cards carry the question", () => {
  const action = { label: "Archive", icon: "close", do: putAway, confirm: '="Archive " + row.name + "?"' };
  const definition = app([cardsPiece([action])]);
  assert.deepEqual(messages(definition), []);
  assert.deepEqual(expandApp(definition, tables).screens.list.content[0].actions, [action]);
});

test("a card's question is stored by field ids and comes back by names", () => {
  const definition = app([cardsPiece([{ label: "Done", icon: "done", do: mark("=row", true), confirm: '="Done with " + row.name + "?"' }])]);
  const stored = toIds(definition, tables);
  assert.deepEqual(stored.errors, []);
  assert.equal(stored.definition.screens.list.content[0].actions[0].confirm, '="Done with " + row.f_name + "?"');
  assert.equal(toNames(stored.definition, tables).screens.list.content[0].actions[0].confirm, '="Done with " + row.name + "?"');
});

test("a cards piece's buttons' steps and Undo are stored by field ids and come back by names", () => {
  const actions = [{ label: "Done", icon: "done", do: mark("=row", true), undo: mark("=row", false), showIf: "=!row.done" }];
  const stored = toIds(app([cardsPiece(actions)]), tables);
  assert.deepEqual(stored.errors, []);
  const [action] = stored.definition.screens.list.content[0].actions;
  assert.deepEqual([action.do, action.undo, action.showIf], [[{ update: { record: "=row", set: { f_done: true } } }], [{ update: { record: "=row", set: { f_done: false } } }], "=!row.f_done"]);
  assert.deepEqual(toNames(stored.definition, tables).screens.list.content[0].actions, actions);
});

test("a cards piece's buttons stored by names, as before, still read by names", () => {
  const actions = [{ label: "Done", icon: "done", do: mark("=row", true), showIf: "=!row.done" }];
  const stored = toIds(app([cardsPiece()]), tables).definition;
  stored.screens.list.content[0].actions = structuredClone(actions);
  assert.deepEqual(toNames(stored, tables).screens.list.content[0].actions, actions);
});

test("a card's empty question is refused", () => {
  assert.deepEqual(messages(app([cardsPiece([{ label: "Done", icon: "done", do: mark("=row", true), confirm: " " }])])), [
    'screens.list.content[0].actions[0].confirm: is the question asked first, in words or a formula of the card\'s record, such as "Remove this item?".'
  ]);
});

test("a card's question that reads a field its table hasn't is refused", () => {
  assert.deepEqual(messages(app([cardsPiece([{ label: "Done", icon: "done", do: mark("=row", true), confirm: "=row.nmae" }])])), [
    'screens.list.content[0].actions[0].confirm: items has no field "nmae". Did you mean "name"?'
  ]);
});

test("a card's button without a question or Undo is saved as before", () => {
  const action = { label: "Done", icon: "done", do: mark("=row", true) };
  const definition = app([cardsPiece([action])]);
  assert.deepEqual(messages(definition), []);
  assert.deepEqual(expandApp(definition, tables).screens.list.content[0].actions, [action]);
});

test("a record page's action that asks first carries its question to the bar, over the shown record", () => {
  const definition = withPage([{ label: "Watered", icon: "done", do: mark("=row", true), confirm: '="Water " + row.name + "?"' }]);
  assert.deepEqual(messages(definition), []);
  const [button] = bar(definition).content;
  assert.deepEqual([button.label, button.confirm, button.undo], ["Watered", '="Water " + data.items_record.name + "?"', undefined]);
});

test("a record page's action that offers Undo carries its Undo steps to the bar, over the shown record", () => {
  const definition = withPage([{ label: "Watered", icon: "done", do: mark("=row", true), undo: mark("=row", false) }]);
  assert.deepEqual(messages(definition), []);
  const [button] = bar(definition).content;
  assert.deepEqual([button.do, button.undo, button.confirm], [mark("=data.items_record", true), mark("=data.items_record", false), undefined]);
});

test("a record page's action without a question or Undo goes to the bar as before", () => {
  const definition = withPage([{ label: "Watered", icon: "done", do: mark("=row", true) }]);
  assert.deepEqual(messages(definition), []);
  assert.deepEqual(Object.keys(bar(definition).content[0]).sort(), ["do", "icon", "label", "type"]);
});

test("a record page's action that puts its record away with Undo needs no question", () => {
  assert.deepEqual(messages(withPage([{ label: "Archive", icon: "close", do: putAway, undo: [{ notify: "Back." }] }])), []);
});

test("a record page's action that puts its record away with neither a question nor Undo is refused", () => {
  assert.deepEqual(messages(withPage([{ label: "Archive", icon: "close", do: putAway }])), [
    'screens.item.content[0].actions[0].confirm: puts a record away, so it asks first: give it "confirm", such as "Remove this item?". It shows in the bar\'s overflow menu, in red.'
  ]);
});

test("a record page's empty question or empty Undo is refused at its actions", () => {
  const refusal = 'screens.item.content[0].actions: is the record\'s own actions in the top bar, at most 4, each { "label": "Watered", "icon": "done", "do": [steps], "showIf"?: "=row.…", "confirm"?: "Mark it watered?", "undo"?: [steps] }: what a person does to this record (Edit and Remove come by themselves).';
  assert.deepEqual(messages(withPage([{ label: "Watered", icon: "done", do: mark("=row", true), confirm: "" }])), [refusal]);
  assert.deepEqual(messages(withPage([{ label: "Watered", icon: "done", do: mark("=row", true), undo: [] }])), [refusal]);
});

test("a record page's question and Undo are stored by field ids and come back by names", () => {
  const definition = withPage([{ label: "Watered", do: mark("=row", true), confirm: '="Water " + row.name + "?"', undo: mark("=row", false) }]);
  const stored = toIds(definition, tables);
  assert.deepEqual(stored.errors, []);
  const [action] = stored.definition.screens.item.content[0].actions;
  assert.deepEqual([action.confirm, action.undo], ['="Water " + row.f_name + "?"', [{ update: { record: "=row", set: { f_done: false } } }]]);
  assert.deepEqual(toNames(stored.definition, tables).screens.item.content[0].actions, definition.screens.item.content[0].actions);
});

test("a free button's Undo is refused: only a record page's actions offer it in the bar", () => {
  const item = { params: { id: { type: "string" } }, title: "=data.item.name", parent: "list", data: { item: { record: "items", id: "=params.id" } }, content: [{ type: "actions", content: [{ type: "button", label: "Watered", icon: "done", do: mark("=data.item", true), undo: mark("=data.item", false) }] }] };
  assert.deepEqual(messages(app([cardsPiece()], item)), ['screens.item.content[0].content[0].undo: "undo" isn\'t a setting of button.']);
});

test("a record page's action's Undo is pressed as its own, and the server runs it", () => {
  const definition = withPage([{ label: "Watered", icon: "done", do: mark("=row", true), undo: mark("=row", false) }]);
  const screen = expandApp(definition, tables).screens.item;
  const place = screen.content.findIndex((part) => part.type === "actions");
  const undo = buttonsOf(screen).find((button) => button.label === "Watered (Undo)");
  assert.deepEqual(undo, { label: "Watered (Undo)", press: `content/${place}/content/0/undo`, row: false });
  assert.deepEqual(runtime.stepsAt(screen, undo.press).steps, mark("=data.items_record", false));
});

test("a bar button without Undo has no Undo the server runs", () => {
  const screen = expandApp(withPage([{ label: "Watered", icon: "done", do: mark("=row", true) }]), tables).screens.item;
  const place = screen.content.findIndex((part) => part.type === "actions");
  assert.throws(() => runtime.stepsAt(screen, `content/${place}/content/0/undo`), { code: "apps_button_not_found" });
});
