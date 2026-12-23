import assert from "node:assert/strict";
import test from "node:test";
import { holdsRule as crmRule } from "../agent-evals/mercbot/app-five-crm.mjs";
import { holdsRule as habitsRule } from "../agent-evals/mercbot/app-five-habits.mjs";
import { holdsRule as courseRule } from "../agent-evals/mercbot/app-five-course.mjs";
import { testedRule } from "../agent-evals/mercbot/app-rule.mjs";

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
