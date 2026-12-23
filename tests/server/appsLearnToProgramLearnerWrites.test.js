import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// What Learn to program keeps of a learner's work as they go (each person's own records): their answers to a quiz, a quiz
// taken again, and "Check my answer" (what goes to the computer, the attempt and their progress, and what Coach is asked
// to explain). A template's own tests compare only what a script returns; these read the record calls and the computer's
// and Coach's calls as the script makes them, the computer a stand-in answering as computer.run does. A moment a script
// takes itself (new Date() in the sandbox) is the sandbox's clock, which no test clock reaches: it is checked to be the
// moment of the run, between the clock read before it and after it.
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
const writes = (calls) => calls.filter(({ operation }) => ["create", "update", "markObsolete"].includes(operation)).map(({ operation, args }) => [operation, ...args]);
/** `moment` is an ISO time taken between `before` and `after` (ms). */
function assertTakenDuring(moment, { before, after }) {
  assert.equal(typeof moment, "string", "a moment is saved");
  assert.equal(new Date(moment).toISOString(), moment);
  assert.ok(Date.parse(moment) >= before && Date.parse(moment) <= after, `${moment} is the run's moment`);
}

const question = { lesson: "1", position: 1, question: "What does return do?", choice_a: "Prints", choice_b: "Gives a value back", choice_c: "Stops", choice_d: "Nothing", answer: "B" };

test("answer keeps a right first pick as right", async () => {
  const { value, calls } = await run("answer", { question: "1", pick: "B" }, { prog_questions: [question] });
  assert.deepEqual(value, {});
  assert.deepEqual(writes(calls), [["create", "prog_answers", { lesson: "1", question: "1", picked: "B", correct: true }]]);
});

test("answer keeps a wrong first pick as wrong", async () => {
  const { calls } = await run("answer", { question: "1", pick: "A" }, { prog_questions: [question] });
  assert.deepEqual(writes(calls), [["create", "prog_answers", { lesson: "1", question: "1", picked: "A", correct: false }]]);
});

test("answer leaves a question's first answer as it was when it's picked again", async () => {
  const { calls } = await run("answer", { question: "1", pick: "A" }, { prog_questions: [question], prog_answers: [{ lesson: "1", question: "1", picked: "B", correct: true }] });
  assert.deepEqual(writes(calls), []);
});

test("quiz taken again puts the lesson's earlier answers away", async () => {
  const records = {
    prog_questions: [question, { ...question, position: 2, question: "What does def do?" }],
    prog_answers: [{ lesson: "1", question: "1", picked: "B", correct: true }, { lesson: "1", question: "2", picked: "A", correct: false }]
  };
  const { value, calls } = await run("quiz", { lesson: "1", mine: "5", again: true }, records);
  assert.deepEqual(value, { go: { screen: "quiz", params: { lesson: "1", id: "1", mine: "5" } } });
  assert.deepEqual(writes(calls), [["markObsolete", "prog_answers", "1"], ["markObsolete", "prog_answers", "2"]]);
});

// Check my answer: a lesson of a Python course, its tests, and the learner's progress in it.
const lessonRecords = (progress = {}) => ({
  prog_courses: [{ goal: "Games", language: "Python", status: "Ready" }],
  prog_lessons: [{ course: "1", unit: "1", title: "Doubles", status: "New", exercise: "Write double(n), which gives back n times 2.", tests: "from solution import *\n\ndef test_doubles_three():\n    assert double(3) == 6" }],
  prog_progress: [{ course: "1", lesson: "1", code: "def double(n):\n    return 0", done: false, tries: 2, ...progress }]
});
const ran = (output, extra = {}) => ({ exitCode: 0, output, seconds: 1, timedOut: false, files: {}, kept: {}, ...extra });
const SOLVED = "def double(n):\n    return n * 2";

test("check runs the learner's code against the lesson's tests on the computer", async () => {
  const { host } = await run("check", { mine: "1", code: SOLVED }, lessonRecords(), { computer: { run: ran("🎉 1 of 1 tests passed.\n") } });
  assert.deepEqual(host, [["computer", "run", [{ command: "cd lesson && python3 ../harness/run.py", files: { "lesson/solution.py": SOLVED, "lesson/test_lesson.py": "from solution import *\n\ndef test_doubles_three():\n    assert double(3) == 6" }, seconds: 15 }]]]);
});

test("check keeps a passing attempt and marks the lesson done, one more try, finished now", async () => {
  const outcome = await run("check", { mine: "1", code: SOLVED }, lessonRecords(), { computer: { run: ran("🎉 1 of 1 tests passed.\n") } });
  const [[, attempts, attempt], [, progresses, id, progress]] = writes(outcome.calls);
  assert.deepEqual([attempts, progresses, id], ["prog_attempts", "prog_progress", "1"]);
  const { at, ...kept } = attempt;
  assert.deepEqual(kept, { lesson: "1", code: SOLVED, passed: true, output: "🎉 1 of 1 tests passed.\n" });
  assertTakenDuring(at, outcome);
  const { finished, ...rest } = progress;
  assert.deepEqual(rest, { code: SOLVED, done: true, tries: 3, last: "1001" });
  assertTakenDuring(finished, outcome);
});

test("check keeps a lesson done before as done after a failing try", async () => {
  const output = "❌ doubles three: double(3) should be 6\n\n0 of 1 tests passed.\n";
  const { calls } = await run("check", { mine: "1", code: "def double(n):\n    return n" }, lessonRecords({ done: true, finished: "2026-06-01T10:00:00.000Z" }), { computer: { run: ran(output, { exitCode: 1 }) }, ai: { work: {} } });
  assert.deepEqual(writes(calls)[1], ["update", "prog_progress", "1", { code: "def double(n):\n    return n", done: true, tries: 3, last: "1001" }]);
});

test("check asks Coach to explain a failing attempt with the exercise, the code and what the tests said", async () => {
  const output = "❌ doubles three: double(3) should be 6\n\n0 of 1 tests passed.\n";
  const code = "def double(n):\n    return n";
  const { value, host } = await run("check", { mine: "1", code }, lessonRecords(), { computer: { run: ran(output, { exitCode: 1 }) }, ai: { work: {} } });
  assert.deepEqual(value, { notify: "0 of 1 tests passed. Coach is looking at what went wrong…" });
  const [, , [work]] = host.find(([group]) => group === "ai");
  assert.deepEqual(work, {
    bot: "default",
    task: "A learner's code didn't pass a programming exercise; the text has the exercise, their code and what the tests said. In 2 to 4 short, kind sentences in plain words, explain what went wrong and give one hint for fixing it. Don't write the corrected code for them. No markdown.",
    items: [{ record: { table: "prog_attempts", id: "1001" }, text: `The exercise: Write double(n), which gives back n times 2.\n\nTheir code:\n${code}\n\nWhat the tests said:\n${output}` }],
    into: "explanation"
  });
});

test("check stops code that runs past its 15 seconds, saying so, and doesn't pass it", async () => {
  const output = "✅ doubles three\n\n🎉 1 of 1 tests passed.\n";
  const words = `${output}\n⏱️ Your code ran for more than 15 seconds, so it was stopped: is there a loop that never ends?`;
  const { value, calls } = await run("check", { mine: "1", code: SOLVED }, lessonRecords(), { computer: { run: ran(output, { timedOut: true }) }, ai: { work: {} } });
  assert.deepEqual(value, { notify: "Not yet. Coach is looking at what went wrong…" });
  const [[, , attempt], [, , , progress]] = writes(calls);
  assert.deepEqual([attempt.passed, attempt.output], [false, words]);
  assert.deepEqual(progress, { code: SOLVED, done: false, tries: 3, last: "1001" });
});

test("check of progress no longer there says so, running nothing and keeping nothing", async () => {
  const { value, calls, host } = await run("check", { mine: "9", code: SOLVED }, lessonRecords());
  assert.deepEqual([value, host, writes(calls)], [{ notify: "That lesson's progress is no longer there." }, [], []]);
});

test("check of a lesson with no tests yet says so, running nothing and keeping nothing", async () => {
  const records = lessonRecords();
  records.prog_lessons[0].tests = "";
  const { value, calls, host } = await run("check", { mine: "1", code: SOLVED }, records);
  assert.deepEqual([value, host, writes(calls)], [{ notify: "That lesson has no tests yet." }, [], []]);
});

// Up next and Carry on: the course they last finished a lesson in comes first, read on its own when it's older than the
// six newest started; its first ready lesson they haven't done is where they carry on.
const sevenCourses = () => ({
  prog_courses: Array.from({ length: 7 }, (_, at) => ({ title: `Course ${at + 1}`, language: "Python", status: "Ready", started: `2026-06-0${at + 1}T09:00:00.000Z` })),
  prog_lessons: [
    { course: "1", title: "Variables", status: "New", position: 1 },
    { course: "1", title: "Loops", status: "New", position: 2, starter: "for" },
    { course: "7", title: "Newest's first", status: "New", position: 1 }
  ],
  prog_progress: [{ course: "1", lesson: "1", done: true, finished: "2026-06-07T10:00:00.000Z", tries: 1 }]
});

test("up_next carries on in the course they last finished a lesson in, though it's older than the six newest started", async () => {
  const { value } = await run("up_next", {}, sevenCourses());
  assert.deepEqual(value, [{ id: "2", title: "Loops", course: "1", course_title: "Course 1" }]);
});

test("carry_on opens the person's own progress in the next lesson, making none, when they have some", async () => {
  const records = sevenCourses();
  records.prog_progress.push({ course: "1", lesson: "2", code: "for i in", done: false, tries: 2 });
  const { value, calls } = await run("carry_on", {}, records);
  assert.deepEqual([value, writes(calls)], [{ go: { screen: "lesson", params: { id: "2", mine: "2" } } }, []]);
});
