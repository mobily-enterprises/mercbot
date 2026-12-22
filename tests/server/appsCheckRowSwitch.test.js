import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { buttonsOf } from "../../packages/apps/src/shared/presses.js";
import { field } from "../support/appFields.mjs";

// An on/off setting is a switch at a list row's end, saved at once with Undo (Material 3's switch): a list part's
// "trailing": { "switch": { "checked", "label"?, "do", "undo" } }, whose steps read the row to know which way a flip goes,
// and a records piece's "switch": "<yes/no field>", which the library writes out as that switch, flipping the field.
// Each wrong shape is refused at its place in the Builder's words.
const tables = [{
  id: "t_people",
  key: "people",
  label: "People",
  obsolete: false,
  fields: [
    field("f_name", "name", "text"), field("f_reminders", "reminders", "yesno"), field("f_team", "team", "text"),
    field("f_named", "named", "yesno", { formula: 'name != ""' })
  ]
}];
const FLIP = [{ update: { record: "=row", set: { reminders: "=row.reminders != true" } } }];
const app = (part) => ({ home: "list", screens: { list: { data: { all: { from: "people" } }, content: [part] } } });
const list = (trailing) => ({ type: "list", rows: "=data.all", title: "=row.name", trailing, empty: "No one yet." });
const piece = (extra = {}) => ({ type: "records", kind: "list", from: "people", name: "person", title: "=row.name", empty: "No one yet.", ...extra });
const problems = (definition, options) => checkApp(definition, tables, options).map((error) => [error.path, error.message]);
const at = "screens.list.content[0]";

test("a list row's switch with its state, flip and Undo is accepted", () => {
  assert.deepEqual(problems(app(list({ switch: { checked: "=row.reminders", do: FLIP, undo: FLIP } }))), []);
});

test("a list row's switch with a label is accepted", () => {
  assert.deepEqual(problems(app(list({ switch: { label: "Reminders", checked: "=row.reminders", do: FLIP, undo: FLIP } }))), []);
});

test("a list row's switch without undo steps is refused", () => {
  assert.deepEqual(problems(app(list({ switch: { checked: "=row.reminders", do: FLIP } }))), [[`${at}.trailing.switch.undo`, "needs at least one step, run on the item's row, putting the flip back (the snackbar's Undo)."]]);
});

test("a list row's switch whose state isn't a formula is refused", () => {
  assert.deepEqual(problems(app(list({ switch: { checked: true, do: FLIP, undo: FLIP } }))), [[`${at}.trailing.switch.checked`, 'is a formula of the row saying whether it\'s on, such as "=row.reminders".']]);
});

test("a list row's switch with another setting is refused", () => {
  assert.deepEqual(problems(app(list({ switch: { checked: "=row.reminders", do: FLIP, undo: FLIP, tone: "primary" } }))), [[`${at}.trailing.switch.tone`, "a switch has only checked, label, do and undo."]]);
});

test("a list row's switch that isn't an object is refused, showing its shape", () => {
  assert.deepEqual(problems(app(list({ switch: "reminders" }))), [[`${at}.trailing.switch`, 'is { "checked": "=row.on", "label": "Reminders", "do": [steps], "undo": [steps] } (label optional): whether it\'s on, what a flip does and how Undo puts it back; the steps read the row to know which way, such as { "update": { "record": "=row", "set": { "on": "=row.on != true" } } }.']]);
});

test("a list row's switch is pressed by its label in a tryout, and its Undo too", () => {
  const presses = buttonsOf(app(list({ switch: { label: "Reminders", checked: "=row.reminders", do: FLIP, undo: FLIP } })).screens.list).map((press) => [press.label, press.press]);
  assert.deepEqual(presses, [["Reminders", "content/0/trailing/switch/do"], ["Reminders (Undo)", "content/0/trailing/switch/undo"]]);
});

test("a records piece's switch is written out as the row's switch flipping its yes/no field, with Undo", () => {
  const [part] = expandApp(app(piece({ switch: "reminders" })), tables).screens.list.content;
  assert.deepEqual(part.trailing, { switch: { checked: "=row.reminders", do: FLIP, undo: FLIP } });
});

test("a records piece's switch over a yes/no field is accepted", () => {
  assert.deepEqual(problems(app(piece({ switch: "reminders" }))), []);
});

test("a records piece's switch naming a field that isn't yes/no is refused, naming those that are", () => {
  assert.deepEqual(problems(app(piece({ switch: "team" }))), [[`${at}.switch`, "is the yes/no field the row's switch turns on and off: people has reminders."]]);
});

test("a records piece's switch over a calculated yes/no field is refused, naming the stored ones", () => {
  assert.deepEqual(problems(app(piece({ switch: "named" }))), [[`${at}.switch`, "named is worked out by its formula, so a switch can't flip it: name a yes/no field people set: people has reminders."]]);
});

test("a records piece's switch over a script's rows is refused, saying what flips them", () => {
  const scripts = [{ key: "due", kind: "source", params: [], writes: false }];
  assert.deepEqual(problems(app(piece({ switch: "reminders", rows: { script: "due" } })), { scripts }), [[
    `${at}.switch`,
    'a script\'s rows can\'t flip a field: leave the switch out, or show them with a list part whose { "trailing": { "switch": … } } flips each with a script, as { "runScript": { "script": "<action>", "input": { "id": "=row.id" } } }.'
  ]]);
});

test("a records piece's switch beside its chip is refused: a row's end holds one thing", () => {
  assert.deepEqual(problems(app(piece({ switch: "reminders", chip: { value: "=row.team" } }))), [[`${at}.switch`, "a row's end holds one thing: put the chip's words in the supporting line, or leave the switch out."]]);
});

test("a list row's switch and a piece's switch go to ids and back", () => {
  const sent = app(list({ switch: { checked: "=row.reminders", do: FLIP, undo: FLIP } }));
  const { definition: stored, errors } = toIds(sent, tables);
  assert.deepEqual(errors, []);
  assert.deepEqual(toNames(stored, tables).screens.list.content[0].trailing, sent.screens.list.content[0].trailing);
  const piecesStored = toIds(app(piece({ switch: "reminders" })), tables);
  assert.deepEqual([piecesStored.errors, piecesStored.definition.screens.list.content[0].switch], [[], "f_reminders"]);
});
