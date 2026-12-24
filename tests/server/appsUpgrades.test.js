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

// Event sign-ups' "signups-open" (the review, 11 Dec 2026): a fill may leave out the records another table links to, by a
// link field of that table aimed at the filled one, such as the events a linked calendar keeps (calendar_events.event).
test("a fill may leave out the records another table links to, by that table's link to the filled one", () => {
  const unlinked = (by) => one(fill({ unlinkedBy: by }));
  assert.deepEqual(upgradesProblems(unlinked({ table: "pantry_notes", link: "thing" })), []);
  assert.deepEqual(upgradesProblems(unlinked({ table: "pantry_shelves", link: "thing" })), [`${at}there's no table "pantry_shelves" whose links leave records out.`]);
  assert.deepEqual(upgradesProblems(unlinked({ table: "pantry_notes", link: "text" })), [`${at}pantry_notes has no link "text" to pantry_things to leave records out by.`]);
  assert.deepEqual(upgradesProblems(unlinked({ table: "pantry_notes" })), [`${at}unlinkedBy names a table and its link to pantry_things: { "table", "link" }.`]);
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

// Contracts and renewals' notice dates (the person's answer to the review's question, 2026-12-12): a fill may set a date
// to another date of the record so many whole days before it, by a number field of the record, as a rule keeps it.
test("a fill may set a date to another date of the record so many days before it, by a number field", () => {
  const notes = { key: "pantry_notes", fields: [...base.tables[1].fields, { key: "ends", type: "date" }, { key: "notice", type: "number" }, { key: "notice_on", type: "date" }, { key: "worked", type: "date", formula: "=ends" }] };
  const before = (step) => ({ ...one({ fill: { table: "pantry_notes", field: "notice_on", from: "ends", daysBefore: "notice", ...step } }), tables: [base.tables[0], notes, base.tables[2]] });
  assert.deepEqual(upgradesProblems(before()), []);
  assert.deepEqual(upgradesProblems(before({ where: "=notice > 0.0" })), []);
  assert.deepEqual(upgradesProblems(before({ field: "text" })), [`${at}text is a text field: a fill so many days before another date fills a date.`]);
  assert.deepEqual(upgradesProblems(before({ from: "text" })), [`${at}text (text) isn't a date to count days back from.`]);
  assert.deepEqual(upgradesProblems(before({ from: "worked" })), [`${at}pantry_notes has no stored field "worked" to fill from.`]);
  assert.deepEqual(upgradesProblems(before({ daysBefore: "text" })), [`${at}pantry_notes has no stored number field "text" to count the days by.`]);
  assert.deepEqual(upgradesProblems(before({ daysBefore: "colour" })), [`${at}pantry_notes has no stored number field "colour" to count the days by.`]);
  assert.deepEqual(upgradesProblems(before({ from: undefined, value: "2026-01-01" })), [`${at}a fill so many days before another date takes that date from another field of the record (from).`]);
  assert.deepEqual(upgradesProblems(before({ by: "name" })), [`${at}a fill so many days before another date finds no link by words.`]);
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
  assert.deepEqual(upgradesProblems(one({ fill: fill().fill, copy: {} })), ['Template "pantry", upgrade "one", step 1: a step is { "fill": { … } }, { "copy": { … } }, { "own": { … } }, { "optional": { … } } or { "clear": { … } }.']);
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

// Customer orders' Unit price (the person's answer to the deep review, 12 Dec 2026; D-169 amended): an update may relax
// a check, never add one. An optional step makes a field of the template's own that its new version no longer requires
// optional, so the apps installed before take it too; it changes no record, and keeps the field's other checks.
test("an optional step makes a field the template no longer requires optional, and nothing else", () => {
  const notes = { key: "pantry_notes", fields: [{ key: "text", type: "text" }, ...base.tables[1].fields.slice(1)] };
  const relaxed = (step) => ({ ...one({ optional: { table: "pantry_notes", field: "text", ...step } }), tables: [base.tables[0], notes, base.tables[2]] });
  assert.deepEqual(upgradesProblems(relaxed()), []);
  assert.deepEqual(upgradesProblems(one({ optional: { table: "pantry_things", field: "name" } })), [`${at}name is still required in this template: an optional step makes optional only a field it no longer requires.`]);
  assert.deepEqual(upgradesProblems(relaxed({ field: "colour" })), [`${at}pantry_notes has no field "colour".`]);
  assert.deepEqual(upgradesProblems(one({ optional: { table: "pantry_mine", field: "whose" } })), [`${at}whose is worked out by the app, so it has no checks to relax.`]);
  assert.deepEqual(upgradesProblems(one({ optional: { table: "contacts", field: "name" } })), [`${at}Contacts isn't one of this template's tables, so its upgrades can't change it.`]);
  assert.deepEqual(upgradesProblems(one({ optional: { table: "list_items", field: "title" } })), [`${at}List items is a table the home's apps share: its checks are the home's, never one app's update to relax.`]);
  assert.deepEqual(upgradesProblems(relaxed({ required: true })), [`${at}an optional step has no "required".`]);
  assert.equal(stepWords({ optional: { table: "pantry_notes", field: "text" } }), "make pantry_notes' text optional");
  assert.deepEqual(ownCopy(relaxed(), 2).upgrades[0].steps, [{ optional: { table: "pantry_notes_copy_2", field: "text" } }]);
});

// A value an earlier version kept that the new one wants nowhere (the old Calendar's channel secrets): a clear step
// empties optional fields of the template's own table, never a required, worked-out or linking one, nor a shared table's.
test("a clear step empties optional fields of a template's own table, and nothing else", () => {
  assert.deepEqual(upgradesProblems(one({ clear: { table: "pantry_things", fields: ["where", "count", "code"] } })), []);
  assert.deepEqual(upgradesProblems(one({ clear: { table: "pantry_things", fields: ["name"] } })), [`${at}name is required, so an upgrade can't empty it.`]);
  assert.deepEqual(upgradesProblems(one({ clear: { table: "pantry_notes", fields: ["thing"] } })), [`${at}thing is a link field, which a clear doesn't empty.`]);
  assert.deepEqual(upgradesProblems(one({ clear: { table: "pantry_mine", fields: ["whose"] } })), [`${at}whose is worked out by the app, so an upgrade can't empty it.`]);
  assert.deepEqual(upgradesProblems(one({ clear: { table: "pantry_things", fields: ["colour"] } })), [`${at}pantry_things has no field "colour".`]);
  assert.deepEqual(upgradesProblems(one({ clear: { table: "pantry_things", fields: [] } })), [`${at}a clear empties a list of 1 to 10 fields, each once.`]);
  assert.deepEqual(upgradesProblems(one({ clear: { table: "pantry_things", fields: ["where", "where"] } })), [`${at}a clear empties a list of 1 to 10 fields, each once.`]);
  assert.deepEqual(upgradesProblems(one({ clear: { table: "contacts", fields: ["notes"] } })), [`${at}Contacts isn't one of this template's tables, so its upgrades can't change it.`]);
  assert.deepEqual(upgradesProblems(one({ clear: { table: "list_items", fields: ["notes"] } })), [`${at}List items is a table the home's apps share: its records are the home's, never one app's update to empty.`]);
  assert.deepEqual(upgradesProblems(one({ clear: { table: "pantry_things", fields: ["where"], where: "=name != ''" } })), [`${at}a clear has no "where".`]);
  assert.equal(stepWords({ clear: { table: "pantry_things", fields: ["where", "count"] } }), "empty pantry_things' where, count");
  assert.deepEqual(ownCopy(one({ clear: { table: "pantry_things", fields: ["where"] } }), 2).upgrades[0].steps, [{ clear: { table: "pantry_things_copy_2", fields: ["where"] } }]);
});

// The old Calendar's own table kept each calendar's channel secret and sync positions, which its update emptied.
test("the Calendar's update empties its old calendars' channel secrets and sync positions", () => {
  const calendar = TEMPLATES.find((entry) => entry.key === "calendar");
  assert.deepEqual(calendar.upgrades.map((upgrade) => upgrade.id), ["calendar-layer", "old-calendars-secrets"]);
  assert.deepEqual(calendar.upgrades[1].steps, [{ clear: { table: "cal_calendars", fields: ["channel_token", "sync_token", "page_token"] } }]);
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
    registry: { loadTables: async () => [], createTable: async (_actor, table) => table, addField: async () => {}, changeManyChecks: async () => [], changed: async () => {} },
    apps: { get: async () => ({ app, definition: null }), holdHome: async () => {} },
    catalog: { ensureTable: async () => {} },
    scripts: null,
    gate: { withTransaction: (_ctx, work) => work({}), upgrade: async () => { throw lost; } },
    roleOf: async () => "owner"
  };
  const ctx = { options: {}, actor: { type: "person", id: "1", name: "Pat" }, person: "1" };
  assert.equal(await updateFromTemplate(parts, ctx, "journal").catch((thrown) => thrown), lost);
});
