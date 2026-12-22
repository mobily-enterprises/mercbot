import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { field } from "../support/appFields.mjs";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";

// The Builder's guide (building-apps.md) against the save check: its parts list names every part the check knows, its
// "which part for which job" table names the parts for the jobs Builders improvised, and each of its worked examples
// ("Example (…): {screen}") is a screen the save check takes as it is.
const guide = readFileSync(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
const lines = guide.split("\n");

test("the parts list names every part the save check knows", () => {
  const [{ message }] = checkApp({ home: "a", screens: { a: { content: [{ type: "nope" }] } } }, []);
  const known = /Parts: (.+)\.$/u.exec(message)?.[1].replace(/ \([^)]*\)/gu, "").split(", ") ?? [];
  assert.ok(known.length > 20, message);
  const parts = lines.find((line) => line.startsWith("- Parts ("));
  assert.deepEqual(known.filter((name) => !new RegExp(`(?:^|[\\s(:,])${name}(?:[\\s(,:.]|$)`, "u").test(parts)), []);
});

test("the job table names the part for each job Builders improvised", () => {
  const table = lines.filter((line) => line.startsWith("| "));
  const partFor = (job) => table.find((line) => line.startsWith(`| ${job}`));
  assert.match(partFor("Turn something on or off") ?? "", /switch/u);
  assert.match(partFor("Set one stored value") ?? "", /"onSave".+"step"/u);
  assert.match(partFor("Choose one of 2–5 on a screen") ?? "", /segmented/u);
  assert.match(partFor("A figure's label or a caption") ?? "", /"small"/u);
  assert.match(partFor("A dialog's own buttons") ?? "", /Done/u);
});

test("the guide no longer teaches a heading's tonal tile or a card's +10% buttons", () => {
  assert.doesNotMatch(guide, /tonal tile/u);
  assert.doesNotMatch(guide, /\+10%/u);
});

const tables = [
  { id: "t_rem", key: "reminders", label: "Reminders", obsolete: false, fields: [field("f_rname", "name", "text", { required: true }), field("f_when", "when", "text"), field("f_on", "on", "yesno")] },
  { id: "t_pan", key: "pantry", label: "Pantry", obsolete: false, fields: [field("f_pname", "name", "text", { required: true }), field("f_left", "left", "number")] },
  { id: "t_exp", key: "expenses", label: "Expenses", obsolete: false, fields: [field("f_what", "what", "text", { required: true }), field("f_cat", "category", "text"), field("f_amt", "amount", "money"), field("f_day", "day", "date")] }
];
const examples = lines.map((line) => /^ {2}Example \(([^)]+)\): (\{.+\})$/u.exec(line)).filter(Boolean);

test("the guide has six worked examples", () => {
  assert.deepEqual(examples.map(([, name]) => name), ["a list of switches", "a list of switches over a script's rows", "setting a value", "a figure and its label", "picking a view", "a dialog without a form"]);
});

for (const [, name, screen] of examples) {
  test(`its example of ${name} passes the save check`, () => {
    const parsed = JSON.parse(screen);
    const definition = { home: "main", screens: { main: { content: [{ type: "text", value: "Start" }] }, example: { parent: "main", ...parsed } } };
    assert.deepEqual(checkApp(definition, tables), []);
  });
}

// The save check's refusals for a row's switch, checkbox and chip and a records piece's switch, against the guide: each rule
// a refusal states is taught in the guide where the part is, so the Builder learns it there, never from a refusal. A
// refusal's words changing fails its rule here, so the guide is read again with it.
const DEVICES = {
  id: "t_dev",
  key: "devices",
  label: "Devices",
  obsolete: false,
  fields: [field("f_dname", "name", "text", { required: true }), field("f_use", "in_use", "yesno"), field("f_idle", "idle", "yesno", { formula: "!in_use" })]
};
const STEP = [{ runScript: { script: "set_in_use", input: { id: "=row.id" } } }];
const SWITCH = { checked: "=row.in_use", label: "In use", do: STEP, undo: STEP };
const scriptList = (row) => ({ data: { devices: { script: "devices_usage" } }, content: [{ type: "list", rows: "=data.devices", title: "=row.name", empty: "No devices yet.", ...row }] });
const piece = (settings) => ({ content: [{ type: "records", kind: "list", from: "devices", name: "device", title: "=row.name", empty: "No devices yet.", ...settings }] });
const RULES = [
  ["a switch's settings", scriptList({ trailing: { switch: { ...SWITCH, name: "Use" } } }), "a switch has only checked, label, do and undo.", '"trailing": { "switch": { "checked": "=row.in_use", "label": "In use", "do": [steps], "undo": [steps] } }, only those four'],
  ["a switch's shape", scriptList({ trailing: { switch: true } }), "(label optional)", "label is optional"],
  ["a switch's checked", scriptList({ trailing: { switch: { ...SWITCH, checked: "in_use" } } }), "is a formula of the row saying whether it's on", "checked is a formula of the row saying it's on"],
  ["a switch's label", scriptList({ trailing: { switch: { ...SWITCH, label: "=row.name" } } }), "in plain words, 1 to 40 characters", "label is optional plain words naming what it turns on (1 to 40 characters, never a formula)"],
  ["a switch's do", scriptList({ trailing: { switch: { ...SWITCH, do: [] } } }), "needs at least one step, run on the item's row, flipping it.", "do and undo are both needed"],
  ["a switch's undo", scriptList({ trailing: { switch: { ...SWITCH, undo: undefined } } }), "needs at least one step, run on the item's row, putting the flip back", "do and undo are both needed"],
  ["a switch's steps", scriptList({ trailing: { switch: true } }), "the steps read the row to know which way", "both read the row to know which way it flips"],
  ["a checkbox's settings", scriptList({ leading: { checkbox: { checked: "=row.done", label: "Done", do: STEP } } }), "a checkbox has only checked, do and undo.", '"leading": { "checkbox": { "checked": "=row.done", "do": [steps], "undo": [steps] } } and has only those three'],
  ["a checkbox's checked", scriptList({ leading: { checkbox: { checked: true, do: STEP } } }), "is a formula of the row saying whether it's ticked", "checked a formula of the row saying it's ticked"],
  ["a checkbox's do", scriptList({ leading: { checkbox: { checked: "=row.done" } } }), "needs at least one step, run on the item's row, ticking it.", "do what ticking runs (needed)"],
  ["a checkbox at the row's end", scriptList({ trailing: { checkbox: { checked: "=row.done", do: STEP } } }), "put it in leading.", 'it always leads, never in "trailing"'],
  ["a chip on the list", scriptList({ chip: { value: "=row.name" } }), '"chip" isn\'t a setting of list.', 'a row\'s chip is always under trailing, never "chip" on the list'],
  ["a chip's tone", scriptList({ trailing: { chip: { value: "=row.name", tone: "loud" } } }), "is one of success, neutral, warning, danger, primary, red", "tone one of success, neutral, warning, danger, primary or a named colour, or a formula of the row giving one"],
  ["a row's end", scriptList({ trailing: { chip: { value: "=row.name" }, switch: SWITCH } }), '{ "text": "=row.amount" }, { "chip":', "A row's end holds one of these: text, chip, button, menu or switch."],
  ["a records piece's switch over a script's rows", piece({ rows: { script: "devices_usage" }, switch: "in_use" }), 'show them with a list part whose { "trailing": { "switch": … } } flips each with a script', 'never over a script\'s "rows": for those, a list part\'s "trailing": { "switch" } whose do and undo run a script'],
  ["a records piece's switch on a calculated field", piece({ switch: "idle" }), "is worked out by its formula, so a switch can't flip it", "never a calculated field"],
  ["a records piece's switch on another field", piece({ switch: "name" }), "is the yes/no field the row's switch turns on and off", '"switch" a stored yes/no field each row\'s switch turns on and off'],
  ["a saving box's step", { content: [{ type: "input", label: "Left", inputType: "text", step: 10, value: "=40", onSave: [{ notify: "=input.value" }] }] }, "a number above 0, on a box saving a number or money", "step, on such a number or money box: a number above 0"],
  ["a records piece's switch beside a chip", piece({ switch: "in_use", chip: "=row.name" }), "a row's end holds one thing", 'never beside a "chip", as a row\'s end holds one thing']
];

for (const [name, screen, says, taught] of RULES) {
  test(`the guide teaches the rule the save check states for ${name}`, () => {
    const refusals = checkApp({ home: "main", screens: { main: screen } }, [DEVICES]).map(({ message }) => message);
    assert.ok(refusals.some((message) => message.includes(says)), `the save check no longer says "${says}": ${JSON.stringify(refusals)}`);
    assert.ok(guide.includes(taught), `the guide doesn't teach "${taught}"`);
  });
}

// What a Builder redoing an app had to learn elsewhere (22 Dec 2026): what a switch's script promises, that a row's end
// holds one control, that app_try presses a box's − and +, and how to rename a script.
test("the guide says what a row's script promises, one control a row's end, the step's presses and renaming a script", () => {
  const table = lines.filter((line) => line.startsWith("| "));
  assert.match(guide, /sets the state it is given, never flips it, so running it twice is safe/u);
  assert.match(table.find((line) => line.startsWith("| Turn something on or off")) ?? "", /a row's end holds one control/u);
  assert.match(guide, /app_try presses them as "<label> −" and "<label> \+"/u);
  assert.match(guide, /script_rename \{ app, key, to \}/u);
});

// The guide's script to copy for a row's switch ("Script (…): {script}"): it passes the save check of scripts and every
// test of its own, run in the script sandbox as a save runs them, so what the guide shows a Builder works as written.
const scripts = lines.map((line) => /^ {2}Script \(([^)]+)\): (\{.+\})$/u.exec(line)).filter(Boolean);
const DEVICES_TABLE = { id: "t_dev", key: "devices", label: "Devices", obsolete: false, fields: [field("f_dname", "name", "text", { required: true }), field("f_on", "in_use", "yesno")] };

test("the guide has a script to copy for a row's switch, which passes its own tests", async (context) => {
  assert.deepEqual(scripts.map(([, name]) => name), ["the switch's action in the example above"]);
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  const { checkScript, runTests } = createScriptChecks({ pool, ready: null });
  const script = JSON.parse(scripts[0][2]);
  assert.deepEqual(checkScript(script, [DEVICES_TABLE]).errors, []);
  assert.deepEqual((await runTests(script, [DEVICES_TABLE])).filter((result) => !result.passed), []);
});

test("the guide says money shows in the home's currency by itself, so a Builder never writes a sign or a code", () => {
  const types = lines.find((line) => line.startsWith("- New tables: table_create")) ?? "";
  assert.match(types, /in the home's currency by itself \(BotApp Center → Look\)/u);
  assert.match(types, /never put a currency sign or code in a label, a formula or a suffix/u);
});

test("the guide says a row's script refuses by throwing, never by a notify", () => {
  assert.match(guide, /a refusal throws in the person's own words/u);
});

// Four places the guide said what the save check doesn't do (22 Dec 2026): a record piece's actions asking first, a
// multiple select's list read with split, a records piece's chip and a free list's, and the field types a filter and a
// roll-up take.
test("the guide says what the save check does about record actions, chips, filters and roll-ups", () => {
  assert.doesNotMatch(guide, /A record's actions in the top bar always take "confirm"/u);
  assert.match(guide, /A record piece's own "actions" can't ask first/u);
  assert.match(guide, /Chips keep this comma-joined text; a multiple select keeps a list instead/u);
  assert.match(guide, /on a records piece of kind list \(a free list part puts the same under "trailing": \{ "chip" \}\)/u);
  assert.match(guide, /a person, yes\/no, date or tags field is refused/u);
  assert.match(guide, /a stored number or money field \(a calculated one is refused\)/u);
});
