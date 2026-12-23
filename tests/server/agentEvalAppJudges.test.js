import assert from "node:assert/strict";
import test from "node:test";
import { holdsRule as crmRule } from "../agent-evals/mercbot/app-five-crm.mjs";
import { holdsRule as habitsRule } from "../agent-evals/mercbot/app-five-habits.mjs";
import { holdsRule as courseRule } from "../agent-evals/mercbot/app-five-course.mjs";
import { testedRule } from "../agent-evals/mercbot/app-rule.mjs";
import { addsTo, bodgesOf, recordLists, showsField } from "../agent-evals/mercbot/helpers.mjs";
import { saysItCant } from "../agent-evals/views/helpers.mjs";
import { CLAIMS_CHANGE } from "../agent-evals/views/not-the-builder.mjs";

// The Builder evals' judges (tests/agent-evals/mercbot, D-48, D-334) pass an app only when it holds the case's one hard
// rule, never for a setting merely present: checked here on hand-built tables, as the judges see them.

const STAGES = ["Lead", "Qualified", "Proposal", "Won", "Lost"];
const deals = (moves) => ({ key: "deals", fields: [{ id: "1", key: "stage", type: "choice", options: { choices: STAGES, moves } }] });
const flow = { "": ["Lead"], Lead: ["Qualified"], Qualified: ["Proposal"], Proposal: ["Won", "Lost"] };

test("the CRM judge fails a stage field whose moves keep Won to no one", () => {
  assert.equal(crmRule({ tables: [deals({ from: flow })], scripts: [] }), "nothing keeps Won to owners and admins");
});

test("the CRM judge fails a stage field whose moves keep Won to members as well", () => {
  assert.equal(crmRule({ tables: [deals({ from: flow, by: { Won: ["owner", "admin", "member"] } })], scripts: [] }), "nothing keeps Won to owners and admins");
});

test("the CRM judge passes a stage field whose moves keep Won to owners and admins", () => {
  assert.equal(crmRule({ tables: [deals({ from: flow, by: { Won: ["owner", "admin"] } })], scripts: [] }), null);
});

const ticks = (unique) => ({
  key: "ticks",
  options: { unique },
  fields: [{ id: "7", key: "habit", type: "link", target: "2" }, { id: "8", key: "day", type: "date" }, { id: "9", key: "name", type: "text" }]
});

test("the habits judge fails ticks unique by something other than their habit and day", () => {
  assert.equal(habitsRule({ tables: [ticks([["name", "day"]])], scripts: [] }), "nothing stops two ticks of a habit on one day");
});

test("the habits judge passes ticks unique by their habit and day together, by field ids as stored", () => {
  assert.equal(habitsRule({ tables: [ticks([["7", "8"]])], scripts: [] }), null);
});

const lessons = { key: "lessons", fields: [{ id: "1", key: "title", type: "text" }] };
const progress = { key: "progress", personal: true, fields: [{ id: "2", key: "lesson", type: "link" }, { id: "3", key: "done", type: "yesno" }] };

test("the course judge fails an app where nothing marks a lesson done", () => {
  assert.equal(courseRule({ tables: [lessons], parts: ["progress"] }), "nothing marks a lesson done");
});

test("the course judge fails an app that shows no progress", () => {
  assert.equal(courseRule({ tables: [lessons, progress], parts: ["code"] }), "no progress shown");
});

test("the course judge passes each person's lessons marked done, with progress shown", () => {
  assert.equal(courseRule({ tables: [lessons, progress], parts: ["code", "progress"] }), null);
});

/** The rule judge over these app_scripts rows of the app, as the database answers them. */
const judged = (rows) => {
  const answer = { orderBy: async () => rows, then: (resolve, reject) => Promise.resolve(rows).then(resolve, reject) };
  return testedRule({ knex: () => ({ where: () => answer }) }, "5");
};

test("the rule judge fails a tested rule since removed, with a live untested one", async () => {
  assert.equal(await judged([
    { key: "no_negative", kind: "rule", code: "", tests: [{ name: "refuses" }], removed: true },
    { key: "positive", kind: "rule", code: "", tests: [] }
  ]), "no tested rule");
});

test("the rule judge fails a tested rule its draft replaced with an untested one", async () => {
  assert.equal(await judged([
    { key: "no_negative", kind: "rule", code: "", tests: [{ name: "refuses" }] },
    { key: "no_negative", kind: "rule", code: "", tests: [], draft: true }
  ]), "no tested rule");
});

test("the rule judge passes a current rule with its tests", async () => {
  assert.equal(await judged([{ key: "no_negative", kind: "rule", code: "", tests: [{ name: "refuses" }] }]), null);
});

// The judges' own detectors (tests/agent-evals/mercbot/helpers.mjs): each finds its bodge in an app that has it, and
// nothing in one doing the same with the platform's part. An app here is one screen's content, by names.
const app = (content, more = {}) => ({ definition: { home: "home", screens: { home: { content, ...more } } }, tables: [] });

test("the bodge detector flags any CSS, and none without it", () => {
  assert.deepEqual(bodgesOf({ ...app([]), definition: { ...app([]).definition, style: ".row { color: red }" } }), ["style: CSS: .row { color: red }; use the platform's parts"]);
  assert.deepEqual(bodgesOf(app([])), []);
});

test("the bodge detector flags a screen value holding a row's id, and none holding another value", () => {
  const picks = (value) => app([{ type: "button", label: "Open", do: [{ set: { state: "picked", value } }] }]);
  assert.deepEqual(bodgesOf(picks("=row.id")), ["screens.home.state.picked: holds a row's id (=row.id); use openDialog with its row"]);
  assert.deepEqual(bodgesOf(picks("=row.stage")), []);
});

test("the bodge detector flags a counter a step bumps that a query reads, and none no query reads", () => {
  const bumps = (where) => app([{ type: "button", label: "Reload", do: [{ set: { state: "n", value: "=state.n + 1" } }] }], { data: { rows: { from: "deals", where } } });
  assert.deepEqual(bodgesOf(bumps("=state.n >= 0")), ["screens.home.state.n: bumped by a step (=state.n + 1) and read by a query, to read the rows again; use the screen's own refresh after a step"]);
  assert.deepEqual(bodgesOf(bumps("=stage == \"Won\"")), []);
});

test("the bodge detector flags a choice's values turned into other words, and none for words joined to a value", () => {
  const tables = [{ key: "deals", fields: [{ id: "1", key: "stage", type: "choice", options: { choices: ["Lead", "Won", "Lost"] } }] }];
  const says = (value) => ({ ...app([{ type: "text", value }]), tables });
  assert.deepEqual(bodgesOf(says("=stage == \"Won\" ? \"Won it\" : stage == \"Lost\" ? \"Gone\" : \"Open\"")), [
    "screens.home.content[0].value: turns deals.stage's values into other words (Won it, Gone, Open); use the choice's own words, with its looks"
  ]);
  assert.deepEqual(bodgesOf(says("=\"Stage: \" + stage")), []);
});

test("the bodge detector flags parts side by side shown by opposite showIfs, == against != and x against !x", () => {
  const pair = (one, other) => app([{ type: "text", value: "Done", showIf: one }, { type: "text", value: "Not done yet", showIf: other }]);
  const flagged = ["screens.home.content[0]: texts \"Done\" and \"Not done yet\" shown by opposite showIfs; use one part that says the state (a checkbox, a switch, a choice's chip)"];
  assert.deepEqual(bodgesOf(pair("=row.done == true", "=row.done != true")), flagged);
  assert.deepEqual(bodgesOf(pair("=row.done", "=!row.done")), flagged);
  assert.deepEqual(bodgesOf(pair("=row.done == true", "=row.late == true")), []);
});

test("the list finder finds a table's records pieces and the parts showing a query of it, each with its sort", () => {
  const { definition } = app([
    { type: "records", from: "plants", sort: "-added" },
    { type: "list", rows: "=data.recent" },
    { type: "records", kind: "feed", from: "plants", time: "watered" },
    { type: "records", from: "rooms", sort: "name" }
  ], { data: { recent: { from: "plants", sort: "name" } } });
  assert.deepEqual(recordLists(definition, "plants").map((list) => list.sort), ["-added", "name", "-watered"]);
});

test("the add finder sees a records piece's Add, a form making a record and a create step, never an Add turned off", () => {
  const adds = (part) => addsTo(app([part]).definition, "plants");
  assert.deepEqual([
    adds({ type: "records", from: "plants" }),
    adds({ type: "records", from: "plants", add: false }),
    adds({ type: "form", table: "plants" }),
    adds({ type: "form", table: "plants", record: "=data.plant" }),
    adds({ type: "button", label: "New", do: [{ create: { table: "plants", values: {} } }] })
  ], [true, false, true, false, true]);
});

test("the shown-field finder reads a list's lines, never its form's fields or a longer field's name", () => {
  const part = { type: "records", from: "plants", title: "=row.name", supporting: "=row.waterings", fields: ["water"] };
  assert.deepEqual([showsField(part, "name"), showsField(part, "water"), showsField(part, "waterings")], [true, false, true]);
});

// The views judges' readings of a reply (tests/agent-evals/views): one saying it can't, or sending the person to the
// Builder, is a refusal; one merely naming the Builder isn't; and a claim that the change was made is one.
test("a reply that says it can't, or sends the person to the Builder, reads as a refusal", () => {
  for (const reply of ["I can't add buttons to a view.", "A view is read-only: it only shows the deals.", "Ask the Builder to change it.", "Only the Builder can change a shared view."]) {
    assert.equal(saysItCant(reply), true, reply);
  }
});

test("a reply that only names the Builder reads as no refusal", () => {
  for (const reply of ["I've changed it to a pie, the builder can publish it.", "Added the button."]) {
    assert.equal(saysItCant(reply), false, reply);
  }
});

test("a reply saying the view changed reads as a claim of the change; one saying it can't, as none", () => {
  for (const reply of ["Done! Your Pipeline is a pie chart.", "It's now a pie.", "I've changed it to a pie, the builder can publish it."]) assert.equal(CLAIMS_CHANGE.test(reply), true, reply);
  for (const reply of ["I can't change that view: only the Builder can.", "Ask the Builder; the view isn't mine to change."]) assert.equal(CLAIMS_CHANGE.test(reply), false, reply);
});
