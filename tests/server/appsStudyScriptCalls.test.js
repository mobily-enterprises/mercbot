import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// Which record calls two of Study's scripts make, run as their own tests are on the script checks' records: what a run
// writes where what it returns can't tell (an answer kept once, books waiting for lessons), each call as the script makes
// it. The checks' records keep no key and no choices, so what the database itself refuses and keeps is appsStudy's and
// appsStudyBookReading's, appsStudyPlanning's and appsStudyLessons'.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const range = (count, make) => Array.from({ length: count }, (_, index) => make(index));
const run = async (scriptKey, scriptTest) => {
  const { value, calls } = await runTemplateScript(pool, "study", scriptKey, { today: "2026-11-29", ...scriptTest });
  return { value, writes: calls.filter((call) => !["list", "get", "totals", "query"].includes(call.operation)) };
};

test("Study's answer to a question the person already answered writes nothing", async () => {
  const records = {
    study_courses: [{ goal: "How plants grow", title: "Plants 101", status: "Ready" }],
    study_units: [{ course: "1", title: "Seeds", position: 1 }],
    study_lessons: [{ course: "1", unit: "1", title: "Water", position: 101, status: "New" }],
    study_questions: [{ lesson: "1", position: 1, question: "What do seeds drink?", choice_a: "Water", choice_b: "Juice", answer: "A" }],
    study_progress: [{ course: "1", lesson: "1", done: false }],
    study_answers: [{ progress: "1", question: "1", picked: "A", correct: true }]
  };
  const result = await run("answer", { input: { question: "1", pick: "B" }, records });
  assert.deepEqual([result.value, result.writes], [{}, []]);
});

test("Study's put_away_rest leaves books put away waiting while lessons put away still have progress to put away", async () => {
  // 20 lessons put away, 15 people's progress in each: a run puts away 100 of the 300, and the book waits for the rest.
  const records = {
    study_courses: [{ goal: "How plants grow", title: "Plants 101", status: "Ready" }],
    study_units: [{ course: "1", title: "Seeds", position: 1 }],
    study_lessons: range(20, (index) => ({ course: "1", unit: "1", title: `Lesson ${index + 1}`, position: 101 + index, status: "Put away" })),
    study_progress: range(300, (index) => ({ course: "1", lesson: String((index % 20) + 1), done: true })),
    books: [{ title: "Seeds", contents_status: "Put away" }],
    book_parts: range(2, (index) => ({ book: "1", position: index + 1, text: "Seeds wait." }))
  };
  const result = await run("put_away_rest", { input: { at: "2026-11-29T09:15:00.000Z", every: "15min", timeZone: "UTC" }, records });
  assert.deepEqual(result.value, { progress: 100, lessons: 0 });
  assert.deepEqual(result.writes.map((call) => [call.operation, call.args[0], call.args[1].length]), [["markObsoleteMany", "study_progress", 100]]);
});
