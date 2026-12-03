import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// What Learn to program's scripts cost a run as a learner's courses and a batch of lessons grow (the speed pass): each
// run's record calls are counted as the script makes them, through the script checks' own records, as
// appsTemplateScriptCalls.test.js counts the other apps'. Each read is a round trip, one after another.
const READS = new Set(["list", "get", "totals", "query"]);
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());
const template = __testables.TEMPLATES.find((entry) => entry.key === "learn_to_program");

/** One run of a script on `records`, answering `extra` (computer, chat) as a test does: its value, reads and writes. */
async function run(scriptKey, { input, records, today = "2026-11-29", ...extra }) {
  const script = template.scripts.find((entry) => entry.key === scriptKey);
  const calls = [];
  const counting = {
    run: (job) => pool.run({
      ...job,
      call: (group, operation, args) => {
        if (group === "records") calls.push({ operation, table: args[0] });
        return job.call(group, operation, args);
      }
    })
  };
  const { runTests } = createScriptChecks({ pool: counting, ready: null });
  const [result] = await runTests({ ...script, tests: [{ name: "counted", input, records, today, ...extra }] }, templateTables(template));
  if (result.error) throw new Error(`${scriptKey}: ${result.error}`);
  const writes = calls.filter((call) => !READS.has(call.operation)).map((call) => `${call.operation} ${call.table}`);
  return {
    value: result.got ?? null,
    reads: calls.filter((call) => READS.has(call.operation)).length,
    writes: writes.reduce((counts, key) => ({ ...counts, [key]: (counts[key] || 0) + 1 }), {})
  };
}

const range = (count, make) => Array.from({ length: count }, (_, index) => make(index));

/**
 * A learner's `courses` courses (course 1 started first) of `lessons` ready lessons each. The `doneCourses` newest are
 * wholly done, the last lesson finished in the newest; in the course before them the first lesson is done, earlier.
 */
function learner(courses, lessons, doneCourses) {
  const progress = [];
  for (let back = 0; back < doneCourses; back += 1) {
    const course = courses - back;
    for (let step = 0; step < lessons; step += 1) {
      progress.push({ course: String(course), lesson: String((course - 1) * lessons + step + 1), done: true, finished: `2026-11-${String(20 - back).padStart(2, "0")}T10:00:00.000Z` });
    }
  }
  const going = courses - doneCourses;
  progress.push({ course: String(going), lesson: String((going - 1) * lessons + 1), done: true, finished: "2026-11-01T10:00:00.000Z" });
  return {
    prog_courses: range(courses, (index) => ({ goal: "Games", title: `Course ${index + 1}`, language: "Python", status: "Ready", started: `2026-10-${String(index + 1).padStart(2, "0")}` })),
    prog_lessons: range(courses * lessons, (index) => ({ course: String(Math.floor(index / lessons) + 1), unit: "1", title: `Lesson ${index + 1}`, position: 101 + (index % lessons), status: "New", starter: "x = 0" })),
    prog_progress: progress
  };
}

test("Learn to program's up_next and carry_on read the same when the five newest courses are all done as when the newest has a lesson to do", async () => {
  // Course 8 is the newest; with five done, course 3 is where the person carries on, at its second lesson (id 8).
  const going = learner(8, 3, 0);
  const finished = learner(8, 3, 5);
  const next = { few: await run("up_next", { input: null, records: going }), many: await run("up_next", { input: null, records: finished }) };
  assert.deepEqual([next.few.value, next.many.value], [
    [{ id: "23", title: "Lesson 23", course: "8", course_title: "Course 8" }],
    [{ id: "8", title: "Lesson 8", course: "3", course_title: "Course 3" }]
  ]);
  assert.equal(next.many.reads, next.few.reads);
  const carry = { few: await run("carry_on", { input: {}, records: going }), many: await run("carry_on", { input: {}, records: finished }) };
  assert.deepEqual([carry.few.value, carry.many.value], [
    { go: { screen: "lesson", params: { id: "23", mine: "1001" } } },
    { go: { screen: "lesson", params: { id: "8", mine: "1001" } } }
  ]);
  assert.equal(carry.many.reads, carry.few.reads);
});

test("Learn to program's up_next and carry_on find the lesson to do past the first hundred ready lessons of the six newest courses", async () => {
  // Six courses of 30 lessons (180 ready), the five newest done and course 1's all but its last: lesson 30, the last of
  // the ready lessons by place, is next.
  const records = learner(6, 30, 5);
  records.prog_progress.push(...range(28, (index) => ({ course: "1", lesson: String(index + 2), done: true, finished: "2026-11-02T10:00:00.000Z" })));
  assert.deepEqual((await run("up_next", { input: null, records })).value, [{ id: "30", title: "Lesson 30", course: "1", course_title: "Course 1" }]);
  assert.deepEqual((await run("carry_on", { input: {}, records })).value, { go: { screen: "lesson", params: { id: "30", mine: "1001" } } });
});

test("Learn to program's up_next and carry_on carry on in the course last finished in, though six newer courses were started since", async () => {
  // Course 1, started first, is where the person finished a lesson last; courses 2 to 8 were started after it, each with a
  // ready lesson not done. As Study does, course 1's next lesson is offered, not course 8's.
  const records = {
    prog_courses: range(8, (index) => ({ goal: "Games", title: `Course ${index + 1}`, language: "Python", status: "Ready", started: `2026-10-0${index + 1}` })),
    prog_lessons: [
      { course: "1", unit: "1", title: "Water", position: 101, status: "New", starter: "x = 0" },
      { course: "1", unit: "1", title: "Light", position: 102, status: "New", starter: "x = 0" },
      ...range(7, (index) => ({ course: String(index + 2), unit: "1", title: `First of course ${index + 2}`, position: 101, status: "New", starter: "x = 0" }))
    ],
    prog_progress: [{ course: "1", lesson: "1", done: true, finished: "2026-11-27T10:00:00.000Z" }]
  };
  assert.deepEqual((await run("up_next", { input: null, records })).value, [{ id: "2", title: "Light", course: "1", course_title: "Course 1" }]);
  assert.deepEqual((await run("carry_on", { input: {}, records })).value, { go: { screen: "lesson", params: { id: "2", mine: "1001" } } });
});

const MATERIAL = "LESSON\nA function is a named recipe.\nQUIZ\nQ: What does return do?\nA: Gives a value back\nB: Prints\nC: Stops\nD: Nothing\nANSWER: A\nWHY: It hands the value back.\nEXERCISE\nWrite double(n).\nSTARTER\ndef double(n):\n    return 0\nSOLUTION\ndef double(n):\n    return n * 2\nTESTS\nfrom solution import *\nEND";
const PASSES = { run: { exitCode: 0, output: "1 of 1 tests passed.\nSOLUTION EXIT 0\nSTART EXIT 1\n", seconds: 1, timedOut: false, files: {}, kept: {} } };

/** A course being written whose `count` lessons the bot has just fixed, each with the two questions of its last quiz. */
function fixed(count) {
  return {
    prog_courses: [{ goal: "Games", title: "Games", language: "Python", status: "Writing", learner: "5" }],
    prog_lessons: range(count, (index) => ({ course: "1", unit: "1", title: `Lesson ${index + 1}`, position: 101 + index, status: "Fixing", fixes: 1, material: MATERIAL })),
    prog_questions: range(count * 2, (index) => ({ lesson: String(Math.floor(index / 2) + 1), position: (index % 2) + 1, question: "Old?", choice_a: "a", choice_b: "b", choice_c: "c", choice_d: "d", answer: "A" }))
  };
}
const changesOf = (count) => ({ changes: range(count, (index) => ({ action: "update", changed: ["material"], record: { id: String(index + 1) } })) });

test("Learn to program's verify_lessons reads the same for one lesson written as for ten, and puts away each one's old quiz", async () => {
  const one = await run("verify_lessons", { input: changesOf(1), records: fixed(1), computer: PASSES, chat: { tell: { told: true } } });
  const ten = await run("verify_lessons", { input: changesOf(10), records: fixed(10), computer: PASSES, chat: { tell: { told: true } } });
  assert.deepEqual([one.value, ten.value], [
    { ready: ["1"], fixing: [], problem: [] },
    { ready: range(10, (index) => String(index + 1)), fixing: [], problem: [] }
  ]);
  assert.equal(ten.reads, one.reads);
  assert.deepEqual(ten.writes, { "markObsolete prog_questions": 20, "create prog_questions": 10, "update prog_lessons": 10, "update prog_courses": 1 });
});
