import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { field } from "../support/appFields.mjs";

// A dialog's own buttons (the save check, Material 3): the platform draws a dialog's Cancel (with a form, or asking a
// question) or Done (otherwise), and it closes on a tap outside or Escape, so a button of the Builder's that only closes
// it is refused, and one called Cancel, Close, Done or Back that does more is refused for its name; and a dialog's main
// action is its form's button, at its foot, so a primary button elsewhere in a dialog is refused. Each refusal says what
// to do instead.
const tables = [{ id: "t_items", key: "items", label: "Items", obsolete: false, fields: [field("f_name", "name", "text", { required: true })] }];
const messages = (definition) => checkApp(definition, tables).map((error) => `${error.path}: ${error.message}`);
const dialogOf = (content) => ({ home: "a", screens: { a: { content: [{ type: "button", label: "Open", do: [{ openDialog: "more" }] }, { type: "dialog", key: "more", title: "More", content }] } } });
const button = (label, extra = {}) => ({ type: "button", label, do: [{ notify: label }], ...extra });
const form = (buttons) => ({ type: "form", table: "items", fields: ["name"], buttons });
const add = button("Add", { emphasis: "primary", do: [{ create: { table: "items", values: "=form.values" } }, { closeDialog: "more" }] });
const PLATFORM = "the dialog draws its own button that closes it, at its foot (Cancel when it holds a form with buttons or asks a question, Done otherwise), and closes on a tap outside or Escape: leave this button out.";
const RENAME = 'is a name of the dialog\'s own buttons (Cancel, Close, Done, Back), which only close it, and this button does more: rename it to what it does, such as "Mark it done".';
const closes = { do: [{ closeDialog: "more" }] };
const PRIMARY = 'a dialog\'s main action is its form\'s button, at its foot: leave emphasis out here, or make it "secondary" or "subtle".';

test("a dialog's form with its own primary button, and a dialog's buttons that act, are accepted", () => {
  assert.deepEqual(messages(dialogOf([form([add])])), []);
  assert.deepEqual(messages(dialogOf([button("Reset", { emphasis: "secondary" }), form([add])])), []);
});

for (const label of ["Cancel", "Close", "Done", "Back"]) {
  test(`a button called ${label} in a dialog that only closes it is refused: the platform draws it`, () => {
    assert.deepEqual(messages(dialogOf([form([add, button(label, closes)])])), [`screens.a.content[1].content[0].buttons[1]: ${PLATFORM}`]);
  });
}

test("a button called Done in a dialog that does more than close it is refused for its name", () => {
  const done = button("Done", { do: [{ create: { table: "items", values: { name: "Done" } } }, { closeDialog: "more" }] });
  assert.deepEqual(messages(dialogOf([{ type: "text", value: "Finished?" }, done])), [`screens.a.content[1].content[1].label: ${RENAME}`]);
});

test("a form's button called Done is refused for its name", () => {
  assert.deepEqual(messages(dialogOf([form([button("Done", { emphasis: "primary", do: add.do })])])), [`screens.a.content[1].content[0].buttons[0].label: ${RENAME}`]);
});

test("a button whose only step closes the dialog is refused, whatever its words", () => {
  assert.deepEqual(messages(dialogOf([{ type: "text", value: "All set." }, button("Got it", { do: [{ closeDialog: "more" }] })])), [`screens.a.content[1].content[1]: ${PLATFORM}`]);
});

test("a button outside a dialog called Back is accepted", () => {
  assert.deepEqual(messages({ home: "a", screens: { a: { content: [button("Back")] } } }), []);
});

test("a primary button in a dialog outside its form is refused", () => {
  assert.deepEqual(messages(dialogOf([button("Reset", { emphasis: "primary" }), form([add])])), [`screens.a.content[1].content[0].emphasis: ${PRIMARY}`]);
});
