import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { field } from "../support/appFields.mjs";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { checkStyle } from "../../packages/apps/src/server/appStyle.js";
import { textClasses } from "../../packages/apps/src/shared/bodges.js";

// The Builder's guide (building-apps.md) against the save check: its parts list names every part the check knows, its
// "which part for which job" table names the parts for the jobs Builders improvised, and each of its worked examples
// ("Example (…): {screen}") is a screen the save check takes as it is.
const guide = readFileSync(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
const lines = guide.split("\n");

test("the parts list names every part the save check knows", () => {
  const [{ message }] = checkApp({ home: "a", screens: { a: { content: [{ type: "nope" }] } } }, []);
  const known = /Parts: (.+)\.$/u.exec(message)?.[1].replace(/ \([^)]*\)/gu, "").split(", ") ?? [];
  // Every part the save check names (records and the 38 of its catalog), so a list the line above failed to read fails here.
  assert.equal(known.length, 39, message);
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
// Its first six; the new parts' examples, over a table of their own, are appsGuideNewParts.test.js's.
const examples = lines.map((line) => /^ {2}Example \(([^)]+)\): (\{.+\})$/u.exec(line)).filter(Boolean).slice(0, 6);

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

// The save check's refusals of what Builders improvised before a part did it (D-334, bodges.js and pieceMoves.js), against
// the guide: each points to the part, and the guide teaches the part where its job is, so the Builder reaches for it
// first. Each refusal holds the Builder's own changes only, so each is asked of a draft that had none of it.
const TASKS = {
  id: "t_tasks",
  key: "tasks",
  label: "Tasks",
  obsolete: false,
  fields: [
    field("f_tname", "name", "text", { required: true }),
    field("f_status", "status", "choice", { choices: ["To do", "Doing", "Done"] }),
    field("f_due", "due", "date"),
    field("f_left", "left", "number"),
    field("f_client", "client", "link", { target: "t_clients" }),
    field("f_cmail", "client_email", "email"),
    field("f_tdone", "done", "yesno")
  ]
};
const CLIENTS = { id: "t_clients", key: "clients", label: "Clients", obsolete: false, fields: [field("f_cname", "name", "text", { required: true }), field("f_email", "email", "email")] };
const TASK_PIECE = { type: "records", kind: "list", from: "tasks", name: "task", title: "=row.name", open: false, add: false, empty: "No tasks yet." };
const drafted = (main, extra = {}) => checkApp({ home: "main", screens: { main }, ...extra }, [TASKS, CLIENTS], { before: { home: "main", screens: {} } }).map(({ message }) => message);
const statusTo = (value, from) => ({ label: value, do: [{ update: { record: "=row", set: { status: value } } }], showIf: `=row.status == "${from}"` });
const leftBy = (label, sign) => ({ type: "button", label, do: [{ update: { record: "=data.task", set: { left: `=data.task.left ${sign} 1.0` } } }] });
const NOTE = { content: [{ type: "text", value: "Pay by Friday.", class: "note" }] };
const COPY_RULE = {
  key: "copy_email",
  kind: "rule",
  summary: "Copies the client's email.",
  settings: { table: "tasks" },
  code: 'async function main(input) {\n  const client = await records.get("clients", String(input.record.client));\n  return { set: { client_email: client ? client.email : "" } };\n}',
  tests: [{ name: "copies", input: {}, expect: {} }]
};
const BODGES = [
  ["a choice's looks", () => drafted({ content: [TASK_PIECE] }, { formulas: { status_tone: { params: ["status"], formula: '=status == "Done" ? "success" : status == "Doing" ? "warning" : "neutral"' } } }), "give the choice values their looks instead", 'a choice\'s tone, colour and icon are its looks (field_checks\' "looks"), never a named formula mapping its values'],
  ["a date's words", () => drafted({ content: [{ ...TASK_PIECE, supporting: '=row.due < today() ? "Late" : ""' }] }), "use dateWords(<date>)", "a date's words are dateWords(date), never a formula comparing it to today()"],
  ["a date's band", () => drafted({ content: [{ ...TASK_PIECE, groupBy: '=row.due < today() ? "Overdue" : "Later"' }] }), "use dateBand(<date>)", "rows grouped by dateBand(date) come in its bands' order, never bands made by hand against today()"],
  ["a choice's moves", () => drafted({ content: [{ ...TASK_PIECE, kind: "cards", actions: [statusTo("Doing", "To do"), statusTo("Done", "Doing")] }] }), "those are status's moves", "buttons each setting one choice field, shown by its value, are its moves: give the field its moves and let a records piece offer them"],
  ["a dialog's row", () => drafted({ state: { picked: { type: "string" } }, data: { task: { record: "tasks", id: "=state.picked" } }, content: [{ ...TASK_PIECE, kind: "cards", actions: [{ label: "Edit", icon: "edit", do: [{ set: { state: "picked", value: "=row.id" } }, { openDialog: "edit" }] }] }, { type: "dialog", key: "edit", title: "Edit", content: [{ type: "text", value: "=data.task.name" }] }] }), 'open it with its row, { "openDialog": { "key"', 'a dialog opened from a row gets that row, { "openDialog": { "key": "…", "row": "=row" } }, never a screen value holding its id'],
  ["a box's step", () => drafted({ data: { task: { record: "tasks", id: '="t1"' } }, content: [{ type: "row", content: [leftBy("Less", "-"), leftBy("More", "+")] }] }), "a box saving left has both, its − and +", 'a number\'s − and + are a saving box\'s "step", never two buttons adding and taking away'],
  ["a toggle pair", () => drafted({ content: [{ ...TASK_PIECE, kind: "cards", actions: [["Mark done", "=!row.done", true], ["Mark not done", "=row.done", false]].map(([label, showIf, done]) => ({ label, icon: "done", do: [{ update: { record: "=row", set: { done } } }], showIf })) }] }), "a pair shown by opposite showIfs is one control", "A pair shown by opposite showIfs is one control: two buttons, or two chips, of one part"],
  ["a callout", () => checkStyle(".x-note { padding: 8px; background: rgba(var(--v-theme-primary), 0.06); }", { rails: true, texts: textClasses({ screens: { main: NOTE } }) }).errors.map(({ message }) => message), "a callout is that box", "a box round words is a callout, never a style giving a text padding, a background or a border"],
  ["a lookup", () => createScriptChecks({ pool: null, ready: null }).checkScript(COPY_RULE, [TASKS, CLIENTS], { refuseBodges: true }).errors.map(({ message }) => message), "make client_email a lookup instead", "a field of a linked record is a lookup (field_add with link and field), never a rule copying it"]
];

for (const [name, refusalsOf, says, taught] of BODGES) {
  test(`the guide teaches the part the save check points to for ${name}`, () => {
    const refusals = refusalsOf();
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

// What five apps a Builder made got wrong (22 Dec 2026): money formatted by hand where its plain value shows it, and a
// second field beside a shared table's own doing its job.
test("the guide says money shows as money by itself in a focus value and a supporting line, never formatMoney there", () => {
  const types = lines.find((line) => line.startsWith("- New tables: table_create")) ?? "";
  assert.match(types, /a focus value and a supporting line too \("focus": \{ "value": "=row\.total" \}, "supporting": "=row\.amount"\)/u);
  assert.match(types, /never formatMoney by hand in a focus value or a supporting line where the plain value shows it/u);
});

test("the guide says a shared table's own fields do their jobs, never a second field doing the same job", () => {
  const shared = lines.find((line) => line.startsWith("- Build on the shared tables")) ?? "";
  assert.match(shared, /use them \(deals' own "stage", given the choices and moves you need with field_checks; a contact's own email and phone\), never a second field doing the same job/u);
});

test("the guide says a row's script refuses by throwing, never by a notify", () => {
  assert.match(guide, /a refusal throws in the person's own words/u);
});

// Four places the guide said what the save check doesn't do (22 Dec 2026): a record piece's actions asking first, a
// multiple select's list read with split, a records piece's chip and a free list's, and the field types a filter and a
// roll-up take. Since D-334 a record piece's actions ask and offer Undo, a filter takes a person, yes/no or tags field,
// and a roll-up adds up a calculated amount.
test("the guide says what the save check does about record actions, chips, filters and roll-ups", () => {
  assert.doesNotMatch(guide, /A record's actions in the top bar always take "confirm"/u);
  assert.match(guide, /A record piece's own "actions" and a card's take "confirm" and "undo" as a button does/u);
  assert.match(guide, /Chips keep this comma-joined text; a multiple select keeps a list instead/u);
  assert.match(guide, /on a records piece of kind list \(a free list part puts the same under "trailing": \{ "chip" \}\)/u);
  assert.match(guide, /a person field one "Mine" chip; a yes\/no field one chip named by it \(a date or calculated field is refused\)/u);
  assert.match(guide, /a number or money field, stored or calculated with \+ - \* \/ over number fields \(a line's "=quantity \* price"; any other calculated one is refused\)/u);
});

// Looking before done (D-334): the Builder can see a screen's picture through app_try's look, so its guide's "Trying a
// draft" has it look at each main screen before it says an app is done, fix what the look finds with parts and their
// settings (never the app's CSS) and tell the person what the look saw.
const trying = guide.slice(guide.indexOf("Trying a draft (app_try):"), guide.indexOf("\n\n", guide.indexOf("Trying a draft (app_try):")));
const lookLine = trying.split("\n").find((line) => line.includes('"look": true')) ?? "";

test("before saying an app is done, the guide has the Builder look at each main screen with app_try's look", () => {
  assert.match(lookLine, /^- Before saying an app is done, look at each main screen: app_try with "look": true /u);
});

test("the guide has what a look finds fixed with parts and their settings, never with the app's CSS", () => {
  assert.match(lookLine, /Fix what it finds with parts and their settings .+, never with "style" \(the app's CSS\), then look again\./u);
});

test("the guide has the Builder tell the person what the look saw", () => {
  assert.match(lookLine, /Tell the person what the look saw, never what you meant to make\./u);
});
