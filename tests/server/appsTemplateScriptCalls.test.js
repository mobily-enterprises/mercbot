import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// What the ready-made apps' scripts cost a run as a home's records grow (D-141): each run's record calls are counted as
// the script makes them, through the script checks' own records (the ones a template's tests run on), with a few records
// and with a home's hundreds. A run has 50 record calls (a job 200), so reading the same for a few rows as for hundreds
// is what keeps a script working as the home fills up: its reads don't grow with the rows, and its writes are exactly
// the rows it changes.
const READS = new Set(["list", "get", "totals", "query"]);
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

/**
 * One run of a template's script as one of its tests (its input and records, and what it answers for ai and docs), on
 * 2026-11-29 unless it says another day: what it returned, and its record calls, the reads and the writes apart.
 */
async function run(templateKey, scriptKey, { today = "2026-11-29", ...scriptTest }) {
  const { value, calls: made } = await runTemplateScript(pool, templateKey, scriptKey, { today, ...scriptTest });
  const calls = made.map(({ operation, args }) => ({ operation, table: operation === "query" ? args[0]?.from : args[0], id: args[1] }));
  return {
    value,
    reads: calls.filter((call) => READS.has(call.operation)).length,
    writes: calls.filter((call) => !READS.has(call.operation)),
    calls
  };
}

/** A run's writes, counted by "<operation> <table>". */
const writesOf = (result) => result.writes.map((call) => `${call.operation} ${call.table}`).reduce((counts, key) => ({ ...counts, [key]: (counts[key] || 0) + 1 }), {});

const range = (count, make) => Array.from({ length: count }, (_, index) => make(index));
const DAY = 86400000;
const daysBefore = (today, days) => new Date(Date.parse(`${today}T00:00:00Z`) - days * DAY).toISOString().slice(0, 10);

// ---- Study ----

/** A course with its book, `units` units and `lessons` lessons waiting to be written, spread over the units. */
function writingCourse(lessons, units) {
  return {
    books: [{ title: "Seeds" }],
    book_parts: [{ book: "1", position: 1, heading: "Sleeping seeds", text: "Seeds wait in the soil until rain comes." }],
    study_courses: [{ title: "Plants 101", goal: "How plants grow", book: "1", status: "Writing" }],
    study_units: range(units, (index) => ({ course: "1", title: `Unit ${index + 1}`, position: index + 1 })),
    study_lessons: range(lessons, (index) => ({ course: "1", unit: String((index % units) + 1), title: `Lesson ${index + 1}`, goal: "Learn it", parts: "1", status: "Writing" }))
  };
}
const changesOf = (count) => range(count, (index) => ({ action: "create", changed: ["status"], record: { id: String(index + 1) } }));

test("Study's write_lessons reads the same for 2 lessons to write as for 60 across 6 units", async () => {
  const few = await run("study", "write_lessons", { input: { changes: changesOf(2) }, records: writingCourse(2, 2), ai: { work: {} } });
  const many = await run("study", "write_lessons", { input: { changes: changesOf(60) }, records: writingCourse(60, 6), ai: { work: {} } });
  assert.deepEqual([few.value, many.value], [{ writing: 2 }, { writing: 60 }]);
  assert.equal(many.reads, few.reads);
});

/** `lessons` lessons put away, each with the progress of `people` people. */
function putAwayLessons(lessons, people) {
  return {
    study_courses: [{ title: "Plants 101", goal: "How plants grow", status: "Ready" }],
    study_units: [{ course: "1", title: "Seeds", position: 1 }],
    study_lessons: range(lessons, (index) => ({ course: "1", unit: "1", title: `Lesson ${index + 1}`, status: "Put away" })),
    study_progress: range(lessons * people, (index) => ({ course: "1", lesson: String((index % lessons) + 1), done: true }))
  };
}

test("Study's put_away_lessons reads the same for 2 lessons put away as for 20, and puts away each one's progress", async () => {
  const few = await run("study", "put_away_lessons", { input: { changes: changesOf(2) }, records: putAwayLessons(2, 3) });
  const many = await run("study", "put_away_lessons", { input: { changes: changesOf(20) }, records: putAwayLessons(20, 3) });
  assert.deepEqual([few.value, many.value], [{ progress: 6 }, { progress: 60 }]);
  assert.equal(many.reads, few.reads);
  // Its writes are the rows it puts away, 100 a call: each lesson's progress, then the lessons.
  assert.deepEqual(writesOf(many), { "markObsoleteMany study_progress": 1, "markObsoleteMany study_lessons": 1 });
  assert.deepEqual(many.writes.map((call) => call.id.length), [60, 20]);
});

test("Study's put_away_lessons puts away all 25 lessons put away at once, with each one's progress", async () => {
  const result = await run("study", "put_away_lessons", { input: { changes: changesOf(25) }, records: putAwayLessons(25, 3) });
  assert.deepEqual(result.value, { progress: 75 });
  assert.deepEqual(writesOf(result), { "markObsoleteMany study_progress": 1, "markObsoleteMany study_lessons": 1 });
  assert.deepEqual(result.writes.map((call) => call.id.length), [75, 25]);
});

test("Study's put_away_lessons puts away the lessons its run's 200 record calls allow, and says how many are left", async () => {
  // 25 lessons with 10 people's progress each: a lesson costs 11 writes, so 17 fit beside the run's 4 reads (191 calls).
  const result = await run("study", "put_away_lessons", { input: { changes: changesOf(25) }, records: putAwayLessons(25, 10) });
  assert.deepEqual(result.value, { progress: 170, left: 8, note: "8 lessons put away keep their progress for now: put_away_rest puts it away within 15 minutes." });
  assert.deepEqual(writesOf(result), { "markObsoleteMany study_progress": 2, "markObsoleteMany study_lessons": 1 });
  assert.deepEqual(result.writes.map((call) => call.id.length), [100, 70, 17]);
  // 4 reads and 3 calls putting away 187 records, each record counting as a call: 191 of the run's 200.
  assert.equal(result.calls.length, 7);
  assert.equal(result.calls.reduce((sum, call) => sum + (Array.isArray(call.id) ? call.id.length : 1), 0), 191);
});

/** `count` books whose file was just added. */
const newBooks = (count) => ({ books: range(count, (index) => ({ title: `Book ${index + 1}`, file: { name: `book${index + 1}.txt`, size: 10, type: "text/plain" }, contents_status: "Waiting" })) });
const BOOK_TEXT = { text: { name: "book.txt", text: "Seeds wait in the soil until rain comes.", more: false } };

test("Study's read_book reads the same for 3 books added at once as for 30", async () => {
  const few = await run("study", "read_book", { input: { changes: changesOf(3) }, records: newBooks(3), docs: BOOK_TEXT, ai: { work: {} } });
  const many = await run("study", "read_book", { input: { changes: changesOf(30) }, records: newBooks(30), docs: BOOK_TEXT, ai: { work: {} } });
  assert.deepEqual(few.value.read.map((entry) => entry.parts), [1, 1, 1]);
  assert.deepEqual(many.value.read.map((entry) => entry.parts), [1, 1, 1, ...range(27, () => 0)], "three read a run, the rest left for later");
  assert.equal(many.reads, few.reads);
});

// Since the templates review (fab5522d), build_course puts a lesson the plan leaves out away by its status, a hundred a
// call, and put_away_lessons puts away everyone's progress in it, so a course many people took is built in one run.
const planAgain = () => ({
  study_courses: [{ goal: "How plants grow", status: "Planning", plan: "COURSE: Plants 101\nUNIT: Seeds | How seeds start\nLESSON: Water | Why seeds need water | " }],
  study_units: [{ course: "1", title: "Seeds", position: 1 }],
  study_lessons: [
    { course: "1", unit: "1", title: "Water", position: 101, status: "New", material: "Done." },
    { course: "1", unit: "1", title: "Light", position: 102, status: "New", material: "Done." }
  ],
  // 120 progress rows in Water come before Light's 5.
  study_progress: [...range(120, () => ({ course: "1", lesson: "1", done: true })), ...range(5, () => ({ course: "1", lesson: "2", done: true }))]
});

test("Study's build_course puts away a lesson the plan leaves out by its status in one call, leaving its progress to put_away_lessons", async () => {
  const built = await run("study", "build_course", { input: { changes: changesOf(1) }, records: planAgain() });
  assert.deepEqual(built.value, { built: [{ course: "1", units: 1, writing: 0, kept: 1, putAway: 1, status: "Ready" }] });
  assert.deepEqual(built.writes.map((call) => [call.operation, call.table, call.id]), [
    ["updateMany", "study_lessons", [{ id: "2", values: { status: "Put away" } }]],
    ["update", "study_courses", "1"]
  ]);
});

test("Study's put_away_lessons puts away every progress in the lesson put away, past the first hundred of the course's", async () => {
  const records = planAgain();
  records.study_lessons[1].status = "Put away";
  const result = await run("study", "put_away_lessons", { input: { changes: [{ action: "update", changed: ["status"], record: { id: "2" } }] }, records });
  assert.deepEqual(result.value, { progress: 5 });
  assert.deepEqual(result.writes.filter((call) => call.table === "study_progress").map((call) => call.id).flat(), ["121", "122", "123", "124", "125"]);
});

/** A learner's course of `lessons` lessons with 4 questions each, `done` of them done, and `courses` other courses. */
function learnerHistory(lessons, done, courses) {
  return {
    study_courses: [{ title: "Plants 101", goal: "How plants grow", status: "Ready", started: "2026-11-01" },
      ...range(courses, (index) => ({ title: `Course ${index + 2}`, goal: "More", status: "Ready", started: "2026-10-01" }))],
    study_units: [{ course: "1", title: "Seeds", position: 1 }],
    study_lessons: range(lessons, (index) => ({ course: "1", unit: "1", title: `Lesson ${index + 1}`, position: 101 + index, status: "New", questions: 4 })),
    study_questions: range(lessons * 4, (index) => ({ lesson: String(Math.floor(index / 4) + 1), position: (index % 4) + 1, question: `Q${index}`, choice_a: "a", choice_b: "b", choice_c: "c", choice_d: "d", answer: "A" })),
    study_progress: range(done, (index) => ({ course: "1", lesson: String(index + 1), done: true, finished: "2026-11-20" })),
    study_answers: range(done * 4, (index) => ({ progress: String(Math.floor(index / 4) + 1), question: String(index + 1), picked: "A", correct: true }))
  };
}

test("Study's lesson and course buttons and lists read the same for a short history as for a long one", async () => {
  const few = learnerHistory(4, 1, 1);
  const many = learnerHistory(30, 25, 40);
  // Each with the lesson it acts on the person's next undone one, so both sizes take the same branch.
  for (const [script, inputOf] of [
    ["next", (size) => ({ course: "1", size })],
    ["next", (size) => ({ lesson: String(size), size })],
    ["answer", (size) => ({ question: String(size * 4), pick: "A" })],
    ["finish", (size) => ({ lesson: String(size), today: "2026-11-29" })],
    ["retake", () => ({ lesson: "1" })],
    ["move", () => ({ table: "lessons", id: "1", by: 1 })],
    ["my_courses", () => null],
    ["up_next", () => null],
    ["carry_on", () => null],
    ["quiz_choices", () => ({ id: "1" })]
  ]) {
    const small = await run("study", script, { input: inputOf(2), records: few });
    const big = await run("study", script, { input: inputOf(26), records: many });
    assert.equal(big.reads, small.reads, `${script}'s reads`);
  }
});

test("Study's up_next and carry_on carry on in the course last finished in, though six newer courses were started since", async () => {
  // Course 1, started first, is where the person finished a lesson last; courses 2 to 8 were started after it.
  const records = {
    study_courses: [
      { title: "Plants 101", goal: "How plants grow", status: "Ready", started: "2026-09-01" },
      ...range(7, (index) => ({ title: `Course ${index + 2}`, goal: "More", status: "Ready", started: `2026-10-0${index + 1}` }))
    ],
    study_lessons: [
      { course: "1", title: "Water", position: 101, status: "New" },
      { course: "1", title: "Light", position: 102, status: "New" },
      ...range(7, (index) => ({ course: String(index + 2), title: `First of course ${index + 2}`, position: 101, status: "New" }))
    ],
    study_progress: [{ course: "1", lesson: "1", done: true, finished: "2026-11-27" }]
  };
  const next = await run("study", "up_next", { input: null, records });
  assert.deepEqual(next.value, [{ id: "2", title: "Light", course: "1", course_title: "Plants 101", done: 1, total: 2 }]);
  const carry = await run("study", "carry_on", { input: {}, records });
  assert.deepEqual(carry.value, { go: { screen: "lesson", params: { id: "2" } } });
});

/**
 * A learner's `courses` Study courses (course 1 started first) of 3 lessons each in one unit; the `doneCourses` newest
 * wholly done, the last lesson finished in the newest, and in the course before them its first lesson done, earlier.
 */
function studyLearner(courses, doneCourses) {
  const progress = [];
  for (let back = 0; back < doneCourses; back += 1) {
    const course = courses - back;
    for (let step = 0; step < 3; step += 1) progress.push({ course: String(course), lesson: String((course - 1) * 3 + step + 1), done: true, finished: `2026-11-${20 - back}` });
  }
  const going = courses - doneCourses;
  progress.push({ course: String(going), lesson: String((going - 1) * 3 + 1), done: true, finished: "2026-11-01" });
  return {
    study_courses: range(courses, (index) => ({ title: `Course ${index + 1}`, goal: "More", status: "Ready", started: `2026-10-${String(index + 1).padStart(2, "0")}` })),
    study_units: range(courses, (index) => ({ course: String(index + 1), title: "Seeds", position: 1 })),
    study_lessons: range(courses * 3, (index) => ({ course: String(Math.floor(index / 3) + 1), unit: String(Math.floor(index / 3) + 1), title: `Lesson ${index + 1}`, position: 101 + (index % 3), status: "New" })),
    study_progress: progress
  };
}

test("Study's up_next and carry_on read the same when the five newest courses are all done as when the newest has a lesson to do", async () => {
  // Course 8 is the newest; with five done, course 3 is where the person carries on, at its second lesson (id 8).
  const going = studyLearner(8, 0);
  const finished = studyLearner(8, 5);
  const next = [await run("study", "up_next", { input: null, records: going }), await run("study", "up_next", { input: null, records: finished })];
  assert.deepEqual(next.map((each) => each.value), [
    [{ id: "23", title: "Lesson 23", course: "8", course_title: "Course 8", done: 1, total: 3 }],
    [{ id: "8", title: "Lesson 8", course: "3", course_title: "Course 3", done: 1, total: 3 }]
  ]);
  const carry = [await run("study", "carry_on", { input: {}, records: going }), await run("study", "carry_on", { input: {}, records: finished })];
  assert.deepEqual(carry.map((each) => each.value), [{ go: { screen: "lesson", params: { id: "23" } } }, { go: { screen: "lesson", params: { id: "8" } } }]);
  assert.deepEqual([...next, ...carry].map((each) => each.reads), [5, 5, 5, 5]);
});

/** A course of two units of `size` lessons each, numbered as build_course numbers them; Leaves moved before Seeds. */
function movedUnits(size) {
  return {
    study_courses: [{ title: "Plants 101", goal: "How plants grow", status: "Ready", started: "2026-11-01" }],
    // Seeds was first and Leaves second; Leaves was moved up, so its place is 1 and Seeds' 2.
    study_units: [{ course: "1", title: "Seeds", position: 2 }, { course: "1", title: "Leaves", position: 1 }],
    study_lessons: [
      ...range(size, (index) => ({ course: "1", unit: "1", title: `Seeds ${index + 1}`, position: 101 + index, status: "New" })),
      ...range(size, (index) => ({ course: "1", unit: "2", title: `Leaves ${index + 1}`, position: 201 + index, status: "New" }))
    ]
  };
}

test("Study's move moves a unit by its own place alone, however many lessons the two units have", async () => {
  for (const size of [2, 30]) {
    const moved = await run("study", "move", { input: { table: "units", id: "2", by: -1 }, records: { ...movedUnits(size), study_units: [{ course: "1", title: "Seeds", position: 1 }, { course: "1", title: "Leaves", position: 2 }] } });
    assert.deepEqual(moved.value, {});
    assert.deepEqual(moved.writes.map((write) => [write.operation, write.table, write.id]), [["update", "study_units", "2"], ["update", "study_units", "1"]], `${size} lessons a unit`);
  }
});

test("Study's next, up_next and carry_on go by the units' order, then each unit's lessons' own", async () => {
  const records = movedUnits(2);
  // Leaves' first lesson (id 3) is the course's first, though its own number (201) is after Seeds' (101, 102).
  assert.deepEqual((await run("study", "next", { input: { course: "1" }, records })).value, { go: { screen: "lesson", params: { id: "3" } } });
  assert.deepEqual((await run("study", "up_next", { input: null, records })).value, [{ id: "3", title: "Leaves 1", course: "1", course_title: "Plants 101", done: 0, total: 4 }]);
  assert.deepEqual((await run("study", "carry_on", { input: {}, records })).value, { go: { screen: "lesson", params: { id: "3" } } });
  // Leaves done, Seeds' first comes next.
  const leavesDone = { ...records, study_progress: [{ course: "1", lesson: "3", done: true, finished: "2026-11-20" }, { course: "1", lesson: "4", done: true, finished: "2026-11-21" }] };
  assert.deepEqual((await run("study", "next", { input: { course: "1" }, records: leavesDone })).value, { go: { screen: "lesson", params: { id: "1" } } });
});

test("Study's remove_unit puts away 40 of a unit's lessons a press, says to press again for the rest, then puts the unit away", async () => {
  const unitOf = (live, away) => ({
    study_courses: [{ title: "Plants 101", goal: "How plants grow", status: "Ready" }],
    study_units: [{ course: "1", title: "Seeds", position: 1 }],
    study_lessons: [
      ...range(away, (index) => ({ course: "1", unit: "1", title: `Away ${index + 1}`, position: 101 + index, status: "Put away" })),
      ...range(live, (index) => ({ course: "1", unit: "1", title: `Lesson ${index + 1}`, position: 101 + away + index, status: "New" }))
    ]
  });
  const first = await run("study", "remove_unit", { input: { id: "1" }, records: unitOf(50, 0) });
  assert.deepEqual(first.value, { notify: "Put away 40 lessons of Seeds: press Put it away again for the rest and the unit." });
  assert.deepEqual([first.writes.length, first.writes.every((write) => write.operation === "update" && write.table === "study_lessons")], [40, true]);
  const second = await run("study", "remove_unit", { input: { id: "1" }, records: unitOf(10, 40) });
  assert.deepEqual(second.value, { notify: "Put away Seeds and its 10 lessons.", go: { screen: "course", params: { id: "1" } } });
  assert.deepEqual(second.writes.map((write) => write.operation), [...range(10, () => "update"), "markObsolete"]);
});

/** `lessons` lessons the bot has written, each with an earlier quiz of 4 questions and the progress of `people` people. */
function writtenLessons(lessons, people) {
  const quiz = range(4, (index) => `Q: Question ${index + 1}?\nA: Rain\nB: Sun\nC: Snow\nD: Wind\nANSWER: A\nWHY: Seeds wait for rain.`);
  return {
    study_courses: [{ title: "Plants 101", goal: "How plants grow", status: "Writing" }],
    study_units: [{ course: "1", title: "Seeds", position: 1 }],
    study_lessons: range(lessons, (index) => ({ course: "1", unit: "1", title: `Lesson ${index + 1}`, position: 101 + index, status: "Writing", material: `Seeds wait for rain.\nQUIZ\n${quiz.join("\n")}` })),
    study_questions: range(lessons * 4, (index) => ({ lesson: String(Math.floor(index / 4) + 1), position: (index % 4) + 1, question: "Old?", answer: "B" })),
    study_progress: range(lessons * people, (index) => ({ course: "1", lesson: String((index % lessons) + 1), done: true }))
  };
}

test("Study's make_quiz reads the same for 1 lesson written as for 8, each with an earlier quiz and 3 people's progress", async () => {
  const one = await run("study", "make_quiz", { input: { changes: changesOf(1) }, records: writtenLessons(1, 3) });
  const eight = await run("study", "make_quiz", { input: { changes: changesOf(8) }, records: writtenLessons(8, 3) });
  assert.deepEqual([one.value, eight.value], [{ written: 1, ready: ["1"] }, { written: 8, ready: ["1"] }]);
  // Each lesson's 4 earlier questions and 3 people's progress put away, its 4 new questions and its text; the course ready.
  assert.deepEqual(writesOf(eight), {
    "markObsoleteMany study_questions": 8,
    "createMany study_questions": 8,
    "markObsoleteMany study_progress": 8,
    "update study_lessons": 8,
    "update study_courses": 1
  });
  // The same records the 89 calls of one each wrote: 32 questions put away and 32 made, 24 people's progress put away.
  const rows = (key) => eight.writes.filter((write) => `${write.operation} ${write.table}` === key).reduce((sum, write) => sum + write.id.length, 0);
  assert.deepEqual(["markObsoleteMany study_questions", "createMany study_questions", "markObsoleteMany study_progress"].map(rows), [32, 32, 24]);
  assert.deepEqual([one.reads, eight.reads], [6, 6]);
});

// ---- Shopping ----

/** A home's shopping: `items` items, `wants` of them on the list, each bought twice a week apart, long ago. */
function pantry(items, wants, { today = "2026-11-29" } = {}) {
  return {
    shopping_units: [{ name: "carton" }],
    shopping_shops: [{ name: "Coles", position: 1 }],
    shopping_items: [{ name: "Milk", unit: "1", section: "Dairy" }, ...range(items - 1, (index) => ({ name: `Thing ${index}`, section: "Pantry" }))],
    shopping_item_shops: [{ item: "1", shop: "1", preference: 1 }],
    shopping_wants: range(wants, (index) => ({ name: index === wants - 1 ? "Milk" : `Thing ${index}`, item: index === wants - 1 ? "1" : String(index + 2), amount: 1, added: today, done: false, removed: false })),
    shopping_purchases: range(items * 2, (index) => ({ item: String((index % items) + 1), amount: 12, bought_on: daysBefore(today, 400 - 7 * Math.floor(index / items)) })),
    list_items: range(Math.min(items, 30), (index) => ({ kind: "shopping", title: `Thing ${index}` }))
  };
}

test("Shopping's take_off reads the same with 5 things on the list as with 250", async () => {
  const few = await run("shopping_list", "take_off", { input: { item: "Milk" }, records: pantry(10, 5) });
  const many = await run("shopping_list", "take_off", { input: { item: "Milk" }, records: pantry(300, 250) });
  assert.deepEqual([few.value, many.value], [{ notify: "Taken off the list: Milk." }, { notify: "Taken off the list: Milk." }]);
  assert.equal(many.reads, few.reads);
});

test("Shopping's to_buy says whether more is running low in one read, the purchases' query, with 5 things on the list as with 250", async () => {
  const more = "More is running low than this: only the 100 soonest due are worked out. Buy some of these and the rest show.";
  const few = await run("shopping_list", "to_buy", { input: { only: "more" }, records: pantry(10, 5) });
  // 300 items, each bought long ago: more than the 100 soonest due the query works out are running low.
  const many = await run("shopping_list", "to_buy", { input: { only: "more" }, records: pantry(300, 250) });
  assert.deepEqual([few.value, many.value], [[], [{ text: more }]]);
  assert.deepEqual([few.calls, many.calls].map((calls) => calls.map((call) => `${call.operation} ${call.table}`)), [["query shopping_purchases"], ["query shopping_purchases"]]);
  // The same as the whole to-buy list's last row says, for the app's bot.
  assert.deepEqual((await run("shopping_list", "to_buy", { input: {}, records: pantry(300, 250) })).value.at(-1), { item: null, amount: null, unit: "", why: "More running low", when: more });
});

test("Shopping's shop run and a shop's way round find where each of 500 things on the list is sold, a hundred things a read", async () => {
  // 500 things on the list, each sold at Coles: the items' ids go to the store as parameters, never in the filter's text,
  // which past about 495 ids was too big to read (Exceeded maxAstNodes).
  const records = { ...pantry(501, 500), shopping_item_shops: range(501, (index) => ({ item: String(index + 1), shop: "1", preference: 1, area: "Aisle 1" })) };
  for (const [script, input] of [["shop_run", { shops: "1" }], ["shop_route", { shop: "1" }]]) {
    const result = await run("shopping_list", script, { input, records: structuredClone(records) });
    const rows = Array.isArray(result.value) ? result.value : [];
    assert.equal(rows.filter((row) => row.shop === "Coles" || row.area === "Aisle 1").length, 500, `${script}: ${JSON.stringify(result.value).slice(0, 300)}`);
    assert.equal(result.calls.filter((call) => call.table === "shopping_item_shops").length, 10, `${script}: 5 reads of 100 things, each with its page after`);
  }
});

test("Shopping's and Meal planner's buttons read the same for a few items and purchases as for a home's hundreds", async () => {
  const few = pantry(10, 5);
  const many = pantry(300, 60);
  for (const [app, script, input] of [
    ["shopping_list", "add", { text: "2 milk" }],
    ["shopping_list", "add", { text: "mangoes" }],
    ["shopping_list", "bought", { id: "1" }],
    ["shopping_list", "bought", { item: "1", shop: "1" }],
    ["shopping_list", "import_old_list", {}],
    ["shopping_list", "opened", { id: "1" }],
    ["shopping_list", "used_up", { id: "1" }],
    ["meal_planner", "add_to_list", { text: "2 milk" }],
    ["meal_planner", "bought", { id: "1" }]
  ]) {
    const small = await run(app, script, { input, records: structuredClone(few) });
    const big = await run(app, script, { input, records: structuredClone(many) });
    assert.equal(big.reads, small.reads, `${app}.${script}(${JSON.stringify(input)})'s reads`);
  }
});

test("Shopping's and Meal planner's Put back read the same for a few purchases as for a home's hundreds", async () => {
  const ticked = (records) => ({ ...records, shopping_wants: [{ ...records.shopping_wants[0], done: true, bought_on: "2026-11-29" }, ...records.shopping_wants.slice(1)] });
  for (const app of ["shopping_list", "meal_planner"]) {
    const small = await run(app, "put_back", { input: { id: "1" }, records: ticked(pantry(10, 5)) });
    const big = await run(app, "put_back", { input: { id: "1" }, records: ticked(pantry(300, 60)) });
    assert.equal(big.reads, small.reads, `${app}'s reads`);
  }
});

// ---- The other apps' scripts ----

test("Plant care's Watered and its Undo read the same for a plant watered 3 times as for one watered 300 times", async () => {
  const plant = (times) => ({
    plants: [{ name: "Fern", water_every_days: 7, last_watered: "2026-11-22" }],
    plant_waterings: range(times, (index) => ({ plant: "1", watered_on: daysBefore("2026-11-22", 7 * index) }))
  });
  for (const script of ["watered", "not_watered"]) {
    const small = await run("plants", script, { input: { id: "1" }, records: plant(3) });
    const big = await run("plants", script, { input: { id: "1" }, records: plant(300) });
    assert.equal(big.reads, small.reads, `${script}'s reads`);
  }
});

test("Budget's month and Pocket money's children read the same for a few transactions as for thousands", async () => {
  const budget = (count) => ({
    budget_categories: [{ name: "Food", kind: "Needs", monthly_limit: 50000 }, { name: "Fun", kind: "Wants" }],
    transactions: range(count, (index) => ({ on: daysBefore("2026-11-29", index % 60), description: `Spent ${index}`, category: String((index % 2) + 1), direction: "Out", amount: 1000 }))
  });
  assert.equal((await run("budget", "month_categories", { records: budget(2000) })).reads, (await run("budget", "month_categories", { records: budget(5) })).reads);
  const kids = (count) => ({
    kids: [{ name: "Ada", goal: 5000 }, { name: "Ben" }],
    money_moves: range(count, (index) => ({ kid: String((index % 2) + 1), on: daysBefore("2026-11-29", index % 300), kind: index % 3 ? "Pocket money" : "Spent", amount: 200 }))
  });
  assert.equal((await run("pocket_money", "kids_money", { records: kids(2000) })).reads, (await run("pocket_money", "kids_money", { records: kids(5) })).reads);
});

test("Expenses' rule on a claim's items reads the same for a claim of 2 items as for one of 300", async () => {
  const claim = (count) => ({
    expense_claims: [{ title: "Trip", status: "Approved" }],
    expense_items: range(count, (index) => ({ claim: "1", spent_on: "2026-11-01", description: `Item ${index}`, amount: 100 }))
  });
  const input = (records) => ({ record: { ...records.expense_items[0], amount: 200 }, previous: records.expense_items[0], actor: { type: "person", id: "2", role: "member" } });
  const small = await run("expenses", "claim_items_settled", { input: input(claim(2)), records: claim(2) });
  const big = await run("expenses", "claim_items_settled", { input: input(claim(300)), records: claim(300) });
  assert.equal(small.value.refuse, "Trip is approved: only an owner or admin of this home adds to it or changes what it claims.");
  assert.equal(big.reads, small.reads);
});

// ---- Rules that keep one of a kind ----

test("the Habit tracker's rule reads once per tick, for a habit ticked on 3 days as for one ticked on 300, and refuses a second tick that day", async () => {
  const ticked = (days) => ({
    habits: [{ name: "Walk", active: true }],
    habit_checks: range(days, (index) => ({ habit: "1", day: daysBefore("2026-11-29", index) }))
  });
  const again = { action: "create", record: { habit: "1", day: "2026-11-29" }, actor: { type: "person", id: "2", name: "Pat" } };
  const small = await run("habits", "one_tick_a_day", { input: again, records: ticked(3) });
  const big = await run("habits", "one_tick_a_day", { input: again, records: ticked(300) });
  assert.deepEqual([small.value, big.value], [
    { refuse: "This habit is already ticked for that day: each habit is ticked once a day." },
    { refuse: "This habit is already ticked for that day: each habit is ticked once a day." }
  ]);
  assert.deepEqual([small.reads, big.reads, big.writes.length], [1, 1, 0]);
});

test("Room bookings' rule reads once per booking, for a room booked 3 times as for one booked 300 times, and refuses an overlap", async () => {
  const hour = (index) => new Date(Date.parse("2026-12-01T00:00:00.000Z") + index * 3600000).toISOString();
  const booked = (count) => ({
    rooms: [{ name: "Atlas", seats: 8 }],
    room_bookings: range(count, (index) => ({ room: "1", title: `Meeting ${index + 1}`, starts: hour(index), ends: hour(index + 1) }))
  });
  const overlapping = { action: "create", record: { room: "1", title: "Planning", starts: hour(1.5), ends: hour(2.5) }, actor: { type: "person", id: "2", name: "Pat" } };
  const small = await run("room_bookings", "no_double_booking", { input: overlapping, records: booked(3) });
  const big = await run("room_bookings", "no_double_booking", { input: overlapping, records: booked(300) });
  assert.deepEqual([small.value, big.value], [
    { refuse: "This room is already booked at that time, for Meeting 2: pick another time or another room." },
    { refuse: "This room is already booked at that time, for Meeting 2: pick another time or another room." }
  ]);
  assert.deepEqual([small.reads, big.reads, big.writes.length], [1, 1, 0]);
});
