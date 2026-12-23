import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { copiedLinkField, textClasses } from "../../packages/apps/src/shared/bodges.js";
import { checkStyle } from "../../packages/apps/src/server/appStyle.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { field } from "../support/appFields.mjs";

// The save check's refusals of what Builders improvised before the apps had a part for it (D-334): each points to the
// part or setting in its own words. They hold the Builder's own changes only (a screen, a named formula, the style or a
// script it saves), so a stored app or a template that still has the older shape loads and saves as it did.
const tables = [
  {
    id: "t_tasks",
    key: "tasks",
    label: "Tasks",
    obsolete: false,
    fields: [
      field("f_name", "name", "text", { required: true }),
      // A choice field stored before looks and moves: no `looks` or `moves` option at all.
      field("f_status", "status", "choice", { choices: ["To do", "Doing", "Done"] }),
      field("f_due", "due", "date"),
      field("f_left", "left", "number"),
      field("f_client", "client", "link", { target: "t_clients" }),
      field("f_email", "client_email", "email"),
      field("f_done", "done", "yesno")
    ]
  },
  { id: "t_clients", key: "clients", label: "Clients", obsolete: false, fields: [field("f_cname", "name", "text", { required: true }), field("f_cmail", "email", "email")] }
];
const PIECE = { type: "records", kind: "list", from: "tasks", name: "task", title: "=row.name", open: false, add: false, empty: "No tasks yet." };
const LIST = { content: [PIECE] };
const app = (main = LIST, extra = {}) => ({ home: "main", navigation: { items: [{ screen: "main", label: "Tasks", icon: "check" }] }, screens: { main }, ...extra });
const messages = (definition, options) => checkApp(definition, tables, options).map((error) => `${error.path}: ${error.message}`);
/** As the Builder saves it (its draft had none of it), as the draft had it already, and as a stored app loads. */
const builder = (definition) => messages(definition, { before: { home: "main", screens: {} } });
const unchanged = (definition) => messages(definition, { before: structuredClone(definition) });
const stored = (definition) => messages(definition);
const listWith = (row) => ({ ...LIST, content: [{ ...LIST.content[0], ...row }] });

// A named formula mapping a choice field's values to tones, colours or icons.
const TONE = { status_tone: { params: ["status"], formula: '=status == "Done" ? "success" : status == "Doing" ? "warning" : "neutral"' } };
const TONE_WORDS = 'formulas.status_tone: maps status\'s values to tones by hand: give the choice values their looks instead, with field_checks\' "looks" on tasks\' status ({ "Done": { "tone": "success", "icon": "done" } }), which its chips, avatars, board columns and filter chips take with no formula.';

test("a named formula mapping a choice field's values to tones is refused, pointing to the values' looks", () => {
  assert.deepEqual(builder(app(LIST, { formulas: TONE })), [TONE_WORDS]);
});

test("a named formula of a choice field's values that gives words, or one stored before looks, is not refused", () => {
  const words = { status_words: { params: ["status"], formula: '=status == "Done" ? "All done" : status == "Doing" ? "Under way" : "Not started"' } };
  assert.deepEqual(builder(app(LIST, { formulas: words })), []);
  assert.deepEqual(unchanged(app(LIST, { formulas: TONE })), []);
  assert.deepEqual(stored(app(LIST, { formulas: TONE })), []);
});

// A date's words or band worked out against today() by hand.
const DUE_WORDS = '=row.due == today() ? "Today" : row.due < today() ? "Late" : ""';
const WORDS = 'works out a date\'s words against today() by hand: use dateWords(<date>), which says "Today", "Tomorrow", "Yesterday", "In 5 days", "3 days late" or "on 16 Mar", counting from the home\'s today.';
const BAND = 'sorts dates into bands against today() by hand: use dateBand(<date>), which is "Overdue", "Today", "This week", "Later" or "No date", and a groupBy of it heads the rows in the bands\' order.';

test("a row's due words worked out against today() are refused, pointing to dateWords", () => {
  assert.deepEqual(builder(app(listWith({ supporting: DUE_WORDS }))), [`screens.main.content[0].supporting: ${WORDS}`]);
});

test("a named formula of a date's words against today() is refused, pointing to dateWords", () => {
  const formulas = { due_words: { params: ["due"], formula: '=due == today() ? "Today" : due < today() ? "Late" : ""' } };
  assert.deepEqual(builder(app(LIST, { formulas })), [`formulas.due_words: ${WORDS}`]);
});

test("rows grouped by bands made by hand against today() are refused, pointing to dateBand", () => {
  const groupBy = '=row.due < today() ? "Overdue" : row.due == today() ? "Today" : "Later"';
  assert.deepEqual(builder(app(listWith({ groupBy }))), [`screens.main.content[0].groupBy: ${BAND}`]);
});

test("dateWords, dateBand, a tone against today() and an older screen's own words are not refused", () => {
  assert.deepEqual(builder(app(listWith({ supporting: "=dateWords(row.due)", groupBy: "=dateBand(row.due)" }))), []);
  assert.deepEqual(builder(app(listWith({ kind: "cards", chip: { value: "=dateWords(row.due)", tone: '=row.due < today() ? "danger" : "neutral"' } }))), []);
  assert.deepEqual(unchanged(app(listWith({ supporting: DUE_WORDS }))), []);
  assert.deepEqual(stored(app(listWith({ supporting: DUE_WORDS }))), []);
});

// A filter's own words compared ("overdue", picked by a filter chip) are what a screen value holds, never words a person
// reads: a where keeping the overdue rows against today() writes none (the invoicing eval's Builder was refused it).
test("a list's filter against today() picked by its screen value's words is not refused", () => {
  const state = { show: { type: "string", default: "all" } };
  const where = '=state.show == "all" || (state.show == "overdue" && status != "Done" && due < today())';
  assert.deepEqual(builder(app({ state, content: [{ ...PIECE, where }] })), []);
  const supporting = '=state.show == "late" ? (row.due < today() ? "Late" : "") : ""';
  assert.deepEqual(builder(app({ state, content: [{ ...PIECE, supporting }] })), [`screens.main.content[0].supporting: ${WORDS}`],
    "words written out beside a comparison are still refused");
});

// Buttons each setting one choice field without moves, each shown by its value: the field's moves written out by hand.
const statusTo = (value, from) => ({ label: value, do: [{ update: { record: "=row", set: { status: value } } }], showIf: `=row.status == "${from}"` });
const PAIR = listWith({ kind: "cards", actions: [statusTo("Doing", "To do"), statusTo("Done", "Doing")] });

test("buttons setting a choice field without moves, each shown by its value, are refused, pointing to the field's moves", () => {
  assert.deepEqual(builder(app(PAIR)), [
    'screens.main.content[0].actions: sets status to Doing and Done button by button, each shown by status\'s value: those are status\'s moves. Give status its moves with field_checks ("moves": { "To do": ["Doing"], "Doing": ["Done"] }), then let a records piece offer them, with "moves": "status", never buttons with showIf.'
  ]);
});

test("buttons setting a choice field shown on every row, or an older screen's pair, are not refused", () => {
  const always = (value) => ({ label: value, do: [{ update: { record: "=row", set: { status: value } } }] });
  assert.deepEqual(builder(app(listWith({ kind: "cards", actions: [always("Doing"), always("Done")] }))), []);
  assert.deepEqual(unchanged(app(PAIR)), []);
  assert.deepEqual(stored(app(PAIR)), []);
});

// A toggle written as a pair: two buttons, or two chips, of one part shown by opposite showIfs over one value.
const setDone = (value) => [{ update: { record: "=row", set: { done: value } } }];
const TOGGLE = listWith({ kind: "cards", actions: [{ label: "Mark done", icon: "done", do: setDone(true), showIf: "=!row.done" }, { label: "Mark not done", icon: "undo", do: setDone(false), showIf: "=row.done" }] });
const lesson = (content) => app(LIST, { screens: { main: LIST, item: { params: { id: { type: "string" } }, parent: "main", title: "=data.task.name", data: { task: { record: "tasks", id: "=params.id" } }, content } } });
const CHIPS = lesson([{ type: "chip", value: "Done", tone: "success", showIf: "=data.task.done == true" }, { type: "chip", value: "Not done yet", showIf: "=data.task.done != true" }]);

const ROW_TOGGLE = 'shows "Mark done" and "Mark not done" by opposite showIfs over row.done: a pair shown by opposite showIfs is one control. Tick it with the row\'s leading checkbox (a list piece\'s "tick", a list part\'s "leading": { "checkbox": { "checked": "=row.done", "do": [steps], "undo": [steps] } }) or turn it on and off with its switch, never two buttons.';

test("a card's two buttons shown by opposite showIfs are refused, pointing to the row's checkbox or switch", () => {
  assert.deepEqual(builder(app(TOGGLE)), [`screens.main.content[0].actions: ${ROW_TOGGLE}`]);
});

test("a record page's two actions shown by opposite showIfs are refused, pointing to its form's yes/no", () => {
  const action = (label, showIf) => ({ label, icon: "done", do: setDone(label === "Mark done"), showIf });
  const page = lesson([{ type: "record", from: "tasks", name: "task", title: "=row.name", actions: [action("Mark done", "=row.done == false"), action("Mark not done", "=row.done != false")] }]);
  assert.deepEqual(builder(page), [
    'screens.item.content[0].actions: shows "Mark done" and "Mark not done" by opposite showIfs over row.done: a pair shown by opposite showIfs is one control. Let the record\'s form keep it, a yes/no field it shows as a checkbox, never two actions.'
  ]);
});

test("two buttons over an empty value's == \"\" and != \"\" are refused as one control", () => {
  const due = (label, showIf) => ({ type: "button", label, do: [{ update: { record: "=data.task", set: { due: label === "Due today" ? "=today()" : "" } } }], showIf });
  assert.deepEqual(builder(lesson([due("Due today", '=data.task.due == ""'), due("No due date", '=data.task.due != ""')])), [
    'screens.item.content: shows "Due today" and "No due date" by opposite showIfs over data.task.due: a pair shown by opposite showIfs is one control. Make it one button whose label is a formula, { "label": "=data.task.due != \\"\\" ? \\"No due date\\" : \\"Due today\\"", "do": [{ "if": { "when": "=data.task.due != \\"\\"", "then": [the steps of "No due date"], "else": [the steps of "Due today"] } }] }, or leave it to its record\'s form, where a yes/no field is a checkbox, never two buttons.'
  ]);
});

test("a list row's two menu items shown by opposite showIfs are refused, pointing to the row's leading checkbox", () => {
  const steps = [{ runScript: { script: "set_done", input: { id: "=row.id" } } }];
  const item = (label, showIf) => ({ label, icon: "done", do: steps, showIf });
  const rows = { data: { lessons: { script: "lessons_left" } }, content: [{ type: "list", rows: "=data.lessons", title: "=row.name", empty: "No lessons.", trailing: { menu: [item("Mark done", "=!row.done"), item("Mark not done", "=row.done")] } }] };
  assert.deepEqual(builder(app(rows)), [`screens.main.content[0].trailing.menu: ${ROW_TOGGLE}`]);
});

test("two chips shown by == true and != true are refused, pointing to one chip whose value is a formula", () => {
  assert.deepEqual(builder(CHIPS), [
    'screens.item.content: shows "Done" and "Not done yet" by opposite showIfs over data.task.done: a pair shown by opposite showIfs is one control. Show one chip whose value is a formula, { "type": "chip", "value": "=data.task.done == true ? \\"Done\\" : \\"Not done yet\\"" }, its "tone" a formula too, never two chips.'
  ]);
});

test("a record page's two chips shown by opposite showIfs are refused as one chip", () => {
  const page = lesson([{ type: "record", from: "tasks", name: "task", title: "=row.name", chips: [{ value: "Done", showIf: "=row.done" }, { value: "Not done yet", showIf: "=!row.done" }] }]);
  assert.deepEqual(builder(page), [
    'screens.item.content[0].chips: shows "Done" and "Not done yet" by opposite showIfs over row.done: a pair shown by opposite showIfs is one control. Show one chip whose value is a formula, { "value": "=row.done ? \\"Done\\" : \\"Not done yet\\"" }, its "tone" a formula too, never two chips.'
  ]);
});

test("a row's Start and Finish, shown by opposite showIfs but each setting its own field, are not refused", () => {
  const stamp = (label, key, showIf) => ({ label, icon: "done", do: [{ update: { record: "=row", set: { [key]: "=today()" } } }], showIf });
  assert.deepEqual(builder(app(listWith({ kind: "cards", actions: [stamp("Start", "due", '=row.due == ""'), stamp("Finish", "left", '=row.due != ""')] }))), []);
});

test("one button whose label is a formula, buttons shown by a choice's value, or an older screen's pair, are not refused", () => {
  const done = (value) => [{ update: { record: "=data.task", set: { done: value } } }];
  const one = { type: "button", label: '=data.task.done ? "Mark not done" : "Mark done"', do: [{ if: { when: "=data.task.done", then: done(false), else: done(true) } }] };
  assert.deepEqual(builder(lesson([one])), []);
  const byStatus = (label, showIf) => ({ type: "chip", value: label, showIf });
  assert.deepEqual(builder(lesson([byStatus("Finished", '=data.task.status == "Done"'), byStatus("Open", '=data.task.status != "Done"')])), []);
  assert.deepEqual(unchanged(app(TOGGLE)), []);
  assert.deepEqual(stored(CHIPS), []);
});

// A screen value holding a row's id only for a dialog.
const DIALOG = { type: "dialog", key: "edit", title: "Edit task", content: [{ type: "text", value: "=data.picked.name" }] };
const held = (steps) => ({
  state: { picked_id: { type: "string" } },
  data: { picked: { record: "tasks", id: "=state.picked_id" } },
  content: [{ ...PIECE, kind: "cards", actions: [{ label: "Edit", icon: "edit", do: steps }] }, DIALOG]
});
const HELD = held([{ set: { state: "picked_id", value: "=row.id" } }, { openDialog: "edit" }]);

test("a screen value set to a row's id to open a dialog is refused, pointing to openDialog with its row", () => {
  assert.deepEqual(builder(app(HELD)), [
    'screens.main.content[0].actions[0].do[0]: holds the row\'s id in state.picked_id to open the dialog "edit": open it with its row, { "openDialog": { "key": "edit", "row": "=row" } }, and the dialog\'s parts read row, never a screen value.'
  ]);
});

test("a dialog opened with its row, or an older screen holding the id, is not refused", () => {
  const withRow = { content: [{ ...PIECE, kind: "cards", actions: [{ label: "Edit", icon: "edit", do: [{ openDialog: { key: "edit", row: "=row" } }] }] }, { ...DIALOG, content: [{ type: "text", value: "=row.name" }] }] };
  assert.deepEqual(builder(app(withRow)), []);
  assert.deepEqual(unchanged(app(HELD)), []);
  assert.deepEqual(stored(app(HELD)), []);
});

// A stepper of two buttons adding and taking away a fixed amount.
const moved = (label, sign) => ({ type: "button", label, do: [{ update: { record: "=data.task", set: { left: `=data.task.left ${sign} 5.0` } } }] });
const ITEM = { params: { id: { type: "string" } }, parent: "main", title: "=data.task.name", data: { task: { record: "tasks", id: "=params.id" } } };
const STEPPER = { ...ITEM, content: [{ type: "row", content: [moved("Less", "-"), moved("More", "+")] }] };

test("two buttons adding and taking away a fixed amount are refused, pointing to a saving box's step", () => {
  assert.deepEqual(builder(app(LIST, { screens: { main: LIST, item: STEPPER } })), [
    'screens.item.content[0].content: adds 5 to left and takes 5 away with two buttons: a box saving left has both, its − and +, with "step": 5: { "type": "input", "label": "left", "inputType": "number", "value": "=data.task.left", "step": 5, "onSave": [{ "update": { "record": "=data.task", "set": { "left": "=input.value" } } }] }.'
  ]);
});

test("a saving box's step, one button adding, or an older screen's two buttons, are not refused", () => {
  const box = { type: "input", label: "Left", inputType: "number", value: "=data.task.left", step: 5, onSave: [{ update: { record: "=data.task", set: { left: "=input.value" } } }] };
  assert.deepEqual(builder(app(LIST, { screens: { main: LIST, item: { ...ITEM, content: [box] } } })), []);
  assert.deepEqual(builder(app(LIST, { screens: { main: LIST, item: { ...ITEM, content: [moved("More", "+")] } } })), []);
  const older = app(LIST, { screens: { main: LIST, item: STEPPER } });
  assert.deepEqual(unchanged(older), []);
  assert.deepEqual(stored(older), []);
});

// A style putting a box round a text part's words: what a callout is.
const NOTE = { ...LIST, content: [{ type: "text", value: "Pay by Friday.", class: "note" }, ...LIST.content] };
const BOXED = ".x-note { padding: 12px; background: rgba(var(--v-theme-primary), 0.06); border-radius: 12px; margin-top: 8px; }";
const styled = (css, definition) => checkStyle(css, { rails: true, texts: textClasses(definition) }).errors.map((error) => `${error.path}: ${error.message}`);

test("a style putting padding and a background round a text is refused, pointing to a callout", () => {
  assert.deepEqual(styled(BOXED, app(NOTE)), [
    'style (line 1): ".x-note" puts a box round a text (padding, background, border-radius, margin-top): a callout is that box, tinted from the theme in light and dark, { "type": "callout", "tone": "primary", "icon": "idea", "value": "…" }: leave the text\'s box out.'
  ]);
});

test("a text's own colour or spacing alone, and a style checked with no text classes (unchanged), are not refused", () => {
  assert.deepEqual(styled(".x-note { color: rgb(var(--v-theme-primary)); margin-top: 8px; }", app(NOTE)), []);
  assert.deepEqual(checkStyle(BOXED, { rails: true }).errors, []);
});

// A rule script copying a field of the record a link points to into this one: what a lookup is.
const COPY = {
  key: "copy_client_email",
  kind: "rule",
  summary: "Keeps a task's client email.",
  settings: { table: "tasks", on: ["create", "update"] },
  code: 'async function main(input) {\n  const task = input.record || {};\n  if (!task.client) return {};\n  const client = await records.get("clients", String(task.client));\n  return { set: { client_email: client ? client.email : "" } };\n}',
  tests: [{ name: "copies", input: {}, expect: {} }]
};
const LOOKUP = 'copies clients\' email into client_email from the record client links to: make client_email a lookup instead, field_add { "type": "lookup", "link": "client", "field": "email" }, always the linked record\'s value now, never a copy a rule keeps.';

test("a rule copying a linked record's field into this one is refused, pointing to a lookup", () => {
  assert.equal(copiedLinkField(COPY, tables), LOOKUP);
  const { checkScript } = createScriptChecks({ pool: null, ready: null });
  assert.deepEqual(checkScript(COPY, tables, { refuseBodges: true }).errors, [{ path: "code", message: LOOKUP }]);
});

test("a rule reading a linked record to check it, or one saved from a template, is not refused", () => {
  const checks = { ...COPY, code: 'async function main(input) {\n  const client = await records.get("clients", String(input.record.client));\n  return client ? {} : { refuse: "Pick a client." };\n}' };
  assert.equal(copiedLinkField(checks, tables), null);
  const { checkScript } = createScriptChecks({ pool: null, ready: null });
  assert.deepEqual(checkScript(COPY, tables).errors, []);
});
