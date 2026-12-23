import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { evaluateFormula } from "../../packages/apps/src/shared/formulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { losingTheRace, runTemplateScript } from "../support/templateScripts.mjs";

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
      prog_lessons: [
        { course: "1", unit: "1", title: "Doubles", status: "Fixing", fixes: 2, material: MATERIAL },
        { course: "1", unit: "1", title: "Hello", status: "New" }
      ]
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

test("planned again, a kept lesson still waiting for Coach is sent to be written again, so it never waits for ever", async () => {
  // Its writing or fixing was queued, and Coach's batch then failed (the provider down, the bot archived): nothing will
  // answer it, so Plan again sends it afresh, its status set again for write_lessons to hear.
  const { value, writes } = await run("build_course", {
    input: changed("plan"),
    records: {
      prog_courses: [{ goal: "Games", language: "Python", status: "Planning", plan: "COURSE: 🎮 Games\nUNIT: 🧱 Basics | Values\nLESSON: 👋 Hello | write greet(name)" }],
      prog_units: [{ course: "1", title: "Basics", position: 1 }],
      prog_lessons: [{ course: "1", unit: "1", title: "Hello", position: 101, status: "Fixing", fixes: 1, material: "" }]
    }
  });
  assert.deepEqual(value, { built: [{ course: "1", units: 1, writing: 1, kept: 1, putAway: 0, status: "Writing" }] });
  assert.deepEqual(writes.filter(([, table]) => table === "prog_lessons"), [
    ["update", "prog_lessons", "1", { status: "New" }],
    ["update", "prog_lessons", "1", { status: "Writing", fixes: 0, material: "" }]
  ]);
});

test("build_course gives a kept unit the plan's new description", async () => {
  // Change the course can describe a unit anew under the same title; later lessons and plans are written from it.
  const { writes } = await run("build_course", {
    input: changed("plan"),
    records: {
      prog_courses: [{ goal: "Games", language: "Python", status: "Planning", plan: "COURSE: 🎮 Games\nUNIT: 🧱 Basics | Lists and loops\nLESSON: 👋 Hello | write greet(name)" }],
      prog_units: [{ course: "1", title: "Basics", about: "Values", position: 1 }],
      prog_lessons: [{ course: "1", unit: "1", title: "Hello", position: 101, status: "Ready", fixes: 0 }]
    }
  });
  assert.deepEqual(writes.filter(([, table]) => table === "prog_units"), [["update", "prog_units", "1", { position: 1, about: "Lists and loops" }]]);
});

test("a model whose training can't run on the computer shows the problem, saying why, so Train my model can try again", async () => {
  // No computer answer: computer.run refuses, as it does when the computer is busy or the server is shutting down.
  const { value, writes } = await run("llm_train", {
    input: changed("status"),
    records: { llm_learners: [{ language: "Python", status: "Training", book: { name: "story.txt", size: 10, type: "text/plain" }, whose: "7" }] },
    docs: { text: { name: "story.txt", text: "Once upon a time.", more: false } }
  });
  assert.deepEqual(value, { trained: [] });
  assert.deepEqual(writes.at(-1), ["update", "llm_learners", "1", { status: "Problem", note: "Training couldn't run on the computer: no computer answer for computer.run in this test. Press Train my model to try again." }]);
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

test("a lesson the computer couldn't check shows the problem, saying why, so Write problem lessons again can try again", async () => {
  // No computer answer: computer.run refuses, as it does when the computer is busy or the server is shutting down.
  const { value, writes } = await run("verify_lessons", {
    input: changed("material"),
    records: {
      prog_courses: [{ title: "Games", goal: "Games", language: "Python", status: "Writing" }],
      prog_lessons: [{ course: "1", unit: "1", title: "Doubles", status: "Fixing", fixes: 1, material: MATERIAL }]
    }
  });
  assert.deepEqual(value, { ready: [], fixing: [], problem: ["1"] });
  assert.deepEqual(writes[0], ["update", "prog_lessons", "1", { status: "Problem", check: "The computer couldn't check this lesson: no computer answer for computer.run in this test.", fixes: 0, material: "" }]);
});

test("a course none of whose lessons the computer could check isn't ready: it says why, and so does its learner's chat", async () => {
  // No computer answer: computer.run refuses, as it does when the computer is busy or the server is shutting down.
  const { writes, told } = await run("verify_lessons", {
    input: changed("material"),
    records: {
      prog_courses: [{ title: "Games", goal: "Games", language: "Python", status: "Writing", learner: "5" }],
      prog_lessons: [{ course: "1", unit: "1", title: "Doubles", status: "Fixing", fixes: 1, material: MATERIAL }]
    },
    chat: { tell: { told: true } }
  });
  assert.deepEqual(writes.at(-1), ["update", "prog_courses", "1", { status: "Problem", note: "None of its lessons is ready: 1 lesson couldn't be written or checked. Open the ones that say Problem to see why, and press Write problem lessons again." }]);
  assert.deepEqual(told, [["5", "Your course \"Games\" isn't ready: 1 lesson couldn't be written or checked. Open the course to see why, and press Write problem lessons again."]]);
});

test("a course ready but for a lesson the computer couldn't check tells its learner so, not that it failed its tests", async () => {
  const { writes, told } = await run("verify_lessons", {
    input: changed("material"),
    records: {
      prog_courses: [{ title: "Games", goal: "Games", language: "Python", status: "Writing", learner: "5" }],
      prog_lessons: [
        { course: "1", unit: "1", title: "Doubles", status: "Fixing", fixes: 1, material: MATERIAL },
        { course: "1", unit: "1", title: "Hello", status: "New" }
      ]
    },
    chat: { tell: { told: true } }
  });
  assert.deepEqual(writes.at(-1), ["update", "prog_courses", "1", { status: "Ready" }]);
  assert.deepEqual(told, [["5", "Your course \"Games\" is ready, but 1 lesson couldn't be written or checked: open the course and press Write problem lessons again."]]);
});

test("a course none of whose lessons passed their own tests after fixes isn't ready: it says so, and so does its learner's chat", async () => {
  const { writes, told } = await run("verify_lessons", {
    input: { changes: [{ action: "update", changed: ["material"], record: { id: "1" } }, { action: "update", changed: ["material"], record: { id: "2" } }] },
    records: {
      prog_courses: [{ title: "Games", goal: "Games", language: "Python", status: "Writing", learner: "5" }],
      prog_lessons: [
        { course: "1", unit: "1", title: "Doubles", status: "Fixing", fixes: 2, material: MATERIAL },
        { course: "1", unit: "1", title: "Halves", status: "Fixing", fixes: 2, material: MATERIAL }
      ]
    },
    computer: { run: { exitCode: 0, output: "SOLUTION EXIT 1\nSTART EXIT 1\n", seconds: 1, timedOut: false, files: {}, kept: {} } },
    chat: { tell: { told: true } }
  });
  assert.deepEqual(writes.at(-1), ["update", "prog_courses", "1", { status: "Problem", note: "None of its lessons is ready: 2 lessons couldn't be made to pass their own tests. Open the ones that say Problem to see why, and press Write problem lessons again." }]);
  assert.deepEqual(told, [["5", "Your course \"Games\" isn't ready: 2 lessons couldn't be made to pass their own tests. Open the course to see why, and press Write problem lessons again."]]);
});

test("a course with lessons that failed their own tests and others that couldn't be written or checked says both, joined by and", async () => {
  const { writes, told } = await run("verify_lessons", {
    input: changed("material"),
    records: {
      prog_courses: [{ title: "Games", goal: "Games", language: "Python", status: "Writing", learner: "5" }],
      prog_lessons: [
        { course: "1", unit: "1", title: "Doubles", status: "Fixing", fixes: 2, material: MATERIAL },
        { course: "1", unit: "1", title: "Hello", status: "Problem", fixes: 0 }
      ]
    },
    computer: { run: { exitCode: 0, output: "SOLUTION EXIT 1\nSTART EXIT 1\n", seconds: 1, timedOut: false, files: {}, kept: {} } },
    chat: { tell: { told: true } }
  });
  assert.deepEqual(writes.at(-1), ["update", "prog_courses", "1", { status: "Problem", note: "None of its lessons is ready: 1 lesson couldn't be made to pass its own tests and 1 lesson couldn't be written or checked. Open the ones that say Problem to see why, and press Write problem lessons again." }]);
  assert.deepEqual(told, [["5", "Your course \"Games\" isn't ready: 1 lesson couldn't be made to pass its own tests and 1 lesson couldn't be written or checked. Open the course to see why, and press Write problem lessons again."]]);
});

// Two taps at once both find no record yet; the key (D-218) lets the first's in, and the second finds it rather than
// failing with the key's refusal.
const raced = (scriptKey, table, scriptTest) => runTemplateScript(pool, "learn_to_program", scriptKey, { today: "2026-06-08", ...scriptTest }, losingTheRace(table));
const created = (calls, table) => calls.filter((call) => call.operation === "create" && call.args[0] === table).map((call) => call.args[1]);

test("opening a lesson at the same moment as another tap opens the progress that tap made", async () => {
  const { value } = await raced("open", "prog_progress", { input: { lesson: "1" }, records: { prog_lessons: [{ course: "1", unit: "1", title: "Doubles", status: "New", starter: "def double(n):\n    return 0" }] } });
  assert.deepEqual(value, { go: { screen: "lesson", params: { id: "1", mine: "1001" } } });
});

test("Carry on at the same moment as another tap opens the progress that tap made", async () => {
  const { value } = await raced("carry_on", "prog_progress", {
    input: {},
    records: {
      prog_courses: [{ goal: "Games", title: "Python for games", started: "2026-06-01", status: "Ready" }],
      prog_lessons: [{ course: "1", title: "Variables", position: 1, status: "New", starter: "x = 0" }]
    }
  });
  assert.deepEqual(value, { go: { screen: "lesson", params: { id: "1", mine: "1001" } } });
});

test("an answer tapped twice at once keeps the first, the second answering nothing rather than failing", async () => {
  const { value } = await raced("answer", "prog_answers", { input: { question: "1", pick: "B" }, records: { prog_questions: [{ lesson: "1", position: 1, question: "What?", answer: "B" }] } });
  assert.deepEqual(value, {});
});

test("a language picked twice at once makes the person one learner record, keyed so", async () => {
  const { value, calls } = await raced("llm_start", "llm_learners", { input: { language: "JavaScript" } });
  assert.deepEqual(value, { notify: "🟨 JavaScript it is! Lesson 1 is waiting." });
  assert.deepEqual(created(calls, "llm_learners"), [{ language: "JavaScript", status: "No model yet", slot: "learner" }]);
});

test("an LLM lesson opened twice at once makes the person one piece of work in it, keyed by lesson and language", async () => {
  const { value, calls } = await raced("llm_open", "llm_work", { input: { lesson: "l02" }, records: { llm_learners: [{ language: "Python" }] } });
  assert.deepEqual(value, { go: { screen: "l02", params: { work: "1001" } } });
  assert.deepEqual(created(calls, "llm_work").map((values) => values.slot), ["l02 Python"]);
});

test("a lesson put away when its course was planned again says so when it's opened", async () => {
  const { value } = await run("open", {
    input: { lesson: "1" },
    records: { prog_lessons: [{ course: "1", unit: "1", title: "Sums", status: "Put away" }] }
  });
  assert.deepEqual(value, { notify: "That lesson was put away when its course was planned again: open the course for its lessons now." });
});

test("Courses lists every course of the home, past the newest hundred", async () => {
  const courses = Array.from({ length: 101 }, (_, index) => ({ goal: `Course ${index + 1}`, language: "Python", status: "Ready", started: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10) }));
  const { value } = await run("my_courses", { input: null, records: { prog_courses: courses } });
  assert.equal(value.length, 101);
  assert.deepEqual(value.at(-1), { id: "1", title: "Course 1", language: "Python", status: "Ready", lessons: 0, ready: 0, done: 0 });
});

test("Courses counts each course's lessons and the person's done ones past the hundred groups a page of totals answers", async () => {
  // Course 1, the oldest, has the fewest lessons and lessons done: counted for every course in one page of totals, it's
  // the one left out (a page answers the 100 largest groups).
  const sizeOf = (index) => (index ? 2 : 1);
  const courses = Array.from({ length: 101 }, (_, index) => ({ goal: `Course ${index + 1}`, language: "Python", status: "Ready", started: new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10), lessons: sizeOf(index), ready: sizeOf(index) }));
  const lessons = courses.flatMap((_, index) => Array.from({ length: sizeOf(index) }, () => ({ course: String(index + 1), unit: "1", title: "A lesson", status: "New" })));
  const progress = lessons.map((lesson, index) => ({ course: lesson.course, lesson: String(index + 1), done: true }));
  const { value } = await run("my_courses", { input: null, records: { prog_courses: courses, prog_lessons: lessons, prog_progress: progress } });
  assert.deepEqual(value.at(-1), { id: "1", title: "Course 1", language: "Python", status: "Ready", lessons: 1, ready: 1, done: 1 });
  assert.deepEqual(value[0], { id: "101", title: "Course 101", language: "Python", status: "Ready", lessons: 2, ready: 2, done: 2 });
});

test("a model whose retraining failed can still be talked to, as its earlier model is kept", () => {
  const chat = TEMPLATE.definition.screens.model.content.find((part) => part.type === "form" && part.table === "llm_messages");
  // A file field reads as its name in a formula, "" for none (formulas.js).
  const shows = (learner) => evaluateFormula({ data: "map" }, chat.showIf, { data: { learner } });
  assert.equal(shows({ status: "Problem", model: "model.json" }), true);
  assert.equal(shows({ status: "No model yet", model: "" }), false);
});
