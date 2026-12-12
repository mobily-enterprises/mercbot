import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// Make your own LLM's writes (Learn to program): a lesson's Check my answer (what goes to the computer, with the code of
// the lessons passed before it, and what's kept on the learner's work), training their model (what its page says when it
// can't), and a chat with it (the messages kept). These are Mercbot's rules, so they're proved with the computer a
// stand-in answering as computer.run does; the gVisor toolbox runs them for real (appsLlmCourse.toolbox.js). A moment a
// script takes itself (new Date() in the sandbox) is the sandbox's clock, which no test clock reaches: it is checked to be
// the moment of the run, between the clock read before it and after it.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

/** A run of `key`, with every host call besides records' kept as [group, operation, args]. */
async function run(key, input, records, answers = {}, answer = () => undefined) {
  const host = [];
  const before = Date.now();
  const { value, calls } = await runTemplateScript(pool, "learn_to_program", key, { input, records, today: "2026-06-08", ...answers }, (group, operation, args, call) => {
    if (group !== "records") host.push([group, operation, args]);
    return answer(group, operation, args, call);
  });
  return { value, calls, host, before, after: Date.now() };
}
const writes = (calls) => calls.filter(({ operation }) => ["create", "update"].includes(operation)).map(({ operation, args }) => [operation, ...args]);
/** `moment` is an ISO time taken between `before` and `after` (ms). */
function assertTakenDuring(moment, { before, after }) {
  assert.equal(typeof moment, "string", "a moment is saved");
  assert.equal(new Date(moment).toISOString(), moment);
  assert.ok(Date.parse(moment) >= before && Date.parse(moment) <= after, `${moment} is the run's moment`);
}
const ran = (output, extra = {}) => ({ exitCode: 0, output, seconds: 1, timedOut: false, files: {}, kept: {}, ...extra });

// The learner's work on lesson 3 in Python, and the lessons they passed before: lesson 1 in Python, lesson 2 in
// JavaScript only, and lesson 2 in Python with no code kept.
const work = (extra = {}) => ({
  llm_work: [
    { lesson: "l03", language: "Python", code: "", passed: false, tries: 2, ...extra },
    { lesson: "l01", language: "Python", passed: true, passed_code: "def total(numbers):\n    return sum(numbers)" },
    { lesson: "l02", language: "JavaScript", passed: true, passed_code: "function tally(text) { return {}; }" },
    { lesson: "l02", language: "Python", passed: true, passed_code: "" }
  ]
});
const MEAN = "def mean(xs):\n    return sum(xs) / len(xs)";

test("llm_check runs the learner's code with the code of the lessons they passed before it, in its language", async () => {
  const { host } = await run("llm_check", { work: "1", code: MEAN }, work(), { computer: { run: ran("🎉 4 of 4 checks passed.\n") } });
  assert.deepEqual(host, [["computer", "run", [{ command: "python3 course/check.py l03", files: { "answer.py": MEAN, "lib/l01.py": "def total(numbers):\n    return sum(numbers)" }, seconds: 15 }]]]);
});

test("llm_check keeps passing code on the learner's work, with what the checks said and one more try", async () => {
  const outcome = await run("llm_check", { work: "1", code: MEAN }, work(), { computer: { run: ran("🎉 4 of 4 checks passed.\n") } });
  assert.deepEqual(outcome.value, { celebrate: "🎉 Every check passed!" });
  const [[operation, table, id, { checked, ...values }]] = writes(outcome.calls);
  assert.deepEqual([operation, table, id, values], ["update", "llm_work", "1", { code: MEAN, result: "🎉 4 of 4 checks passed.\n", passed: true, tries: 3, passed_code: MEAN }]);
  assertTakenDuring(checked, outcome);
});

test("llm_check keeps a lesson passed before as passed after a failing try, and its passing code as it was", async () => {
  const output = "❌ mean([2, 4, 6]) should be 4, but it gave 1\n\n1 of 4 checks passed.\n";
  const { value, calls } = await run("llm_check", { work: "1", code: "def mean(xs):\n    return 1" }, work({ passed: true, passed_code: MEAN }), { computer: { run: ran(output, { exitCode: 1 }) } });
  assert.deepEqual(value, { notify: "1 of 4 checks passed. See below what to fix." });
  const [[, , , { checked, ...values }]] = writes(calls);
  assert.equal(typeof checked, "string");
  assert.deepEqual(values, { code: "def mean(xs):\n    return 1", result: output, passed: true, tries: 3 });
});

test("llm_check stops code that runs past its 15 seconds, saying so, and doesn't pass it", async () => {
  const output = "✅ mean([2, 4, 6]) is 4\n";
  const { value, calls } = await run("llm_check", { work: "1", code: MEAN }, work(), { computer: { run: ran(output, { timedOut: true }) } });
  assert.deepEqual(value, { notify: "Not yet: see below what to fix." });
  const [[, , , { checked, ...values }]] = writes(calls);
  assert.equal(typeof checked, "string");
  assert.deepEqual(values, { code: MEAN, result: `${output}\n⏱️ Your code ran for more than 15 seconds, so it was stopped: is there a loop that never ends?`, passed: false, tries: 3 });
});

// A chat with the model: the learner's model trained in Python. The messages a run made, without their moments.
const messages = (calls) => writes(calls).filter(([operation, table]) => operation === "create" && table === "llm_messages").map(([, , { at, ...values }]) => (typeof at === "string" ? values : { ...values, at }));
const learner = { llm_learners: [{ language: "Python", status: "Ready", model: "9", model_language: "Python" }], ...work() };

test("llm_reply keeps the person's words and then the model's reply in their chat, a millisecond apart", async () => {
  const outcome = await run("llm_reply", { learner: "1", text: " The cat " }, learner, { computer: { run: ran("sat by the window and the light.\n") } });
  assert.deepEqual(outcome.value, {});
  assert.deepEqual(messages(outcome.calls), [{ who: "You", text: "The cat" }, { who: "Model", text: "sat by the window and the light." }]);
  const [youAt, modelAt] = writes(outcome.calls).map(([, , values]) => values.at);
  assertTakenDuring(youAt, outcome);
  assert.equal(Date.parse(modelAt) - Date.parse(youAt), 1);
});

test("llm_reply runs the model on the person's words with the code of the lessons they passed", async () => {
  const { host } = await run("llm_reply", { learner: "1", text: "The cat" }, learner, { computer: { run: ran("sat.\n") } });
  assert.deepEqual(host, [["computer", "run", [{
    command: "python3 course/model.py chat",
    files: { "message.txt": "The cat", "lib/l01.py": "def total(numbers):\n    return sum(numbers)" },
    recordFiles: { "model.json": { table: "llm_learners", id: "1", field: "model" } },
    seconds: 20
  }]]]);
});

test("llm_reply answers for a model that stopped with the last thing it said", async () => {
  const { calls } = await run("llm_reply", { learner: "1", text: "The cat" }, learner, { computer: { run: ran("Loading the model\nThe model file is empty.\n", { exitCode: 1 }) } });
  assert.deepEqual(messages(calls), [{ who: "You", text: "The cat" }, { who: "Model", text: "(It couldn't answer: The model file is empty.)" }]);
});

test("llm_reply asks for some words, and keeps nothing, when there are none", async () => {
  const { value, calls, host } = await run("llm_reply", { learner: "1", text: "  " }, learner);
  assert.deepEqual([value, writes(calls), host], [{ notify: "Say something first." }, [], []]);
});

// Training: the learner pressed Train my model (status Training).
const training = (extra = {}) => ({ llm_learners: [{ language: "Python", status: "Training", book: "8", ...extra }] });
const trainInput = { changes: [{ action: "update", changed: ["status"], record: { id: "1" } }] };

test("llm_train without a book says to add one", async () => {
  const { value, calls } = await run("llm_train", trainInput, training({ book: null }));
  assert.deepEqual(value, { trained: [] });
  assert.deepEqual(writes(calls), [["update", "llm_learners", "1", { status: "Problem", note: "Add a book first: a text, Word or PDF file." }]]);
});

test("llm_train with a book that can't be read says why", async () => {
  const unreadable = (group, operation) => (group === "docs" && operation === "text" ? Promise.reject(new Error("That file isn't text, Word or PDF.")) : undefined);
  const { calls } = await run("llm_train", trainInput, training(), {}, unreadable);
  assert.deepEqual(writes(calls), [["update", "llm_learners", "1", { status: "Problem", note: "The book couldn't be read: That file isn't text, Word or PDF." }]]);
});

const book = { docs: { text: { name: "story.txt", text: "Once upon a time.", more: false } } };

test("llm_train that runs too long says so, with the end of what it said", async () => {
  const { calls } = await run("llm_train", trainInput, training(), { ...book, computer: { run: ran("Step 100: loss 2.10\n", { timedOut: true }) } });
  assert.deepEqual(writes(calls), [["update", "llm_learners", "1", { status: "Problem", note: "Training took too long. Step 100: loss 2.10" }]]);
});

test("llm_train that stops says so, with the end of what it said", async () => {
  const { calls } = await run("llm_train", trainInput, training(), { ...book, computer: { run: ran("Traceback: softmax got an empty list\n", { exitCode: 1 }) } });
  assert.deepEqual(writes(calls), [["update", "llm_learners", "1", { status: "Problem", note: "Training stopped. Traceback: softmax got an empty list" }]]);
});
