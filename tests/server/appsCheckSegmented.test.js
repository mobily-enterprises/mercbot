import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";

// A segmented button (Material 3): choosing one of two to five things on a screen, bound to a text screen value that the
// chosen option's value goes into, and named by its label, which a screen reader says for the group. The save check takes
// it with its options and refuses fewer than two, more than five, an option's label past 12 characters, a bind that isn't
// a screen value, a screen value that doesn't start at one of the options, and a missing label or one past three words,
// each in words the Builder reads.
const options = [{ value: "week", label: "Week" }, { value: "month", label: "Month", icon: "calendar" }];
const segmented = (extra = {}) => ({ type: "segmented", label: "View", bind: "state.view", options, ...extra });
const app = (part, state = { view: { type: "string", default: "week" } }) => ({ home: "a", screens: { a: { state, content: [part] } } });
const problems = (part, state) => checkApp(app(part, state), []).map((error) => [error.path, error.message]);
const LETTERS = { view: { type: "string", default: "a" } };
const LABEL = 'is what the options choose, in one to three words, such as "View": a screen reader names the group by it.';
const COUNT = 'is 2 to 5 options side by side, each { "value": "week", "label": "Week" }: one thing on or off is a switch, and more than five is chips or a select.';

test("a segmented button of two to five options bound to a screen value passes the save check", () => {
  assert.deepEqual(problems(segmented()), []);
  assert.deepEqual(problems(segmented({ options: ["a", "b", "c", "d", "e"].map((value) => ({ value, label: value.toUpperCase() })) }), LETTERS), []);
});

test("a segmented button of one option is refused", () => {
  assert.deepEqual(problems(segmented({ options: [options[0]] })), [["screens.a.content[0].options", COUNT]]);
});

test("a segmented button of six options is refused", () => {
  assert.deepEqual(problems(segmented({ options: ["a", "b", "c", "d", "e", "f"].map((value) => ({ value, label: value })) }), LETTERS), [["screens.a.content[0].options", COUNT]]);
});

test("an option's label longer than 12 characters is refused", () => {
  assert.deepEqual(problems(segmented({ options: [options[0], { value: "month", label: "The whole month" }] })), [
    ["screens.a.content[0].options[1].label", "is the option's name in a word or two, plain words of 1 to 12 characters, so the buttons fit side by side on a phone."]
  ]);
});

test("an option without a value is refused", () => {
  assert.deepEqual(problems(segmented({ options: [options[0], { label: "Month" }] })), [
    ["screens.a.content[0].options[1].value", "is the words the screen value gets when this option is chosen, such as \"month\"."]
  ]);
});

test("two options with the same value are refused", () => {
  assert.deepEqual(problems(segmented({ options: [options[0], { value: "week", label: "Weekly" }] })), [
    ["screens.a.content[0].options[1].value", "\"week\" is already another option's value: each option sets its own."]
  ]);
});

test("an option's unknown setting is refused", () => {
  assert.deepEqual(problems(segmented({ options: [options[0], { value: "month", label: "Month", do: [] }] })), [
    ["screens.a.content[0].options[1].do", "an option has only value, label and icon."]
  ]);
});

test("a bind that isn't a screen value is refused", () => {
  assert.deepEqual(problems(segmented({ bind: "data.view" })), [
    ["screens.a.content[0].bind", "must be state.<name> of a declared text screen value, which the chosen option's value goes into."]
  ]);
});

test("a bind to a list screen value is refused: a segmented button picks one", () => {
  assert.deepEqual(problems(segmented(), { view: { type: "list" } }), [
    ["screens.a.content[0].bind", "must be state.<name> of a declared text screen value, which the chosen option's value goes into."]
  ]);
});

test("a segmented button picking several is refused", () => {
  assert.deepEqual(problems(segmented({ multiple: true })), [["screens.a.content[0].multiple", '"multiple" isn\'t a setting of segmented.']]);
});

test("a segmented button without a label is refused", () => {
  assert.deepEqual(problems(segmented({ label: undefined })), [["screens.a.content[0].label", LABEL]]);
});

test("a segmented button's label of more than three words is refused", () => {
  assert.deepEqual(problems(segmented({ label: "The view to show here" })), [["screens.a.content[0].label", LABEL]]);
});

test("a screen value with no default is refused: one option is always chosen", () => {
  assert.deepEqual(problems(segmented(), { view: { type: "string" } }), [
    ["screens.a.content[0].bind", 'state.view starts with no option chosen: give it a "default" that is one of the options\' values, such as "week".']
  ]);
});

test("a screen value whose default isn't one of the options is refused", () => {
  assert.deepEqual(problems(segmented(), { view: { type: "string", default: "year" } }), [
    ["screens.a.content[0].bind", 'state.view starts with no option chosen: give it a "default" that is one of the options\' values, such as "week".']
  ]);
});
