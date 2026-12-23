import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// Learn to program's scripts at realistic sizes, in the sandbox against fake records (as saving runs a script's tests):
// what each reads stays complete past a page, a batch of changes is worked through whole, and a job's record calls (each
// a read or write through the data gate) don't grow with the lessons it is told of. A read gives at most 100 rows.
const template = () => __testables.TEMPLATES.find((entry) => entry.key === "learn_to_program");
const scriptOf = (key) => template().scripts.find((script) => script.key === key);
const whose = { key: "whose", type: "person", options: { owner: true } };
// The template's tables as an installed app has them (appsTemplateScripts.test.js): a personal one has its owner field.
const tables = () => template().tables.map(({ key, fields, personal }) => ({
  id: `t_${key}`,
  key,
  label: key,
  obsolete: false,
  fields: (personal ? [...fields, whose] : fields).map((field) => ({
    id: `f_${key}_${field.key}`,
    key: field.key,
    label: field.label || field.key,
    type: field.type,
    options: { required: field.required, choices: field.choices, target: field.target && `t_${field.target}`, ...(field.rollup ? { rollup: field.rollup } : {}), ...(field.options?.owner ? { owner: true } : {}) },
    obsolete: false
  }))
}));

/** One run of a script with a test of its own: whether it gave `expect`, and every host call it made. */
async function run(pool, key, scriptTest) {
  const calls = [];
  const counting = { run: (options) => pool.run({ ...options, call: (group, name, args) => (calls.push([group, name, args]), options.call(group, name, args)) }) };
  const { runTests } = createScriptChecks({ pool: counting, ready: null });
  const [result] = await runTests({ ...scriptOf(key), tests: [{ name: key, ...scriptTest }] }, tables());
  return { result, calls, records: calls.filter(([group]) => group === "records") };
}
/** A sandbox pool of one, closed when the test ends. */
function poolFor(context) {
  const pool = createScriptPool({ warm: 1, size: 1 });
  context.after(() => pool.close());
  return pool;
}
const changesOf = (count) => ({ changes: Array.from({ length: count }, (_, index) => ({ action: "update", changed: ["status"], record: { id: String(index + 1) } })) });

test("plan_course plans every course a batch of changes names, all in the run's one ai.work", async (context) => {
  const pool = poolFor(context);
  const course = (goal, status) => ({ goal, language: "Python", level: "I know a little", status });
  const { result, calls } = await run(pool, "plan_course", {
    input: changesOf(3),
    records: { prog_courses: [course("Games", "Planning"), course("Websites", "Planning"), course("Data", "Ready")] },
    ai: { work: {} },
    expect: { planning: ["1", "2"] }
  });
  assert.equal(result.passed, true, JSON.stringify(result));
  const works = calls.filter(([group]) => group === "ai");
  assert.deepEqual(works.map(([, , [work]]) => work.items.map((item) => item.record.id)), [["1", "2"]]);
});

test("write_lessons makes as many record calls for 20 lessons of a course as for 2", async (context) => {
  const pool = poolFor(context);
  const calls = async (count) => {
    const lessons = Array.from({ length: count }, (_, index) => ({ course: "1", unit: "1", title: `Lesson ${index + 1}`, position: 101 + index, status: "Writing" }));
    const { result, records } = await run(pool, "write_lessons", {
      input: changesOf(count),
      records: { prog_courses: [{ title: "Python for games", goal: "Games", language: "Python", status: "Writing" }], prog_units: [{ course: "1", title: "Basics", position: 1 }], prog_lessons: lessons },
      ai: { work: {} },
      expect: { writing: count }
    });
    assert.equal(result.passed, true, JSON.stringify(result));
    return records.length;
  };
  assert.equal(await calls(20), await calls(2));
});

test("clearing a chat longer than a press can clear puts the newest 49 away and says to press again", async (context) => {
  const pool = poolFor(context);
  const messages = (count) => Array.from({ length: count }, (_, index) => ({ who: index % 2 ? "Model" : "You", text: `Line ${index + 1}`, at: new Date(Date.UTC(2026, 5, 1, 10, index)).toISOString() }));
  const long = await run(pool, "llm_clear_chat", { input: null, records: { llm_messages: messages(60) }, expect: { notify: "Cleared the newest 49 messages: press Clear the chat again for the older ones." } });
  assert.equal(long.result.passed, true, JSON.stringify(long.result));
  const away = long.records.filter(([, name]) => name === "markObsolete").map(([, , [, id]]) => Number(id));
  assert.deepEqual(away, Array.from({ length: 49 }, (_, index) => 60 - index), "the newest first, the ones the chat shows");
  assert.equal(long.records.length, 50, "a button's 50 record calls");
  const short = await run(pool, "llm_clear_chat", { input: null, records: { llm_messages: messages(11) }, expect: { notify: "Your chat is cleared." } });
  assert.equal(short.result.passed, true, JSON.stringify(short.result));
  assert.equal(short.records.filter(([, name]) => name === "markObsolete").length, 11);
});

test("a course's lessons done are all found past a hundred done in lessons since put away", async (context) => {
  const pool = poolFor(context);
  // Planned again and again: 100 lessons put away, each done; the one lesson ready now is done too, its progress the last.
  const records = {
    prog_courses: [{ title: "Python for games", goal: "Games", language: "Python", status: "Ready", started: "2026-06-01" }],
    prog_units: [{ course: "1", title: "Basics", position: 1 }],
    prog_lessons: [
      ...Array.from({ length: 100 }, (_, index) => ({ course: "1", unit: "1", title: `Old ${index + 1}`, position: 101 + index, status: "Put away" })),
      { course: "1", unit: "1", title: "Loops", position: 101, status: "New", starter: "x = 0" }
    ],
    prog_progress: Array.from({ length: 101 }, (_, index) => ({ course: "1", lesson: String(index + 1), done: true, tries: 1, finished: new Date(Date.UTC(2026, 5, 1, 10, index)).toISOString() }))
  };
  for (const [key, input, expect] of [
    ["open", { course: "1" }, { notify: "You've done every lesson of this course! 🏆" }],
    ["up_next", null, []],
    ["carry_on", {}, { notify: "You've done every lesson that's ready." }]
  ]) {
    const { result } = await run(pool, key, { input, records, expect });
    assert.equal(result.passed, true, `${key}: ${JSON.stringify(result)}`);
  }
});

test("build_course makes at most the 10 lessons a plan is asked for, leaving out a unit past them", async (context) => {
  const pool = poolFor(context);
  // The bot gave 4 units of 3 lessons, 12 in all: the first 10 are made, the last unit keeps one lesson.
  const plan = ["COURSE: 🎮 Games", ...[1, 2, 3, 4].flatMap((unit) => [`UNIT: Unit ${unit} | About ${unit}`, ...[1, 2, 3].map((lesson) => `LESSON: Lesson ${unit}.${lesson} | write f${unit}${lesson}()`)])].join("\n");
  const { result, records } = await run(pool, "build_course", {
    input: changesOf(1),
    records: { prog_courses: [{ goal: "Games", language: "Python", status: "Planning", plan }] },
    expect: { built: [{ course: "1", units: 4, writing: 10, kept: 0, putAway: 0, status: "Writing" }] }
  });
  assert.equal(result.passed, true, JSON.stringify(result));
  const made = records.filter(([, name, [table]]) => name === "create" && table === "prog_lessons").map(([, , [, values]]) => values.title);
  assert.deepEqual(made, ["Lesson 1.1", "Lesson 1.2", "Lesson 1.3", "Lesson 2.1", "Lesson 2.2", "Lesson 2.3", "Lesson 3.1", "Lesson 3.2", "Lesson 3.3", "Lesson 4.1"]);
});

// A course planned again puts away the lessons its plan leaves out (build_course), and everyone's progress in them goes
// with them (each person's own, which only a job reaches for everyone, as Study's does, D-145): a course's lessons done
// then counts only its lessons, never "12 of 10".
const putAway = (lessons, each) => ({
  prog_courses: [{ title: "Python for games", goal: "Games", language: "Python", status: "Ready" }],
  prog_units: [{ course: "1", title: "Basics", position: 1 }],
  prog_lessons: [
    ...Array.from({ length: lessons }, (_, index) => ({ course: "1", unit: "1", title: `Old ${index + 1}`, position: 101 + index, status: "Put away" })),
    { course: "1", unit: "1", title: "Loops", position: 201, status: "New" }
  ],
  // Each lesson's progress, `each` people's, and one in the lesson that stays.
  prog_progress: [
    ...Array.from({ length: lessons * each }, (_, index) => ({ course: "1", lesson: String(Math.floor(index / each) + 1), done: true, tries: 1 })),
    { course: "1", lesson: String(lessons + 1), done: true, tries: 1 }
  ]
});

test("put_away_progress puts away everyone's progress in the lessons a course's new plan put away, and no other", async (context) => {
  const pool = poolFor(context);
  const { result, records } = await run(pool, "put_away_progress", { input: changesOf(3), records: putAway(3, 4), expect: { progress: 12 } });
  assert.equal(result.passed, true, JSON.stringify(result));
  const away = records.filter(([, name]) => name === "markObsolete").map(([, , [table, id]]) => `${table} ${id}`);
  assert.deepEqual(away, Array.from({ length: 12 }, (_, index) => `prog_progress ${index + 1}`));
});

test("put_away_progress puts away the lessons' progress its run's 200 record calls allow, and says how many are left", async (context) => {
  const pool = poolFor(context);
  // 25 lessons put away, 10 people's progress in each: 19 lessons' 190 fit in 194 calls, a 20th would take 205.
  const note = "6 lessons put away keep their progress: a run puts away what its 200 record calls allow.";
  const { result, records } = await run(pool, "put_away_progress", { input: changesOf(25), records: putAway(25, 10), expect: { progress: 190, left: 6, note } });
  assert.equal(result.passed, true, JSON.stringify(result));
  assert.equal(records.length, 194);
});

// A batch past a run's room: the courses that fit are planned or built, and the rest go to Problem saying to press Plan
// again, so none stays planning (a run past its 200 record calls would fail whole, every course left Planning).
const JOB_CALLS = 200;
const planning = (count, plan = "") => Array.from({ length: count }, (_, index) => ({ goal: `Course ${index + 1}`, language: "Python", status: "Planning", ...(plan ? { plan } : {}) }));
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => String(from + index));

test("plan_course plans the first 30 courses of a batch of 100 and puts the others to Problem to plan again, within its 200 record calls", async (context) => {
  const pool = poolFor(context);
  const { result, records } = await run(pool, "plan_course", { input: changesOf(100), records: { prog_courses: planning(100) }, ai: { work: {} }, expect: { planning: range(1, 30) } });
  assert.equal(result.passed, true, JSON.stringify(result));
  const problems = records.filter(([, name, [, , values]]) => name === "update" && values.status === "Problem");
  assert.deepEqual(problems.map(([, , [, id]]) => id), range(31, 100));
  assert.deepEqual(problems[0][2][2], { status: "Problem", note: "I planned the other courses asked for with it first: press Plan again to plan this one." });
  assert.equal(records.length, 161, "the record calls plan_course makes for a batch of 100");
});

test("build_course builds the courses of a batch its 200 record calls fit, and puts the next to Problem to plan again", async (context) => {
  const pool = poolFor(context);
  // Fifteen new courses of 4 units and 10 lessons: each costs 14 writes and its status, so 13 fit beside the 3 reads.
  const plan = ["COURSE: 🎮 Games", ...[[1, 3], [2, 3], [3, 2], [4, 2]].flatMap(([unit, lessons]) => [`UNIT: Unit ${unit} | About ${unit}`, ...Array.from({ length: lessons }, (_, lesson) => `LESSON: Lesson ${unit}.${lesson + 1} | write f()`)])].join("\n");
  const { result, records } = await run(pool, "build_course", { input: changesOf(15), records: { prog_courses: planning(15, plan) } });
  const { built } = result.got;
  assert.deepEqual(built.map((entry) => entry.later ? [entry.course, "later"] : [entry.course, entry.writing, entry.status]), [
    ...range(1, 13).map((id) => [id, 10, "Writing"]), ["14", "later"], ["15", "later"]
  ]);
  const problems = records.filter(([, name, [, , values]]) => name === "update" && values.status === "Problem");
  assert.deepEqual(problems.map(([, , [, id, values]]) => [id, values]), ["14", "15"].map((id) => [id, { status: "Problem", note: "I built the other courses planned with it first: press Plan again to build this one." }]));
  assert.equal(records.length, JOB_CALLS);
});
