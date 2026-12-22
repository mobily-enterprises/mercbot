import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { stateHolds, stateStart } from "../../packages/apps/src/shared/screenState.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { phoneView } from "../../packages/apps/src/server/phoneView.js";

// A box on a screen keeping a screen value (`bind`) can be a date, a date and time, a yes/no or a choice of its own
// `options`, as a form's fields are (D-334), and a screen value can be a date: "YYYY-MM-DD" text, "" for none. The save
// check takes each bound to the screen value of its kind and refuses one of another kind, a choice without options,
// options on any other box, and such a box adding or saving what was typed; the runtime takes only a date a date value
// holds; a tryout tells what each box holds, and its phone view the control the platform draws. Boxes and screen values
// saved before (a text or number box, no date value) keep passing as they did.
const AT = "screens.a.content[0]";
const SIZES = [{ value: "s", label: "Small" }, { value: "m", label: "Medium" }, { value: "l", label: "Large" }];
const app = (part, state) => ({ home: "a", screens: { a: { state, content: [part] } } });
const problems = (part, state) => checkApp(app(part, state), []).map((error) => [error.path, error.message]);
const box = (inputType, extra = {}) => ({ type: "input", label: "When", inputType, bind: "state.when", ...extra });

test("a date box bound to a date screen value passes the save check", () => {
  assert.deepEqual(problems(box("date"), { when: { type: "date", default: "2026-12-31" } }), []);
});

test("a date and time box bound to a text screen value passes the save check", () => {
  assert.deepEqual(problems(box("datetime"), { when: { type: "string" } }), []);
});

test("a yes/no box bound to a yes/no screen value passes the save check", () => {
  assert.deepEqual(problems(box("yesno", { label: "Urgent" }), { when: { type: "bool" } }), []);
});

test("a choice box of its options bound to a text screen value passes the save check", () => {
  assert.deepEqual(problems(box("choice", { label: "Size", options: SIZES }), { when: { type: "string", default: "m" } }), []);
});

test("a date box bound to a text screen value is refused, naming the date value it keeps", () => {
  assert.deepEqual(problems(box("date"), { when: { type: "string" } }), [
    [`${AT}.bind`, 'a date box keeps a date screen value: declare state.when as { "type": "date" }, "YYYY-MM-DD" text.']
  ]);
});

test("a yes/no box bound to a text screen value is refused, naming the yes/no value it keeps", () => {
  assert.deepEqual(problems(box("yesno"), { when: { type: "string" } }), [
    [`${AT}.bind`, 'a yes/no box keeps a yes/no screen value: declare state.when as { "type": "bool" }.']
  ]);
});

test("a choice box bound to a number screen value is refused, naming the text value it keeps", () => {
  assert.deepEqual(problems(box("choice", { options: SIZES }), { when: { type: "double" } }), [
    [`${AT}.bind`, 'a choice box keeps a text screen value, its chosen option\'s value: declare state.when as { "type": "string" }.']
  ]);
});

test("a choice box without options is refused", () => {
  assert.deepEqual(problems(box("choice"), { when: { type: "string" } }), [
    [`${AT}.options`, 'is 2 to 20 options to choose from, each { "value": "s", "label": "Small" }.']
  ]);
});

test("a choice box whose screen value starts at no option nor empty is refused", () => {
  assert.deepEqual(problems(box("choice", { options: SIZES }), { when: { type: "string", default: "xl" } }), [
    [`${AT}.bind`, 'state.when starts at "xl", which is none of the options\' values: start it at one of them, or "" for none chosen.']
  ]);
});

test("two choice options with the same value are refused", () => {
  assert.deepEqual(problems(box("choice", { options: [SIZES[0], { value: "s", label: "Short" }] }), { when: { type: "string" } }), [
    [`${AT}.options[1].value`, '"s" is already another option\'s value: each option sets its own.']
  ]);
});

test("options on a box that isn't a choice are refused", () => {
  assert.deepEqual(problems(box("date", { options: SIZES }), { when: { type: "date" } }), [
    [`${AT}.options`, 'only a choice box has options: give it "inputType": "choice".']
  ]);
});

test("a date box that saves a stored value is refused", () => {
  const saving = { type: "input", label: "Due", inputType: "date", value: "=state.when", onSave: [{ set: { state: "when", value: "=input.value" } }] };
  assert.deepEqual(problems(saving, { when: { type: "date" } }), [
    [`${AT}.inputType`, "date is for a box keeping a screen value (bind); a box adding or saving what was typed is text, number or money."]
  ]);
});

test("a date screen value starting at a date not written as YYYY-MM-DD is refused", () => {
  assert.deepEqual(problems(box("date"), { when: { type: "date", default: "31/12/2026" } }), [
    ["screens.a.state.when.default", 'is a date as "YYYY-MM-DD", such as "2026-12-31", or "" for none.']
  ]);
});

test("a date screen value is text to the screen's formulas", () => {
  assert.deepEqual(problems({ type: "text", value: '=state.when == "" ? "Any day" : state.when' }, { when: { type: "date" } }), []);
});

test("boxes saved before, a text and a number box bound to text, still pass the save check", () => {
  assert.deepEqual([problems({ type: "input", label: "Note", bind: "state.when" }, { when: { type: "string" } }), problems(box("number"), { when: { type: "string" } })], [[], []]);
});

test("a date screen value holds a YYYY-MM-DD date or nothing, and starts at its default or nothing", () => {
  const def = { type: "date" };
  assert.deepEqual(
    [["2026-02-28", "", "2026-02-30", "28/02/2026", 3].map((value) => stateHolds(def, value)), stateStart(def), stateStart({ type: "date", default: "2026-12-31" })],
    [[true, true, false, false, false], "", "2026-12-31"]
  );
});

/** What a tryout shows of a screen with `part`, its screen values `state` as the Builder gives them. */
async function tried(part, stateDefs, state) {
  const runtime = { query: async () => ({ records: [], total: 0 }), action: async () => ({ effects: [] }) };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const prepared = { version: { draft: true }, definition: { home: "main", screens: { main: { state: stateDefs, content: [part] } } }, tables: [], functions: undefined };
  const made = await trial.tryScreen({ options: {} }, { slug: "shop", state }, { prepared, phone: true });
  return { part: made.shown.parts[0], phone: made.phone.parts[0] };
}

test("a tryout tells a date box's kind and the date it holds, and its phone view the date field drawn", async () => {
  assert.deepEqual(await tried(box("date"), { when: { type: "date" } }, { when: "2026-12-01" }), {
    part: { input: "When", bind: "state.when", kind: "date", holds: "2026-12-01" },
    phone: 'date field "When": 2026-12-01, a text field with the platform\'s date picker'
  });
});

test("a tryout tells a yes/no box's answer, and its phone view the checkbox drawn", async () => {
  assert.deepEqual(await tried(box("yesno", { label: "Urgent" }), { when: { type: "bool" } }, { when: true }), {
    part: { input: "Urgent", bind: "state.when", kind: "yesno", holds: "Yes" },
    phone: 'checkbox "Urgent": ticked'
  });
});

test("a tryout tells a choice box's chosen option and its options, and its phone view the select drawn", async () => {
  assert.deepEqual(await tried(box("choice", { label: "Size", options: SIZES }), { when: { type: "string" } }, { when: "l" }), {
    part: { input: "Size", bind: "state.when", kind: "choice", holds: "Large", options: ["Small", "Medium", "Large"] },
    phone: 'choice "Size": Large, one line with the platform\'s ▾, its menu picking one of 3'
  });
});

test("a tryout tells a date and time box with nothing in it as empty, and its phone view the field drawn", async () => {
  assert.equal(phoneView([{ input: "Starts", bind: "state.when", kind: "datetime", holds: "" }], "").parts[0], 'date and time field "Starts": empty, a text field with the platform\'s date and time picker');
});
