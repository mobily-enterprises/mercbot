import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { field } from "../support/appFields.mjs";

// Setting one stored value (Material 3's text field): an input with "value", the stored value it shows, and "onSave",
// the steps that save what was typed as input.value (a number for a number or money box). The save check takes it,
// stores its steps and value by ids, and refuses a quick add whose Enter changes a record, naming the saving box; a saving
// box without its value, with a quick add's onEnter, a screen value or a leading icon; money in a box that only keeps a
// screen value; and a box whose kind isn't the field it saves: a money field is a money box, and only a money field is.
const tables = [{ id: "t_items", key: "items", label: "Items", obsolete: false, fields: [field("f_name", "name", "text"), field("f_left", "left", "number"), field("f_price", "price", "money")] }];
const SAVE = [{ update: { record: "=data.item", set: { left: "=input.value" } } }];
const box = (extra = {}) => ({ type: "input", label: "Left", inputType: "number", suffix: "%", value: "=data.item.left", onSave: SAVE, ...extra });
const app = (part) => ({
  home: "a",
  screens: { a: { params: { id: { type: "string" } }, state: { q: { type: "string" } }, data: { item: { record: "items", id: "=params.id" } }, content: [part] } }
});
const problems = (part) => checkApp(app(part), tables).map((error) => [error.path, error.message]);
const AT = "screens.a.content[0]";

test("a box that shows a stored number and saves it passes the save check", () => {
  assert.deepEqual(problems(box()), []);
});

test("a money box that saves a money field passes the save check", () => {
  assert.deepEqual(problems(box({ label: "Price", inputType: "money", suffix: undefined, value: "=data.item.price", onSave: [{ update: { record: "=data.item", set: { price: "=input.value" } } }] })), []);
});

test("a saving box's value and steps are stored by ids and read back by names", () => {
  const { definition } = toIds(app(box()), tables);
  const stored = definition.screens.a.content[0];
  assert.deepEqual([stored.value, stored.onSave], ["=data.item.f_left", [{ update: { record: "=data.item", set: { f_left: "=input.value" } } }]]);
  assert.deepEqual(toNames(definition, tables).screens.a.content[0], box());
});

test("a quick add whose Enter changes a record is refused, naming the saving box", () => {
  assert.deepEqual(problems({ type: "input", label: "New percentage", icon: "add", onEnter: SAVE }), [[
    `${AT}.onEnter`,
    'a quick add adds what was typed; setting a stored value is a box that shows it and saves it: { "type": "input", "label": "Left", "inputType": "number", "value": "=data.item.left", "onSave": [{ "update": { "record": "=data.item", "set": { "left": "=input.value" } } }] }.'
  ]]);
});

test("a quick add whose Enter changes a record inside an if is refused too", () => {
  const steps = [{ if: { when: "=true", then: SAVE, else: [] } }];
  assert.deepEqual(problems({ type: "input", label: "New percentage", onEnter: steps }).map(([path]) => path), [`${AT}.onEnter`]);
});

test("a saving box without its value is refused", () => {
  assert.deepEqual(problems(box({ value: undefined })), [[`${AT}.value`, 'is the stored value the box shows, a formula such as "=data.item.left": a box with onSave starts at it and saves over it.']]);
});

test("a box with a value but no onSave is refused", () => {
  assert.deepEqual(problems(box({ onSave: undefined, bind: "state.q" })), [[`${AT}.onSave`, 'is the steps that save what was typed, using "=input.value": a box showing a stored value saves it, e.g. [{ "update": { "record": "=data.item", "set": { "left": "=input.value" } } }].']]);
});

test("a saving box whose steps don't use what was typed is refused", () => {
  assert.deepEqual(problems(box({ onSave: [{ update: { record: "=data.item", set: { left: "=0" } } }] })), [[`${AT}.onSave`, 'is the steps that save what was typed, using "=input.value": a box showing a stored value saves it, e.g. [{ "update": { "record": "=data.item", "set": { "left": "=input.value" } } }].']]);
});

test("a box both adding and saving is refused", () => {
  assert.deepEqual(problems(box({ onEnter: [{ create: { table: "items", values: { name: "=input.value" } } }] })), [[`${AT}.onEnter`, "a box either adds what was typed (onEnter, a quick add) or saves one stored value (value and onSave), not both."]]);
});

test("a saving box bound to a screen value is refused", () => {
  assert.deepEqual(problems(box({ bind: "state.q" })), [[`${AT}.bind`, "a box that saves a stored value keeps no screen value: leave bind out."]]);
});

test("a saving box with a leading icon is refused", () => {
  assert.deepEqual(problems(box({ icon: "edit" })), [[`${AT}.icon`, "a box that saves a stored value has no leading icon (Material 3): its label says what it holds."]]);
});

test("a money box that only keeps a screen value is refused", () => {
  assert.deepEqual(problems({ type: "input", label: "Budget", inputType: "money", bind: "state.q" }), [[`${AT}.inputType`, "money is for a box that saves a money field (value and onSave); a box keeping a screen value is text or number."]]);
});

test("a number box saving a money field is refused, naming the money box", () => {
  assert.deepEqual(problems(box({ label: "Price", suffix: undefined, value: "=data.item.price", onSave: [{ update: { record: "=data.item", set: { price: "=input.value" } } }] })), [
    [`${AT}.inputType`, 'is "money" for a box saving a money field (price): it is typed in units and saved in cents.']
  ]);
});

test("a money box saving a number field is refused", () => {
  assert.deepEqual(problems(box({ inputType: "money" })), [[`${AT}.inputType`, 'money is for a box saving a money field, and left isn\'t one: make the box "number" for a number field.']]);
});

// A step (D-330, amended): Material 3's − and + on a saving number or money box, each tap saving the value plus or minus
// it. Only a saving number or money box takes one, and it is a number above 0.
test("a saving number box with a step passes the save check", () => {
  assert.deepEqual(problems(box({ step: 10 })), []);
});

test("a step on a box that doesn't save a number is refused", () => {
  const refusal = 'is how much − and + change the value: a number above 0, on a box saving a number or money (value and onSave, inputType "number" or "money").';
  assert.deepEqual([problems(box({ inputType: "text", suffix: undefined, step: 1 })), problems({ type: "input", label: "Count", inputType: "number", bind: "state.q", step: 1 })], [
    [[`${AT}.step`, refusal]],
    [[`${AT}.step`, refusal]]
  ]);
});

test("a step that isn't a number above 0 is refused", () => {
  const refusal = 'is how much − and + change the value: a number above 0, on a box saving a number or money (value and onSave, inputType "number" or "money").';
  assert.deepEqual([problems(box({ step: 0 })), problems(box({ step: "10" }))], [[[`${AT}.step`, refusal]], [[`${AT}.step`, refusal]]]);
});
