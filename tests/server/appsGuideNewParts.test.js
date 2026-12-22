import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { splitChoices } from "../../packages/apps/src/shared/choiceLooks.js";
import { cleanMoves, stampsByIds } from "../../packages/apps/src/shared/choiceMoves.js";
import { cleanNoOverlap } from "../../packages/apps/src/shared/noOverlap.js";
import { repeatByIds } from "../../packages/apps/src/shared/repeats.js";
import { cleanTableChecks } from "../../packages/apps/src/shared/tableChecks.js";
import { uniqueTogetherByIds } from "../../packages/apps/src/shared/uniqueTogether.js";
import { fieldChecks } from "../../packages/apps/src/server/registry.js";
import { buildBuilderTools } from "../../packages/bots/src/server/builderTools.js";
import { field } from "../support/appFields.mjs";

// The Builder's guide (building-apps.md) for the parts and settings of D-334: each is taught where its job is, has its
// row in the "which part for which job" table, and has a worked example the save check takes as it is: a screen
// ("Example (…): {screen}") passes checkApp as the Builder's own new draft, and a table or field ("Table (…)",
// "Field (…)") passes table_create's or field_add's input and the checks the registry runs on it before storing.
// A refusal of these parts names a rule the guide teaches in the same words, so the Builder learns it there first.
const guide = readFileSync(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
const lines = guide.split("\n");
const worked = (kind) => lines.map((line) => new RegExp(`^ {2}${kind} \\(([^)]+)\\): (\\{.+\\})$`, "u").exec(line)).filter(Boolean);
const OLDER = ["a list of switches", "a list of switches over a script's rows", "setting a value", "a figure and its label", "picking a view", "a dialog without a form"];
const screens = worked("Example").filter(([, name]) => !OLDER.includes(name));

const LOOKS = { "To do": { tone: "neutral" }, Doing: { tone: "warning", icon: "clock" }, Done: { tone: "success", icon: "check" } };
const MOVES = { "": ["To do"], "To do": ["Doing"], Doing: ["Done", "To do"] };
const tasks = (status) => ({
  id: "t_task",
  key: "tasks",
  label: "Tasks",
  obsolete: false,
  fields: [
    field("f_name", "name", "text", { required: true }), status, field("f_due", "due", "date"), field("f_done", "done", "yesno"),
    field("f_owner", "owner", "person"), field("f_pos", "position", "number"), field("f_notes", "notes", "longtext"),
    field("f_start", "started", "datetime"), field("f_stop", "stopped", "datetime"), field("f_phone", "phone", "phone")
  ]
});
const TASKS = tasks(field("f_status", "status", "choice", { choices: ["To do", "Doing", "Done"], looks: LOOKS, moves: MOVES }));
const asDraft = (screen) => ({ home: "main", screens: { main: { content: [{ type: "text", value: "Start" }] }, example: { parent: "main", ...JSON.parse(screen) } } });

test("the guide has a worked screen for each new part", () => {
  assert.deepEqual(screens.map(([, name]) => name), [
    "a status in its choice's look", "a status's moves", "when things are due", "a row's status icon", "cards with a status chip",
    "a part for owners and admins", "a date box", "a form of its own fields", "a list in its own order", "picking several rows",
    "narrowing and sorting", "words without CSS", "a dialog that sees its row", "a record's actions that ask and undo", "a timer",
    "text, copy and share"
  ]);
});

for (const [, name, screen] of screens) {
  test(`its example of ${name} passes the save check of a Builder's new draft`, () => {
    assert.deepEqual(checkApp(asDraft(screen), [TASKS], { before: null }), []);
  });
}

test("its status chip draws as before on a choice field saved before looks and moves", () => {
  const older = tasks(field("f_status", "status", "choice", { choices: ["To do", "Doing", "Done"] }));
  const [[, , screen]] = screens;
  assert.deepEqual(checkApp(asDraft(screen), [older], { before: null }), []);
});

// A table or field the guide shows, as the registry checks it before storing (registry.js `fieldOf`, `createTable`):
// each field's checks, choices with their looks and moves, then the table's repeat, checks, unique lists and no-overlap
// against its fields. A link's target, a lookup's and a roll-up's tables need the home's tables, which only the
// registry's own tests have (appsLookupFields, appsRollupCalculated): here they pass the tool's input.
const tools = buildBuilderTools({ apps: {} });
const storedField = (input) => {
  const { values, looks, problem } = splitChoices(input.choices ?? []);
  assert.equal(problem, null, `${input.key}'s choices`);
  const options = { ...fieldChecks(input.type, input), ...(values.length ? { choices: values } : {}), ...(Object.keys(looks).length ? { looks } : {}) };
  if (input.moves) {
    const cleaned = cleanMoves(input.moves, values);
    assert.equal(cleaned.problem, undefined, `${input.key}'s moves: ${cleaned.problem}`);
    options.moves = cleaned.moves;
  }
  if (input.multiple) options.multiple = true;
  return field(`f_${input.key}`, input.key, input.type, options);
};

test("the guide has a worked table or field for each new setting", () => {
  assert.deepEqual(worked("Table").map(([, name]) => name), ["a job with stages that move", "a chore that repeats", "bookings that can't overlap", "one tick a habit a day"]);
  assert.deepEqual(worked("Field").map(([, name]) => name), ["a client's email on its invoice", "an invoice's total of its lines' calculated amounts", "a habit's days in a row ticked"]);
});

for (const [, name, input] of worked("Table")) {
  test(`its table of ${name} is one table_create makes`, () => {
    const given = JSON.parse(input);
    assert.deepEqual(tools.tableCreate.inputSchema.safeParse(given).error?.issues ?? [], []);
    const fields = given.fields.map(storedField);
    const table = { key: given.key, fields };
    for (const each of fields.filter((entry) => entry.options.moves)) assert.equal(stampsByIds(each.options.moves, fields).problem, undefined);
    for (const each of fields.filter((entry) => entry.options.remind)) {
      assert.ok(each.options.remind.who === "members" || fields.some((entry) => entry.key === each.options.remind.who && entry.type === "person"));
    }
    if (given.repeat) assert.equal(repeatByIds(given.repeat, fields).problem, undefined);
    assert.equal(cleanTableChecks(table, given.checks).problem, undefined);
    assert.equal(uniqueTogetherByIds(given.unique, fields).problem, undefined);
    assert.equal(cleanNoOverlap(table, given.noOverlap).problem, undefined);
  });
}

for (const [, name, input] of worked("Field")) {
  test(`its field of ${name} is one field_add makes`, () => {
    const given = JSON.parse(input);
    assert.deepEqual(tools.fieldAdd.inputSchema.safeParse(given).error?.issues ?? [], []);
    assert.deepEqual(fieldChecks(given.type, given), {});
  });
}

// The job table: each job a new part does, and the part it names.
const table = lines.filter((line) => line.startsWith("| "));
const JOBS = [
  ["A status |", /"=row\.status"\), in the look its choices carry/u],
  ["A row's status at a glance", /"icon" formula of the row, with its "iconTone"/u],
  ["Move a record through stages", /"moves", offered by its records piece's "moves", never buttons with showIf/u],
  ["When something is due", /dateWords.+dateBand/u],
  ["A part or item only some roles see", /me\.role/u],
  ["Pick a date, a yes/no or one of a few", /"inputType" date, datetime, yesno or choice/u],
  ["Ask for values no record keeps", /a form of its own "fields"/u],
  ["Put records in people's own order", /"order"/u],
  ["Do one thing to several rows", /"select"/u],
  ["Narrow by several fields, Mine, or a period", /"filter" \(a list of fields\) and "period"/u],
  ["Find by other fields, or pick the order", /"searchIn" and "sorts"/u],
  ["A tip, a note or a question", /a callout/u],
  ["Reading words", /"format": "markdown".+"tone": "muted"/u],
  ["Code or a command to copy", /a code part/u],
  ["Call, text, email, a map, copy or share", /open, copy and share steps/u],
  ["A dialog about one row", /"openDialog": \{ "key", "row": "=row" \}/u],
  ["Time something", /a timer/u],
  ["Number each new record", /a sequence field/u],
  ["Show a value of the linked record", /a lookup field/u],
  ["A starting value", /"default"/u],
  ["Remind people before a time", /"remind"/u],
  ["Something that repeats", /"repeat"/u],
  ["A rule across fields", /"checks"/u],
  ["One of each a day", /"unique"/u],
  ["One booking at a time", /"noOverlap"/u],
  ["A record's actions", /each may "confirm" and "undo"/u]
];
for (const [job, part] of JOBS) {
  test(`the job table names the part for "${job}"`, () => {
    assert.match(table.find((line) => line.startsWith(`| ${job}`)) ?? "", part);
  });
}

// Where each is taught: the field types, formulas, a records piece's settings, the parts and the steps.
test("the guide names each new field type and a field holding several", () => {
  const types = lines.find((line) => line.startsWith("- New tables: table_create"));
  for (const type of ["sequence (", "rating (", "duration (", "time (", "address (", "colour (", '"multiple": true', "lookup ("]) assert.ok(types.includes(type), type);
});

test("the guide's formulas say when something is due, its band and the person's role", () => {
  const formulas = lines.find((line) => line.startsWith("- Formulas start with"));
  for (const words of ["dateWords(date)", "dateBand(date)", 'role "owner", "admin" or "member"']) assert.ok(formulas.includes(words), words);
});

test("the guide's parts and steps name each new setting", () => {
  const parts = lines.find((line) => line.startsWith("- Parts ("));
  for (const words of ["icon (a name, or a formula of the row giving one) and tone", "menu [{ label, icon, do, confirm, showIf }]", "inputType text|number|money|date|datetime|yesno|choice", "fields of its own [{ key, type, label"]) {
    assert.ok(parts.includes(words), words);
  }
  const steps = lines.find((line) => line.startsWith("- Steps ("));
  for (const words of ['{ "openDialog": { "key": "<key>", "row": "=row" } }', '{ "open": ', '{ "copy": ', '{ "share": ']) assert.ok(steps.includes(words), words);
});

// What the new parts made wrong: a formula working out a status chip's tone, and a record piece's actions that can't ask.
test("the guide no longer teaches a status's tone worked out by a formula, or record actions that can't ask", () => {
  assert.doesNotMatch(guide, /"tone": "=row\.late \? \\"danger\\" : \\"neutral\\""/u);
  assert.doesNotMatch(guide, /actions" can't ask first/u);
  assert.match(guide, /never a formula working out a status's tone/u);
});

// The save check's refusals of the new parts against the guide: each rule a refusal states is taught where the part is.
const piece = (settings) => ({ content: [{ type: "records", kind: "list", from: "tasks", name: "task", title: "=row.name", empty: "No tasks yet.", ...settings }] });
const RULES = [
  ["buttons setting a stage", piece({ kind: "cards", actions: [["Start", "Doing"], ["Finish", "Done"]].map(([label, to]) => ({ label, icon: "done", do: [{ update: { record: "=row", set: { status: to } } }] })) }), 'let a records piece offer them, with "moves": "status"', "never buttons with showIf setting the stage by hand (refused)"],
  ["moves beside a chip", piece({ moves: "status", chip: { value: "=row.status" } }), "a row's end holds one thing, and its moves are its ⋮ menu", "a list's ⋮ menu at the row's end, so no chip or switch beside it"],
  ["a row's icon on cards", piece({ kind: "cards", icon: "=row.done ? \"check\" : \"clock\"" }), "a row's own icon leads a list's item", '"icon" a formula of the row giving each row\'s icon'],
  ["an icon's tone alone", piece({ iconTone: "success" }), "is the tone of each row's icon", '"iconTone" its tone'],
  ["an order with a sort", piece({ order: "position", sort: "name" }), "leave sort out", 'no "sort" or "groupBy" with it'],
  ["a select that can't be taken back", piece({ select: { actions: [{ label: "Done", do: [{ update: { record: "=rows", set: { done: true } } }] }] } }), "so it asks first or offers Undo", '"=rows", the rows picked; it asks first or offers Undo'],
  ["a filter by a date", piece({ filter: ["due"] }), "each a choice, text, link, person, yes/no or tags field", "(a date or calculated field is refused)"],
  ["a period over a date and time", piece({ period: "started" }), "is the date field whose days its period choice narrows", '"period": "<date field>"'],
  ["one sort", piece({ sorts: [{ label: "Due", sort: "due" }] }), "is 2 to 6 orders people choose between", '(2 to 6) a "Sort by" choice'],
  ["a money box keeping a screen value", { state: { a: { type: "string", default: "" } }, content: [{ type: "input", label: "Amount", inputType: "money", bind: "state.a" }] }, "a box keeping a screen value is text or number", "A box keeping a screen value (bind) is text or number, never money"],
  ["a date box saving", { content: [{ type: "input", label: "Due", inputType: "date", value: "=today()", onSave: [{ notify: "=input.value" }] }] }, "is for a box keeping a screen value (bind)", "those four only keep a screen value, never add or save"],
  ["a timer counting both ways", { content: [{ type: "timer", from: "=now()", to: "=now()" }] }, "not both: give it from or to", "timer (from or to, stop, label)"],
  ["an address that isn't one", { content: [{ type: "button", label: "Go", do: [{ open: "javascript:alert(1)" }] }] }, "is an https, http, tel, mailto, sms or geo address", "(an https, http, tel, mailto, sms or geo address)"],
  ["a dialog's row outside a row", { content: [{ type: "button", label: "Notes", do: [{ openDialog: { key: "notes", row: "=row" } }] }, { type: "dialog", key: "notes", title: "Notes", content: [] }] }, "a dialog opens with its row only from a row's steps", "from a row's steps"],
  ["two chips shown by opposite showIfs", { content: [{ type: "chip", value: "Done", showIf: "=data.task.done == true" }, { type: "chip", value: "Not done yet", showIf: "=data.task.done != true" }], data: { task: { record: "tasks", id: '="t1"' } } }, "Show one chip whose value is a formula", 'a status is one chip whose value is a formula ("=row.done ? \\"Done\\" : \\"Not done yet\\"")'],
  ["a form's own field of a file", { content: [{ type: "form", fields: [{ key: "a", type: "file", label: "A" }], buttons: [{ type: "button", label: "Go", emphasis: "primary", do: [{ notify: "=form.a" }] }] }] }, "never a link, a file or a picture", "(text, longtext, email, phone, url, choice, tags, number, money, date, datetime, yesno)"]
];
for (const [name, screen, says, taught] of RULES) {
  test(`the guide teaches the rule the save check states for ${name}`, () => {
    const refusals = checkApp({ home: "main", screens: { main: screen } }, [TASKS], { before: null }).map(({ message }) => message);
    assert.ok(refusals.some((message) => message.includes(says)), `the save check no longer says "${says}": ${JSON.stringify(refusals)}`);
    assert.ok(guide.includes(taught), `the guide doesn't teach "${taught}"`);
  });
}
