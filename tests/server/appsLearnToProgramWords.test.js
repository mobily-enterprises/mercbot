import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { choiceLook } from "../../packages/apps/src/shared/choiceLooks.js";

// The words and tones Learn to program's screens show, each branch of its formulas worked out as the screens work them
// out: a course's state on Learn and its page, a lesson's on its course's page (from the person's own progress), the
// quiz's answer, an LLM lesson's tone and who said what in the chat with their model.
const definition = __testables.TEMPLATES.find((template) => template.key === "learn_to_program").definition;
const functions = withNamedFormulas(definition.formulas, null);
/** What `formula` says of each scope, its row and data as maps. */
const said = (formula, scopes) => scopes.map((scope) => evaluateFormula({ row: "map", data: "map" }, formula, { row: {}, data: {}, ...scope }, functions));
/** The tone of the chip that says `value`, wherever the screens show it: its words' own state, toned by the part. */
const toneOf = (value) => {
  const found = [];
  JSON.stringify(definition.screens, (key, node) => (node?.value === value && node.tone !== undefined ? (found.push(node.tone), node) : node));
  return found[0];
};

test("a course says it's planning, how many lessons are ready while they're written, a problem, or ready", () => {
  const rows = [
    { status: "Planning", lessons: 0, ready: 0 },
    { status: "Writing", lessons: 10, ready: 3 },
    { status: "Problem", lessons: 10, ready: 0 },
    { status: "Ready", lessons: 10, ready: 10 },
    { status: "", lessons: 0, ready: 0 }
  ].map((row) => ({ row }));
  assert.deepEqual(said("=course_state(row.status, row.lessons, row.ready)", rows), ["Planning", "3 of 10 ready", "Problem", "Ready", "Ready"]);
  assert.deepEqual(said(toneOf("=course_state(row.status, row.lessons, row.ready)"), rows), ["neutral", "warning", "danger", "success", "neutral"]);
});

test("a lesson says it's being written, testing, a problem, done, started or new, from the person's own progress", () => {
  const mine = [{ lesson: "1", done: true }, { lesson: "2", done: false }];
  const scopes = [
    { row: { id: "5", status: "Writing" } },
    { row: { id: "5", status: "Fixing" } },
    { row: { id: "5", status: "Problem" } },
    { row: { id: "1", status: "New" } },
    { row: { id: "2", status: "New" } },
    { row: { id: "3", status: "New" } }
  ].map((scope) => ({ ...scope, data: { mine } }));
  assert.deepEqual(said("=lesson_state(row.status, data.mine, row.id)", scopes), ["Being written", "Testing", "Problem", "Done", "Started", "New"]);
  assert.deepEqual(said(toneOf("=lesson_state(row.status, data.mine, row.id)"), scopes), ["warning", "warning", "danger", "success", "primary", "neutral"]);
});

test("the quiz says the right answer's letter, its words and why", () => {
  const notice = definition.screens.quiz.content.find((part) => part.type === "notice" && /right_answer/u.test(part.text));
  const q = (answer) => ({ data: { q: { answer, choice_a: "Prints", choice_b: "Gives a value back", choice_c: "Stops", choice_d: "Nothing", why: "return hands the value back." } } });
  assert.deepEqual(said(notice.text, ["A", "B", "C", "D"].map(q)), [
    "The answer is A: Prints. return hands the value back.",
    "The answer is B: Gives a value back. return hands the value back.",
    "The answer is C: Stops. return hands the value back.",
    "The answer is D: Nothing. return hands the value back."
  ]);
});

test("an LLM lesson's tone says done, started or to do", () => {
  const rows = [{ done: true, state: "Passed" }, { done: false, state: "Started" }, { done: false, state: "New" }].map((row) => ({ row }));
  assert.deepEqual(said(toneOf("=row.state"), rows), ["success", "primary", "neutral"]);
});

test("the chat with their model colours the person's words apart from the model's", () => {
  // Each speaker's colour is its choice's look (D-334), which the chat's avatars wear ("=row.who").
  const who = templateTables(__testables.TEMPLATES.find((template) => template.key === "learn_to_program")).find((table) => table.key === "llm_messages").fields.find((field) => field.key === "who");
  assert.deepEqual(["You", "Model"].map((value) => choiceLook(who, value)?.colour), ["blue", "teal"]);
  assert.ok(JSON.stringify(definition.screens).includes('"colour":"=row.who"'));
});
