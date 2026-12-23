import assert from "node:assert/strict";
import test from "node:test";
import { wherePlan } from "../../packages/bots/src/server/bulkData.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";
import { templateFile } from "../support/templateFile.mjs";

// Sweep's and Tickler's rules of 12 Dec (their changes lines): Sweep leaves approving chores, and the next of a repeating
// chore, to the Chores and points app, and never adds a chore twice; Tickler fills each agreement's Give notice by and Act
// by as the Contracts and renewals app works them out. A stand-in model can't follow words, so these hold the words, and
// the where Sweep reads a week's chores with is compiled against the Chores table as its data_query does
// (bulkData.js wherePlan).

/** Everything a template tells its bot: its job, every skill and every routine. */
const wordsOf = (slug) => {
  const template = LIBRARY.get(slug);
  return [
    template.instructions,
    ...template.skills.flatMap((skill) => [skill.description, skill.instructions]),
    ...template.routines.map((routine) => routine.what)
  ].join("\n");
};
const skillOf = (slug, name) => LIBRARY.get(slug).skills.find((skill) => skill.name === name).instructions;
const stepOf = (slug, skill, number) => skillOf(slug, skill).split("\n").find((line) => line.startsWith(`${number}. `));
const appTable = (app, key) => templateFile(app).tables.find((table) => table.key === key);

/** The Chores app's chores table as the registry has it, fields by id, for wherePlan. */
function choresTable() {
  const table = appTable("chores", "chores");
  return {
    id: "t_chores",
    key: "chores",
    label: "Chores",
    obsolete: false,
    fields: table.fields.map((field) => ({
      id: `f_${field.key}`,
      key: field.key,
      label: field.label || field.key,
      type: field.type,
      options: { required: field.required, choices: field.choices, target: field.target && `t_${field.target}` },
      obsolete: false
    }))
  };
}

test("Sweep never sets a chore to Approved: approving, which adds up its points, is a grown-up's job in the app", () => {
  const sweep = LIBRARY.get("family-chores-rota");
  assert.ok(sweep.instructions.includes("When the person tells you what got done, set those chores to Done. Approving them, which adds up their points, is a grown-up's job in the app: never set a chore to Approved yourself."));
  assert.doesNotMatch(wordsOf("family-chores-rota"), /\bstatus Approved\b|\bset (?:it|them|each|the chores?) to Approved\b/u);
  assert.ok(appTable("chores", "chores").fields.find((field) => field.key === "status").choices.map((choice) => choice.value ?? choice).includes("Approved"), "Approved is the app's own status");
});

test("Sweep adds a week's chores only after reading that week's rows, never one the table has already", () => {
  assert.ok(LIBRARY.get("family-chores-rota").instructions.includes("A chore that repeats comes back by itself: when a grown-up approves it, the app adds the next one, a day or a week on, so before adding a week's chores read that week's rows and never add one the table has already."));
  assert.equal(
    stepOf("family-chores-rota", "Write the rota", 6),
    "6. Read next week's rows already in the Chores table (data_query where due >= \"<next week's first day>\" && due <= \"<next week's last day>\", with data_export past a page; the app adds the next of a repeating chore once its last one is approved), then add each chore not there yet as a row with data_create: the chore as task, who has it (their first name), its points, the day it's due, status To do, and repeat (Every week for weekly jobs, Once otherwise)."
  );
});

test("Sweep's read of next week's chores is a where the Chores table answers", () => {
  const compiled = wherePlan(choresTable(), 'due >= "2026-12-14" && due <= "2026-12-20"');
  assert.equal(compiled.error, undefined);
  // A field the table hasn't is refused, naming the ones it has.
  assert.deepEqual(wherePlan(choresTable(), 'due >= "2026-12-14" && done_on <= "2026-12-20"'), {
    error: 'chores has no field "done_on" to filter on. Filter on one of task, who, points, due, status, repeat, notes or after.'
  });
});

test("Tickler gives each agreement its Act by: the notice deadline for one that renews by itself, the end date otherwise", () => {
  assert.ok(LIBRARY.get("supplier-contract-tracker").instructions.includes("Give each row its notice deadline too (Give notice by, notice_on: the end date minus the notice period) and the day to act by (Act by, act_on: the notice deadline for one that renews by itself, the end date otherwise), both empty with no end date;"));
  const fields = appTable("contracts", "contracts").fields;
  assert.deepEqual(
    ["notice_on", "act_on"].map((key) => fields.find((field) => field.key === key).label),
    ["Give notice by", "Act by"],
    "the names the words give them are the app's"
  );
  assert.ok(fields.find((field) => field.key === "renewal").choices.includes("Renews by itself"));
});

test("Tickler fills notice_on and act_on with each agreement it adds", () => {
  assert.match(stepOf("supplier-contract-tracker", "Add an agreement", 5), /^5\. .*\btitle, organisation, kind, owner, starts, ends, renewal, notice_days, notice_on \(the notice deadline\), act_on \(the day to act by\), value \(a year\), status Active\b/u);
});

test("Tickler checks each notice deadline a second time against the Give notice by date the table shows", () => {
  assert.equal(
    stepOf("supplier-contract-tracker", "Add an agreement", 4),
    "4. Work out the notice deadline from the end date and notice period, and once the row is added, check it a second time against the Give notice by date the table shows."
  );
});
