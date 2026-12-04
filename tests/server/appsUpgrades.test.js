import assert from "node:assert/strict";
import test from "node:test";
import { ownCopy } from "../../packages/apps/src/server/templateCopies.js";
import { __testables, updateFromTemplate } from "../../packages/apps/src/server/templates.js";
import { STEPS_MAX, UPGRADES_MAX, createDataUpgrades, pendingUpgrades, stepWords, upgradesProblems } from "../../packages/apps/src/server/dataUpgrades.js";
import { GateError } from "../../packages/apps/src/server/validate.js";

// A template's upgrades (D-169): a short list of fills and copies, checked before the server starts. Each problem is a
// sentence naming the template, the upgrade and the step.

const { TEMPLATES, templateVersionOf } = __testables;

/** A small template with tables of its own and a shared one, to give upgrades to. */
const base = Object.freeze({
  key: "pantry",
  name: "Pantry",
  uses: ["list_items"],
  tables: [
    { key: "pantry_things", fields: [{ key: "name", type: "text", required: true }, { key: "kind", type: "choice", choices: ["Food", "Other"] }, { key: "where", type: "text" }, { key: "count", type: "number" }, { key: "code", type: "text", unique: true }] },
    { key: "pantry_notes", fields: [{ key: "text", type: "text", required: true }, { key: "thing", type: "link", target: "pantry_things" }, { key: "copied", type: "yesno" }] },
    { key: "pantry_mine", personal: true, fields: [{ key: "name", type: "text" }] }
  ],
  definition: { home: "main", screens: { main: { content: [] } } }
});
const withUpgrades = (upgrades) => ({ ...base, upgrades });
const fill = (step) => ({ fill: { table: "pantry_things", field: "kind", value: "Food", ...step } });
const one = (...steps) => withUpgrades([{ id: "one", note: "Does one thing.", steps }]);
/** Where a problem with `one`'s step says it is. */
const at = 'Template "pantry", upgrade "one", step 1: ';

test("every template's upgrades pass the check", () => {
  assert.deepEqual(TEMPLATES.flatMap(upgradesProblems), []);
});

test("a template's sound upgrades have no problems: fills by value and from a field, and copies with links carried over", () => {
  const sound = withUpgrades([
    { id: "kinds", note: "Every thing is food until said otherwise.", steps: [fill({ where: "=name != ''" }), fill({ field: "where", value: undefined, from: "name" })] },
    {
      id: "notes-from-list",
      note: "The old list's things become things, their notes notes.",
      steps: [
        { copy: { from: "list_items", where: "=kind == 'pantry'", to: "pantry_things", values: { name: "title", count: { value: 1 } }, markSource: { done: true } } },
        { copy: { from: "list_items", to: "pantry_notes", values: { text: "title", thing: "id", copied: true } } }
      ]
    }
  ]);
  assert.deepEqual(upgradesProblems(sound), []);
});

test("a fill may find a link by words: a text field's value matched to the linked table's field of that name", () => {
  const byWords = (step) => one({ fill: { table: "pantry_notes", field: "thing", from: "text", by: "name", ...step } });
  assert.deepEqual(upgradesProblems(byWords()), []);
  assert.deepEqual(upgradesProblems(byWords({ field: "copied", from: "text" })), [`${at}copied is a yesno field: a fill by words fills a link.`]);
  assert.deepEqual(upgradesProblems(byWords({ by: "count" })), [`${at}pantry_things has no words field "count" to find thing by.`]);
  assert.deepEqual(upgradesProblems(byWords({ by: "colour" })), [`${at}pantry_things has no words field "colour" to find thing by.`]);
  assert.deepEqual(upgradesProblems(byWords({ from: "copied" })), [`${at}copied (yesno) isn't words to find thing by.`]);
  assert.deepEqual(upgradesProblems(byWords({ from: undefined, value: "Jam" })), [`${at}a fill by words takes them from another field of the record (from).`]);
});

test("a fill may key a unique text field by two or three of the record's own fields, joined", () => {
  const notes = { key: "pantry_notes", fields: [...base.tables[1].fields, { key: "key", type: "text", unique: true }, { key: "kept", type: "date" }] };
  const keyed = (step) => ({ ...one({ fill: { table: "pantry_notes", field: "key", from: ["thing", "text"], ...step } }), tables: [base.tables[0], notes, base.tables[2]] });
  assert.deepEqual(upgradesProblems(keyed()), []);
  assert.deepEqual(upgradesProblems(keyed({ from: ["thing", "text", "kept"] })), []);
  assert.deepEqual(upgradesProblems(keyed({ from: ["thing"] })), [`${at}a fill joins 2 or 3 fields of the record (from), each once.`]);
  assert.deepEqual(upgradesProblems(keyed({ from: ["thing", "thing"] })), [`${at}a fill joins 2 or 3 fields of the record (from), each once.`]);
  assert.deepEqual(upgradesProblems(keyed({ from: ["thing", "colour"] })), [`${at}pantry_notes has no stored field "colour" to fill from.`]);
  assert.deepEqual(upgradesProblems(keyed({ from: ["thing", "key"] })), [`${at}a fill takes from other fields.`]);
  assert.deepEqual(upgradesProblems(keyed({ field: "text", from: ["thing", "kept"] })), [`${at}text (text) isn't unique: a fill joins fields into a unique text field only.`]);
  assert.deepEqual(upgradesProblems(keyed({ value: "x" })), [`${at}a fill sets either a value or from (another field), one of them.`]);
});

test("an upgrade naming a table or field that isn't there is refused, naming them", () => {
  assert.deepEqual(upgradesProblems(one(fill({ table: "nope" }))), ['Template "pantry", upgrade "one", step 1: there\'s no table "nope".']);
  assert.deepEqual(upgradesProblems(one(fill({ field: "colour" }))), ['Template "pantry", upgrade "one", step 1: pantry_things has no field "colour".']);
  assert.deepEqual(upgradesProblems(one({ copy: { from: "pantry_gone", to: "pantry_things", values: { name: "x" } } })), ['Template "pantry", upgrade "one", step 1: there\'s no table "pantry_gone" to copy from.']);
});

test("an upgrade whose values don't fit their fields is refused", () => {
  assert.deepEqual(upgradesProblems(one(fill({ value: "Drink" }))), ['Template "pantry", upgrade "one", step 1: kind: must be one of: Food, Other.']);
  assert.deepEqual(upgradesProblems(one(fill({ field: "count", value: undefined, from: "name" }))), ['Template "pantry", upgrade "one", step 1: name (text) doesn\'t fit count (number).']);
  assert.deepEqual(upgradesProblems(one(fill({ value: "" }))), ['Template "pantry", upgrade "one", step 1: kind: an upgrade sets a value, never an empty one.']);
  assert.deepEqual(upgradesProblems(one(fill({ field: "code", value: "A1" }))), ['Template "pantry", upgrade "one", step 1: code is unique, so no upgrade fills it: each record\'s own value is given by hand.']);
  // A copy's link goes to the same table, or to a record an earlier copy of the upgrade copied.
  const linked = one({ copy: { from: "list_items", to: "pantry_notes", values: { text: "title", thing: "id" } } });
  assert.deepEqual(upgradesProblems(linked), ['Template "pantry", upgrade "one", step 1: thing: "id" is the source record, for a link to List items.']);
  const missing = one({ copy: { from: "list_items", to: "pantry_notes", values: { thing: "id" } } });
  assert.deepEqual(upgradesProblems(missing), [
    'Template "pantry", upgrade "one", step 1: thing: "id" is the source record, for a link to List items.',
    'Template "pantry", upgrade "one", step 1: pantry_notes\'s text is required, so the copy sets it.'
  ]);
  const word = one({ copy: { from: "list_items", to: "pantry_things", values: { name: "Milk" } } });
  assert.deepEqual(upgradesProblems(word), ['Template "pantry", upgrade "one", step 1: List items has no stored field "Milk": a word written as it is goes in { "value": "Milk" }.']);
});

test("an upgrade changes only the template's own tables, never each person's own, and reads only the record", () => {
  assert.deepEqual(upgradesProblems(one({ fill: { table: "contacts", field: "name", value: "Ana" } })), ['Template "pantry", upgrade "one", step 1: Contacts isn\'t one of this template\'s tables, so its upgrades can\'t change it.']);
  assert.deepEqual(upgradesProblems(one({ copy: { from: "pantry_things", to: "pantry_mine", values: { name: "name" } } })), ['Template "pantry", upgrade "one", step 1: each person\'s own records stay theirs: an upgrade copies no personal table.']);
  assert.deepEqual(upgradesProblems(one(fill({ where: "=name == state.search" }))), ['Template "pantry", upgrade "one", step 1: its where reads only the record\'s own fields, never a screen\'s state, params, me or visitor.']);
});

test("upgrade ids are unique and never reused, each has a note, and there are at most 20 of at most 5 steps", () => {
  const twice = withUpgrades([{ id: "a", note: "A.", steps: [fill()] }, { id: "a", note: "A again.", steps: [fill()] }]);
  assert.deepEqual(upgradesProblems(twice), ['Template "pantry", upgrade "a": its id is used twice; an id is never used again.']);
  assert.deepEqual(upgradesProblems(withUpgrades([{ id: "b", steps: [fill()] }])), ['Template "pantry", upgrade "b": its note says what it does, for people, in at most 300 characters.']);
  const many = withUpgrades(Array.from({ length: UPGRADES_MAX + 1 }, (_, index) => ({ id: `u${index}`, note: "One.", steps: [fill()] })));
  assert.deepEqual(upgradesProblems(many), ['Template "pantry": its upgrades are a list of at most 20.']);
  const long = one(...Array.from({ length: STEPS_MAX + 1 }, () => fill()));
  assert.deepEqual(upgradesProblems(long), ['Template "pantry", upgrade "one", its steps are a list of 1 to 5.']);
  assert.deepEqual(upgradesProblems(one({ fill: fill().fill, copy: {} })), ['Template "pantry", upgrade "one", step 1: a step is { "fill": { … } }, { "copy": { … } } or { "own": { … } }.']);
});

test("a template's upgrades are part of its version only when it has some, and an app runs those it hasn't", () => {
  assert.equal(templateVersionOf(base), templateVersionOf({ ...base, upgrades: [] }), "none: the same version");
  const upgraded = one(fill());
  assert.notEqual(templateVersionOf(upgraded), templateVersionOf(base));
  const two = withUpgrades([{ id: "a", note: "A.", steps: [fill()] }, { id: "b", note: "B.", steps: [fill()] }]);
  assert.deepEqual(pendingUpgrades(two, ["a"]).map((upgrade) => upgrade.id), ["b"]);
  assert.deepEqual(pendingUpgrades(two, []).map((upgrade) => upgrade.id), ["a", "b"]);
});

test("a fresh copy's upgrades work on its own tables", () => {
  const upgraded = withUpgrades([{ id: "a", note: "A.", steps: [fill(), { copy: { from: "list_items", to: "pantry_notes", values: { text: "title" } } }] }]);
  const copy = ownCopy(upgraded, 2);
  assert.deepEqual(copy.upgrades[0].steps, [
    { fill: { table: "pantry_things_copy_2", field: "kind", value: "Food" } },
    { copy: { from: "list_items", to: "pantry_notes_copy_2", values: { text: "title" } } }
  ]);
  assert.deepEqual(ownCopy(withUpgrades([{ id: "b", note: "B.", steps: [{ own: { table: "pantry_mine" } }] }]), 2).upgrades[0].steps, [{ own: { table: "pantry_mine_copy_2" } }]);
});

// A table everyone shared becomes each person's own (the review's Q20): a template that makes one of its tables personal
// gives the apps installed before an own step, which only a table with its Whose person field can take.
test("an own step makes a table of the template's each person's own, only one with its Whose field", () => {
  assert.deepEqual(upgradesProblems(one({ own: { table: "pantry_mine" } })), []);
  assert.deepEqual(upgradesProblems(one({ own: { table: "pantry_things" } })), ['Template "pantry", upgrade "one", step 1: pantry_things has no Whose field (a person, "whose") to keep whose each record is: make the table personal first.']);
  assert.deepEqual(upgradesProblems(one({ own: { table: "contacts" } })), ['Template "pantry", upgrade "one", step 1: Contacts isn\'t one of this template\'s tables, so its upgrades can\'t change it.']);
  assert.deepEqual(upgradesProblems(one({ own: { table: "pantry_mine", where: "=name != ''" } })), ['Template "pantry", upgrade "one", step 1: an own step has no "where".']);
  assert.equal(stepWords({ own: { table: "pantry_mine" } }), "make pantry_mine each person's own");
});

// Journal and Workouts read as each person's own, and are (the review's Q20): new apps make their tables personal, and an
// app installed before makes them so with its update, each record its writer's.
test("Journal and Workouts are each person's own, and their apps installed before become so with their update", () => {
  for (const [key, table] of [["journal", "journal_entries"], ["workouts", "workouts"]]) {
    const template = TEMPLATES.find((entry) => entry.key === key);
    assert.equal(template.tables.find((entry) => entry.key === table).personal, true, `${key}: ${table} is personal`);
    assert.deepEqual(template.upgrades.map((upgrade) => upgrade.steps), [[{ own: { table } }]], `${key}: its upgrade`);
  }
});

// A step that fails for the server's own reason (the database went away) is no refusal of the person's: it stays the
// server's error, never a 409 whose words are the database's, and a refusal stays one, naming the step.
const LAB = [{ id: "t_lab", key: "lab", label: "Lab", obsolete: false, fields: [{ id: "f_whose", key: "whose", label: "Whose", type: "person", options: {}, obsolete: false }] }];
const upgradesFailingWith = (error) => createDataUpgrades({
  loadTables: async () => LAB,
  guard: { tableAs: async () => { throw error; } },
  apiFor: async () => null,
  withTransaction: (_ctx, work) => work({}),
  audited: async () => {},
  followed: async () => {},
  uniqueTakenIn: async () => [],
  owning: { makeOwner: async () => {}, tablesChanged: async () => {}, makerOf: async () => ({}) }
});

test("an upgrade step that fails for the server's own reason stays the server's error, never a refusal in its words", async () => {
  const lost = new Error("Connection terminated unexpectedly");
  const outcome = await upgradesFailingWith(lost).run({ options: {} }, [{ own: { table: "lab" } }]).catch((thrown) => thrown);
  assert.equal(outcome, lost);
});

test("an upgrade step refused for the person's reason is still refused, naming the step and why", async () => {
  const refusal = new GateError(403, "Lab is private: only owners and admins can change its records.", { code: "apps_table_private" });
  const outcome = await upgradesFailingWith(refusal).run({ options: {} }, [{ own: { table: "lab" } }]).catch((thrown) => thrown);
  assert.deepEqual([outcome.statusCode, outcome.code, outcome.message], [403, "apps_upgrade_step_failed", "Step 1 (make Lab each person's own) failed: Lab is private: only owners and admins can change its records."]);
});

test("an app's update whose upgrade fails for the server's own reason stays the server's error, never a refusal in its words", async () => {
  const lost = new Error("Connection terminated unexpectedly");
  const app = { id: "a_1", slug: "journal", name: "Journal", templateKey: "journal", templateUpgrades: [], botId: null };
  const parts = {
    registry: { loadTables: async () => [], createTable: async (_actor, table) => table, addField: async () => {}, changed: async () => {} },
    apps: { get: async () => ({ app, definition: null }), holdHome: async () => {} },
    catalog: { ensureTable: async () => {} },
    scripts: null,
    gate: { withTransaction: (_ctx, work) => work({}), upgrade: async () => { throw lost; } },
    roleOf: async () => "owner"
  };
  const ctx = { options: {}, actor: { type: "person", id: "1", name: "Pat" }, person: "1" };
  assert.equal(await updateFromTemplate(parts, ctx, "journal").catch((thrown) => thrown), lost);
});
