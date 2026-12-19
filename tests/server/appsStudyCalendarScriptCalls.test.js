import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { MANY_CALLS } from "../../packages/apps/src/server/scriptChecks.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// What Study's and Calendar's scripts cost a run as a home's records grow (the data pass, 6 Dec 2026), as
// appsTemplateScriptCalls.test.js counts the other templates': each run's record calls, through the script checks' own
// records, with a few records and with a home's hundreds. A read takes at most 100 records, so a read of many rows is
// one for each hundred of them, never one for each course, book or lesson. A job has 200 record calls a run, each record
// a many-call makes or puts away counting as one (scripts.js callCost): a batch past them would fail whole and leave its
// courses planning or its books half put away, so a script takes what fits and says what's left.
const READS = new Set(["list", "get", "totals", "query"]);
const JOB_CALLS = 200;
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

/** One run of a template's script as one of its tests: what it returned, its reads, its writes, and its cost in calls. */
async function run(templateKey, scriptKey, { today = "2026-11-29", ...scriptTest }) {
  const { value, calls } = await runTemplateScript(pool, templateKey, scriptKey, { today, ...scriptTest });
  const counted = calls.map(({ operation, args }) => ({
    operation,
    table: args[0],
    size: MANY_CALLS.has(operation) && Array.isArray(args[1]) ? args[1].length : null,
    args
  }));
  return {
    value,
    reads: counted.filter((call) => READS.has(call.operation)).length,
    writes: counted.filter((call) => !READS.has(call.operation)),
    cost: counted.reduce((sum, call) => sum + (call.size === null ? 1 : Math.max(call.size, 1)), 0)
  };
}

/** A run's writes, counted by "<operation> <table>" (a many-call by its records). */
const writesOf = (result) => result.writes.reduce((counts, call) => {
  const key = `${call.operation} ${call.table}`;
  return { ...counts, [key]: (counts[key] || 0) + (call.size ?? 1) };
}, {});

const range = (count, make) => Array.from({ length: count }, (_, index) => make(index));
/** The reads of `rows` rows, 100 a read, with the one that finds the last page short. */
const pages = (rows) => Math.floor(rows / 100) + 1;
const changesOf = (count) => range(count, (index) => ({ action: "update", changed: ["status"], record: { id: String(index + 1) } }));

// ---- Study: planning and building courses ----

/** `courses` courses planned again, each with its own book of `parts` parts and its `units` units of `lessons` lessons. */
function planningAgain(courses, { parts, units, lessons }) {
  return {
    books: range(courses, (index) => ({ title: `Book ${index + 1}` })),
    book_parts: range(courses * parts, (index) => ({ book: String(Math.floor(index / parts) + 1), position: (index % parts) + 1, heading: `Part ${index + 1}`, summary: "Seeds wait.", text: "Seeds wait for rain." })),
    study_courses: range(courses, (index) => ({ goal: `Plants ${index + 1}`, title: `Plants ${index + 1}`, status: "Planning", book: String(index + 1) })),
    study_units: range(courses * units, (index) => ({ course: String(Math.floor(index / units) + 1), title: `Unit ${index + 1}`, position: (index % units) + 1 })),
    study_lessons: range(courses * units * lessons, (index) => ({
      course: String(Math.floor(index / (units * lessons)) + 1),
      unit: String(Math.floor(index / lessons) + 1),
      title: `Lesson ${index + 1}`,
      position: 101 + (index % lessons),
      status: "New",
      material: "Done."
    }))
  };
}

test("Study's plan_course reads a hundred rows a read, however many courses a batch plans: 1 course or 6, each with its book's 40 parts and 30 lessons", async () => {
  const sizes = { parts: 40, units: 6, lessons: 5 };
  const few = await run("study", "plan_course", { input: { changes: changesOf(1) }, records: planningAgain(1, sizes), ai: { work: {}, picture: {} } });
  const many = await run("study", "plan_course", { input: { changes: changesOf(6) }, records: planningAgain(6, sizes), ai: { work: {}, picture: {} } });
  assert.deepEqual([few.value, many.value], [{ planning: ["1"] }, { planning: ["1", "2", "3", "4", "5", "6"] }]);
  // The courses, their books, the books' parts, their units and their lessons: a read each, and one more each 100 rows.
  assert.deepEqual([few.reads, many.reads], [5, pages(6) + pages(6) + pages(240) + pages(36) + pages(180)]);
  // Each course's plan cleared as it goes to the bot, and nothing else.
  assert.deepEqual(writesOf(many), { "update study_courses": 6 });
});

/** `courses` courses whose plan came back, each of `units` units of `lessons` lessons, none of them made yet. */
function plannedNew(courses, units, lessons) {
  const plan = ["COURSE: Plants", ...range(units, (unit) => [`UNIT: Unit ${unit + 1} | What it covers`, ...range(lessons, (lesson) => `LESSON: Lesson ${unit + 1}.${lesson + 1} | What they learn | `)]).flat()].join("\n");
  return { study_courses: range(courses, (index) => ({ goal: `Plants ${index + 1}`, status: "Planning", plan })) };
}

/**
 * `courses` courses planned again, each with its 6 units of 5 lessons, its new plan keeping every one of them in its
 * place, so building writes only each course's status.
 */
function plannedAgainKept(courses) {
  const plan = plannedNew(1, 6, 5).study_courses[0].plan;
  return {
    study_courses: range(courses, (index) => ({ goal: `Plants ${index + 1}`, status: "Planning", plan })),
    study_units: range(courses * 6, (index) => ({ course: String(Math.floor(index / 6) + 1), title: `Unit ${(index % 6) + 1}`, position: (index % 6) + 1 })),
    study_lessons: range(courses * 30, (index) => {
      const unit = Math.floor((index % 30) / 5);
      return { course: String(Math.floor(index / 30) + 1), unit: String(Math.floor(index / 30) * 6 + unit + 1), title: `Lesson ${unit + 1}.${(index % 5) + 1}`, position: (unit + 1) * 100 + (index % 5) + 1, status: "New", material: "Done." };
    })
  };
}

test("Study's build_course reads a hundred rows a read, however many courses a batch builds: 1 course or 4, each of 6 units of 5 lessons", async () => {
  const few = await run("study", "build_course", { input: { changes: changesOf(1) }, records: plannedAgainKept(1) });
  const many = await run("study", "build_course", { input: { changes: changesOf(4) }, records: plannedAgainKept(4) });
  assert.deepEqual(many.value.built.map((entry) => [entry.writing, entry.kept, entry.putAway, entry.status]), range(4, () => [0, 30, 0, "Ready"]));
  assert.deepEqual(writesOf(many), { "update study_courses": 4 });
  // The courses, their units and their lessons: a read each, and one more each 100 rows.
  assert.deepEqual([few.reads, many.reads], [3, pages(4) + pages(24) + pages(120)]);
});

test("Study's build_course builds the courses of a batch its 200 record calls fit, and puts the next to Problem to plan again", async () => {
  // Six new courses of 6 units of 5 lessons: each costs 36 writes and its status, so five fit beside the 3 reads.
  const result = await run("study", "build_course", { input: { changes: changesOf(6) }, records: plannedNew(6, 6, 5) });
  assert.deepEqual(result.value.built.map((entry) => entry.later ? [entry.course, "later"] : [entry.course, entry.writing, entry.status]), [
    ["1", 30, "Writing"], ["2", 30, "Writing"], ["3", 30, "Writing"], ["4", 30, "Writing"], ["5", 30, "Writing"], ["6", "later"]
  ]);
  assert.deepEqual(writesOf(result), { "create study_units": 30, "create study_lessons": 150, "update study_courses": 6 });
  const problem = result.writes.find((call) => call.operation === "update" && call.args[1] === "6");
  assert.deepEqual(problem.args[2], { status: "Problem", note: "I built the other courses planned with it first: press Plan again to build this one." });
  assert.equal(result.cost, 3 + 5 * 37 + 1);
  assert.ok(result.cost <= JOB_CALLS);
});

/** `units` units added by hand, all planned and waiting to be built, the first `inFirst` in one course, the rest in another. */
const unitsPlanned = (units, inFirst) => ({
  study_courses: [{ goal: "Plants", title: "Plants", status: "Ready" }, { goal: "Trees", title: "Trees", status: "Ready" }],
  study_units: range(units, (index) => ({
    course: index < inFirst ? "1" : "2",
    title: `Unit ${index + 1}`,
    position: index + 1,
    status: "Planning",
    plan: range(6, (step) => `LESSON: 🌱 Step ${step + 1} | What step ${step + 1} teaches | `).join("\n")
  }))
});

test("Study's plan_unit asks the bot for the 25 units of a batch of 100 a run plans, and puts the rest to Problem to plan again", async () => {
  // 100 units added by hand to one course (a watch hands a run at most 100 changes).
  const records = { study_courses: [{ goal: "Plants", title: "Plants", status: "Ready" }], study_units: range(100, (index) => ({ course: "1", title: `Unit ${index + 1}`, position: index + 1, status: "Planning" })) };
  const result = await run("study", "plan_unit", { input: { changes: changesOf(100) }, records, ai: { work: {}, picture: {} } });
  assert.deepEqual(result.value, { planning: range(25, (index) => String(index + 1)) });
  const [later, cleared] = result.writes.map((call) => call.args[1]);
  assert.deepEqual([later.length, later[0], cleared.length], [75, { id: "26", values: { status: "Problem", note: "I planned the other units added with it first: press Plan its lessons again to plan this one." } }, 25]);
  assert.ok(result.cost <= JOB_CALLS);
});

test("Study's build_unit builds the units of a batch of 100 its 200 record calls fit, and puts the rest to Problem to plan again", async () => {
  // A watch hands a run at most 100 changes. 16 units of 6 lessons in one course, the rest in another: each unit built
  // costs its 6 lessons and its update, each left for later its update.
  const result = await run("study", "build_unit", { input: { changes: changesOf(100) }, records: unitsPlanned(100, 16) });
  assert.deepEqual([result.value.built.length, result.value.problems.length], [16, 84]);
  assert.deepEqual(writesOf(result), { "create study_lessons": 96, "update study_units": 16, "updateMany study_units": 84 });
  const problem = result.writes.find((call) => call.operation === "updateMany");
  assert.deepEqual(problem.args[1][0], { id: "17", values: { status: "Problem", note: "I built the other units planned with it first: press Plan its lessons again to build this one." } });
  assert.equal(result.cost, 2 + 16 * 7 + 84);
  assert.ok(result.cost <= JOB_CALLS);
});

// ---- Study: books ----

/** `books` books put away, each with `parts` parts. */
const putAwayBooks = (books, parts) => ({
  books: range(books, (index) => ({ title: `Book ${index + 1}`, contents_status: "Put away" })),
  book_parts: range(books * parts, (index) => ({ book: String(Math.floor(index / parts) + 1), position: (index % parts) + 1, text: "Seeds wait." }))
});

test("Study's put_away_book puts away the books of a batch its 200 record calls fit, each with all its parts, and leaves the rest to put_away_rest", async () => {
  // Three books of 80 parts (the most a book has): the third's parts would take the run past its calls.
  const result = await run("study", "put_away_book", { input: { changes: changesOf(3) }, records: putAwayBooks(3, 80) });
  assert.deepEqual(result.value, { parts: 160, left: 1, note: "1 book put away keeps its parts for now: put_away_rest puts them away within 15 minutes." });
  assert.deepEqual(writesOf(result), { "markObsoleteMany book_parts": 160, "markObsoleteMany books": 2 });
  // The books, how many parts each has, and the parts, 100 a read.
  assert.equal(result.reads, 1 + 1 + pages(160));
  assert.equal(result.cost, 4 + 160 + 2);
});

test("Study's put_away_book reads the same for 3 books of 2 parts as for 30, a read for each hundred parts", async () => {
  const few = await run("study", "put_away_book", { input: { changes: changesOf(3) }, records: putAwayBooks(3, 2) });
  const many = await run("study", "put_away_book", { input: { changes: changesOf(30) }, records: putAwayBooks(30, 2) });
  assert.deepEqual([few.value, many.value], [{ parts: 6 }, { parts: 60 }]);
  assert.deepEqual([few.reads, many.reads], [3, 3]);
});

test("Study's put_away_rest puts away a book put_away_book had no room for, with its 80 parts, once no lesson is left half put away", async () => {
  const records = putAwayBooks(1, 80);
  const result = await run("study", "put_away_rest", { input: {}, records });
  assert.deepEqual(result.value, { progress: 0, lessons: 0, parts: 80, books: 1 });
  assert.deepEqual(writesOf(result), { "markObsoleteMany book_parts": 80, "markObsoleteMany books": 1 });
});

test("Study's read_book makes a book's 80 parts in one call and puts its earlier 80 away in another", async () => {
  // A book read again (Read it again): its text long enough for 80 parts, its earlier 80 parts there.
  const text = range(80, (index) => `Part ${index + 1}. ${"Seeds wait in the soil until rain comes. ".repeat(70)}`).join("\n\n");
  const records = {
    books: [{ title: "Seeds", file: { name: "seeds.txt", size: text.length, type: "text/plain" }, contents_status: "Waiting" }],
    book_parts: range(80, (index) => ({ book: "1", position: index + 1, text: "An earlier part." }))
  };
  const result = await run("study", "read_book", { input: { changes: changesOf(1) }, records, docs: { text: { name: "seeds.txt", text, more: false } }, ai: { work: {} } });
  assert.deepEqual(result.value, { read: [{ book: "1", parts: 80 }] });
  assert.deepEqual(result.writes.map((call) => [call.operation, call.table, call.size]), [
    ["markObsoleteMany", "book_parts", 80],
    ["createMany", "book_parts", 80],
    ["update", "books", null]
  ]);
});

// ---- Study: lessons written again ----

/** `lessons` lessons the bot wrote again, each with an earlier quiz of 4 questions and the progress of `people` people. */
function rewrittenLessons(lessons, people) {
  const quiz = range(4, (index) => `Q: Question ${index + 1}?\nA: Rain\nB: Sun\nC: Snow\nD: Wind\nANSWER: A\nWHY: Seeds wait for rain.`);
  return {
    study_courses: [{ title: "Plants 101", goal: "How plants grow", status: "Writing" }],
    study_units: [{ course: "1", title: "Seeds", position: 1 }],
    study_lessons: range(lessons, (index) => ({ course: "1", unit: "1", title: `Lesson ${index + 1}`, position: 101 + index, status: "Writing", material: `Seeds wait for rain.\nQUIZ\n${quiz.join("\n")}` })),
    study_questions: range(lessons * 4, (index) => ({ lesson: String(Math.floor(index / 4) + 1), position: (index % 4) + 1, question: "Old?", answer: "B" })),
    study_progress: range(lessons * people, (index) => ({ course: "1", lesson: String((index % lessons) + 1), done: true }))
  };
}

test("Study's make_quiz takes the lessons written again whose writes its 200 record calls fit, and leaves the rest Writing for make_quiz_rest", async () => {
  // 8 lessons of a course 20 people took: each costs its 4 old questions, 4 new, 20 people's progress and itself (29),
  // beside 5 reads and room for the course's check (3), so 6 fit.
  const result = await run("study", "make_quiz", { input: { changes: changesOf(8) }, records: rewrittenLessons(8, 20) });
  assert.deepEqual(result.value, {
    written: 6,
    ready: [],
    left: 2,
    note: "2 lessons written keep their earlier quiz and everyone's progress for now: make_quiz_rest makes the new quiz and puts the progress away within 15 minutes."
  });
  assert.deepEqual(writesOf(result), {
    "markObsoleteMany study_questions": 24,
    "createMany study_questions": 24,
    "markObsoleteMany study_progress": 120,
    "update study_lessons": 6
  });
  // The lessons left keep everything: only lessons 1 to 6 are changed, and their own questions and progress put away.
  const records = rewrittenLessons(8, 20);
  const lessonOf = (table, id) => records[table][Number(id) - 1].lesson;
  const putAway = (table) => [...new Set(result.writes.filter((call) => call.operation === "markObsoleteMany" && call.table === table).flatMap((call) => call.args[1].map((id) => lessonOf(table, id))))].sort();
  assert.deepEqual(result.writes.filter((call) => call.operation === "update").map((call) => call.args[1]), ["1", "2", "3", "4", "5", "6"]);
  assert.deepEqual([putAway("study_questions"), putAway("study_progress")], [["1", "2", "3", "4", "5", "6"], ["1", "2", "3", "4", "5", "6"]]);
  assert.equal(result.cost, 5 + 6 * 29 + 1);
  assert.ok(result.cost <= JOB_CALLS);
});

test("Study's make_quiz_rest makes the quiz of the lessons make_quiz left, putting away everyone's progress in them, and readies the course", async () => {
  // The two lessons make_quiz left: lessons 1 to 6 are already made, New.
  const records = rewrittenLessons(8, 20);
  records.study_lessons = records.study_lessons.map((lesson, index) => (index < 6 ? { ...lesson, status: "New" } : lesson));
  const result = await run("study", "make_quiz_rest", { input: { at: "2026-11-29T09:15:00.000Z", every: "15min", timeZone: "UTC" }, records });
  assert.deepEqual(result.value, { written: 2, ready: ["1"] });
  assert.deepEqual(writesOf(result), {
    "markObsoleteMany study_questions": 8,
    "createMany study_questions": 8,
    "markObsoleteMany study_progress": 40,
    "update study_lessons": 2,
    "update study_courses": 1
  });
});

test("Study's make_quiz_rest puts away the progress of a lesson 300 people took across runs, then makes its quiz", async () => {
  // Its writes (4 old questions, 4 new, 300 people's progress, itself) never fit one run's 200 calls: the first run puts
  // away the progress its room allows (200 less its 7 reads and the course's 3), the next makes the quiz and the course
  // ready.
  const records = rewrittenLessons(1, 300);
  const input = { at: "2026-11-29T09:15:00.000Z", every: "15min", timeZone: "UTC" };
  const first = await run("study", "make_quiz_rest", { input, records });
  assert.deepEqual(first.value, {
    written: 0,
    ready: [],
    left: 1,
    note: "1 lesson written keeps its earlier quiz and everyone's progress for now: make_quiz_rest makes the new quiz and puts the progress away within 15 minutes. 190 people's progress in it is put away already, to make room."
  });
  assert.deepEqual(writesOf(first), { "markObsoleteMany study_progress": 190 });
  assert.equal(first.cost, 7 + 190);

  const gone = new Set(first.writes.flatMap((call) => call.args[1]));
  records.study_progress = records.study_progress.map((row, index) => (gone.has(String(index + 1)) ? { ...row, obsolete: true } : row));
  const second = await run("study", "make_quiz_rest", { input, records });
  assert.deepEqual(second.value, { written: 1, ready: ["1"] });
  assert.deepEqual(writesOf(second), {
    "markObsoleteMany study_questions": 4,
    "createMany study_questions": 4,
    "markObsoleteMany study_progress": 110,
    "update study_lessons": 1,
    "update study_courses": 1
  });
});

test("Study's make_quiz_rest takes the lessons waiting longest first, by when they were made", async () => {
  // 9 lessons waiting, the newest (9) first in the store: a run takes 8, lessons 1 to 8.
  const records = rewrittenLessons(9, 1);
  records.study_lessons = [{ id: "9", ...records.study_lessons[8] }, ...records.study_lessons.slice(0, 8).map((lesson, index) => ({ id: String(index + 1), ...lesson }))];
  const result = await run("study", "make_quiz_rest", { input: { at: "2026-11-29T09:15:00.000Z", every: "15min", timeZone: "UTC" }, records });
  assert.deepEqual(result.writes.filter((call) => call.operation === "update").map((call) => call.args[1]), ["1", "2", "3", "4", "5", "6", "7", "8"]);
});

// ---- Study: a lesson's pictures ----

test("Study's draw_picture reads the same for a lesson with no pictures as for one with 5, among a home's 300", async () => {
  const lessonWith = (pictures) => ({
    study_lessons: [{ course: "1", unit: "1", title: "Water", goal: "Why seeds need water", status: "New" }, ...range(59, (index) => ({ course: "1", unit: "1", title: `Lesson ${index + 2}`, status: "New" }))],
    study_pictures: [...range(pictures, (index) => ({ lesson: "1", position: index + 1, caption: `Picture ${index + 1}` })), ...range(300, (index) => ({ lesson: String((index % 59) + 2), position: 1, caption: "Another lesson's" }))]
  });
  const input = { lesson: "1", shows: "A seed drinking rain", caption: "Seeds drink" };
  const none = await run("study", "draw_picture", { input, records: lessonWith(0), ai: { picture: {} } });
  const five = await run("study", "draw_picture", { input, records: lessonWith(5), ai: { picture: {} } });
  assert.deepEqual([none.value.position, five.value.position], [1, 6]);
  assert.deepEqual([none.reads, five.reads], [2, 2]);
  assert.deepEqual([writesOf(none), writesOf(five)], [{ "create study_pictures": 1 }, { "create study_pictures": 1 }]);
});

// ---- Calendar ----

/** A home's calendar: `events` events, each linked in one of 3 calendars. */
const calendarHome = (events) => ({
  calendars: [
    { name: "Family", provider: "Google", colour: "#9fe1e7" },
    { name: "Work", provider: "CalDAV", colour: "#e57373" },
    { name: "School terms", provider: "Calendar feed", colour: "#81c784" }
  ],
  events: range(events, (index) => ({ title: `Event ${index + 1}`, starts: "2026-11-29T09:00:00.000Z", ends: "2026-11-29T10:00:00.000Z", status: "Confirmed" })),
  calendar_events: range(events, (index) => ({ event: String(index + 1), calendar: String((index % 3) + 1), external_id: `x${index + 1}` }))
});

test("Calendar's event page reads the same for an event among 3 as among 300", async () => {
  const few = await run("calendar", "event_calendar", { input: { id: "2" }, records: calendarHome(3) });
  const many = await run("calendar", "event_calendar", { input: { id: "2" }, records: calendarHome(300) });
  assert.deepEqual(many.value, [{ id: "2", name: "Work", provider: "CalDAV", linked: true, words: "Work · CalDAV calendar" }]);
  assert.deepEqual([few.reads, many.reads], [2, 2]);
});

test("Calendar's Change and Remove ask the calendar layer once and write at most the event's place, among 3 events as among 300", async () => {
  for (const events of [3, 300]) {
    const changed = await run("calendar", "change_event", {
      input: { id: "2", title: "Swim", starts: "2026-11-29T16:00:00.000Z", ends: "2026-11-29T17:00:00.000Z", notes: "", place: "7" },
      records: calendarHome(events),
      calendars: { change: { changed: true, notify: "Changed in Work." } }
    });
    assert.deepEqual([changed.value, changed.reads, writesOf(changed)], [{ notify: "Changed in Work." }, 0, { "update events": 1 }], `${events} events`);
    const removed = await run("calendar", "remove_event", { input: { id: "2" }, records: calendarHome(events), calendars: { remove: { removed: true, notify: "Removed from Work." } } });
    assert.deepEqual([removed.value, removed.reads, removed.writes.length], [{ notify: "Removed from Work.", go: { screen: "month" } }, 0, 0], `${events} events`);
  }
});
