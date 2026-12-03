import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// Learn to program's background work and checks, when they fail: what the learner then reads on the course and lesson
// pages, and in their chat with Coach. Each script runs on the script checks' own records (as a template's tests do),
// and its writes and messages are read as it makes them.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());
const TEMPLATE = __testables.TEMPLATES.find((entry) => entry.key === "learn_to_program");

/** One run of the template's script: what it returned, its record writes and what it told people. */
async function run(scriptKey, { input, records, ...answers }) {
  const script = TEMPLATE.scripts.find((entry) => entry.key === scriptKey);
  const writes = [];
  const told = [];
  const watching = {
    run: (job) => pool.run({
      ...job,
      call: (group, operation, args) => {
        if (group === "records" && ["update", "create"].includes(operation)) writes.push([operation, ...args]);
        if (group === "chat") told.push(args);
        return job.call(group, operation, args);
      }
    })
  };
  const { runTests } = createScriptChecks({ pool: watching, ready: null });
  const [result] = await runTests({ ...script, tests: [{ name: "watched", input, records, today: "2026-06-08", ...answers }] }, templateTables(TEMPLATE));
  if (result.error) throw new Error(`${scriptKey}: ${result.error}`);
  return { value: result.got ?? null, writes, told };
}

const changed = (field) => ({ changes: [{ action: "update", changed: [field], record: { id: "1" } }] });
const MATERIAL = "LESSON\nA function is a named recipe.\nQUIZ\nEXERCISE\nWrite double(n).\nSTARTER\ndef double(n):\n    return 0\nSOLUTION\ndef double(n):\n    return n * 2\nTESTS\nfrom solution import *\nEND";

test("a course whose plan Coach can't start shows the problem, saying why, so Plan again can try again", async () => {
  // No ai answer: ai.work refuses, as it does when the app may not use bots or the home's main bot is archived.
  const { writes } = await run("plan_course", {
    input: { changes: [{ action: "create", changed: ["status"], record: { id: "1" } }] },
    records: { prog_courses: [{ goal: "Games", language: "Python", status: "Planning" }] }
  });
  assert.deepEqual(writes.at(-1), ["update", "prog_courses", "1", { status: "Problem", note: "Coach couldn't plan this course: no ai answer for ai.work in this test. Press Plan again." }]);
});

test("a failed answer Coach can't explain says so on the lesson page instead of 'Coach is looking'", async () => {
  const { value, writes } = await run("check", {
    input: { mine: "1", code: "def double(n):\n    return n" },
    records: {
      prog_courses: [{ goal: "Games", language: "Python" }],
      prog_lessons: [{ course: "1", unit: "1", title: "Doubles", status: "New", tests: "from solution import *", exercise: "Write double(n)." }],
      prog_progress: [{ course: "1", lesson: "1", code: "", done: false, tries: 0 }]
    },
    computer: { run: { exitCode: 1, output: "❌ doubles three: double(3) should be 6\n\n0 of 1 tests passed.\n", seconds: 1, timedOut: false, files: {}, kept: {} } }
  });
  assert.deepEqual(value, { notify: "0 of 1 tests passed. See below what the tests said." });
  assert.deepEqual(writes.at(-1), ["update", "prog_attempts", "1001", { explanation: "Coach couldn't look at this one: no ai answer for ai.work in this test. What the tests said is below." }]);
});

test("a course that opens with a lesson that couldn't pass its tests doesn't tell its learner every lesson passed", async () => {
  const { told } = await run("verify_lessons", {
    input: changed("material"),
    records: {
      prog_courses: [{ title: "Games", goal: "Games", language: "Python", status: "Writing", learner: "5" }],
      prog_lessons: [{ course: "1", unit: "1", title: "Doubles", status: "Fixing", fixes: 2, material: MATERIAL }]
    },
    computer: { run: { exitCode: 0, output: "SOLUTION EXIT 1\nSTART EXIT 1\n", seconds: 1, timedOut: false, files: {}, kept: {} } },
    chat: { tell: { told: true } }
  });
  assert.deepEqual(told, [["5", "Your course \"Games\" is ready, but 1 lesson couldn't be made to pass its own tests: open the course and press Write problem lessons again."]]);
});

test("a course whose every lesson passed tells its learner so", async () => {
  const { told } = await run("verify_lessons", {
    input: changed("material"),
    records: {
      prog_courses: [{ title: "Games", goal: "Games", language: "Python", status: "Writing", learner: "5" }],
      prog_lessons: [{ course: "1", unit: "1", title: "Doubles", status: "Writing", fixes: 0, material: MATERIAL }]
    },
    computer: { run: { exitCode: 0, output: "🎉 1 of 1 tests passed.\nSOLUTION EXIT 0\nSTART EXIT 1\n", seconds: 1, timedOut: false, files: {}, kept: {} } },
    chat: { tell: { told: true } }
  });
  assert.deepEqual(told, [["5", "Your course \"Games\" is ready: every lesson passed its tests on the computer. Open it whenever you like! 🎉"]]);
});

const TO_WRITE = { changes: [{ action: "create", changed: ["status"], record: { id: "2" } }, { action: "create", changed: ["status"], record: { id: "3" } }] };

test("lessons Coach can't write turn to Problem, each saying why, instead of being written for ever", async () => {
  // No ai answer: ai.work refuses, as it does when the app may not use bots or the home's main bot is archived.
  const { value, writes } = await run("write_lessons", {
    input: TO_WRITE,
    records: {
      prog_courses: [{ title: "Games", goal: "Games", language: "Python", status: "Writing" }],
      prog_units: [{ course: "1", title: "Basics", position: 1 }],
      prog_lessons: [
        { course: "1", unit: "1", title: "Hello", position: 101, status: "New" },
        { course: "1", unit: "1", title: "Sums", position: 102, status: "Writing" },
        { course: "1", unit: "1", title: "Loops", position: 103, status: "Writing" }
      ]
    }
  });
  assert.deepEqual(value, { writing: 0, problem: ["2", "3"] });
  const why = "Coach couldn't write this lesson: no ai answer for ai.work in this test.";
  assert.deepEqual(writes.slice(0, 2), [
    ["update", "prog_lessons", "2", { status: "Problem", check: why }],
    ["update", "prog_lessons", "3", { status: "Problem", check: why }]
  ]);
});

test("a course with ready lessons whose others Coach can't write is ready with the rest, as when they can't pass their tests", async () => {
  const { writes } = await run("write_lessons", {
    input: TO_WRITE,
    records: {
      prog_courses: [{ title: "Games", goal: "Games", language: "Python", status: "Writing" }],
      prog_units: [{ course: "1", title: "Basics", position: 1 }],
      prog_lessons: [
        { course: "1", unit: "1", title: "Hello", position: 101, status: "New" },
        { course: "1", unit: "1", title: "Sums", position: 102, status: "Writing" },
        { course: "1", unit: "1", title: "Loops", position: 103, status: "Writing" }
      ]
    }
  });
  assert.deepEqual(writes.at(-1), ["update", "prog_courses", "1", { status: "Ready" }]);
});

test("a course none of whose lessons Coach can write shows the problem, saying why and to press Write problem lessons again", async () => {
  const { writes } = await run("write_lessons", {
    input: { changes: [{ action: "create", changed: ["status"], record: { id: "1" } }] },
    records: {
      prog_courses: [{ title: "Games", goal: "Games", language: "Python", status: "Writing" }],
      prog_units: [{ course: "1", title: "Basics", position: 1 }],
      prog_lessons: [{ course: "1", unit: "1", title: "Hello", position: 101, status: "Writing" }]
    }
  });
  assert.deepEqual(writes.at(-1), ["update", "prog_courses", "1", { status: "Problem", note: "Coach couldn't write the lessons: no ai answer for ai.work in this test. Press Write problem lessons again." }]);
});

test("a lesson Coach couldn't write says why when it's opened, not that it failed its own tests", async () => {
  const { value } = await run("open", {
    input: { lesson: "1" },
    records: { prog_lessons: [{ course: "1", unit: "1", title: "Hello", status: "Problem", fixes: 0, check: "Coach couldn't write this lesson: the app may not use bots." }] }
  });
  assert.deepEqual(value, { notify: "Coach couldn't write this lesson: the app may not use bots. Press Write problem lessons again on the course page." });
});

test("Write problem lessons again on a course in Problem has it writing again, its problem gone", async () => {
  const { value, writes } = await run("rewrite", {
    input: { course: "1" },
    records: {
      prog_courses: [{ title: "Games", goal: "Games", language: "Python", status: "Problem", note: "Coach couldn't write the lessons: the app may not use bots. Press Write problem lessons again." }],
      prog_lessons: [{ course: "1", unit: "1", title: "Hello", status: "Problem", fixes: 0 }]
    }
  });
  assert.deepEqual(value, { notify: "Coach is writing them again." });
  assert.deepEqual(writes, [
    ["update", "prog_lessons", "1", { status: "Writing", fixes: 0, material: "" }],
    ["update", "prog_courses", "1", { status: "Writing", note: "" }]
  ]);
});
