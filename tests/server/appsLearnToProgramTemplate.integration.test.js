import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Learn to program, remade on the ready-made pieces with Make your own LLM folded in: an app made from the old template
// (one screen of courses, its own styled lesson and quiz pages) takes the new version with Has updates and keeps every
// course, lesson and person's progress exactly as they were, each in its place: the courses with how many lessons are
// done, where to carry on, a course's lessons, and a quiz's choices; and it gains the fourteen lessons of the LLM course.
const BEFORE = await templateBefore("learnToProgramTemplateBefore.json");

test("an app on the old Learn to program takes the new one, keeps its courses and progress, and gains the LLM course", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "learn_to_program", slug: "l2p-update", before: BEFORE });
  const { gate } = home.apps;
  const course = await gate.create(ctx, "prog_courses", { goal: "Make a quiz game", title: "Python for games", language: "Python", status: "Ready", started: "2026-06-01" });
  const unit = await gate.create(ctx, "prog_units", { course: course.id, position: 1, title: "Basics" });
  const first = await gate.create(ctx, "prog_lessons", { course: course.id, unit: unit.id, position: 1, title: "Variables", goal: "Name things", status: "New" });
  const second = await gate.create(ctx, "prog_lessons", { course: course.id, unit: unit.id, position: 2, title: "Loops", goal: "Do it again", status: "New" });
  await gate.create(ctx, "prog_progress", { course: course.id, lesson: first.id, code: "x = 1", done: true, tries: 2, finished: "2026-06-02T10:00:00.000Z" });
  const question = await gate.create(ctx, "prog_questions", { lesson: second.id, position: 1, question: "What repeats?", choice_a: "A loop", choice_b: "A name", answer: "A", why: "A loop runs again." });
  const tables = ["prog_courses", "prog_units", "prog_lessons", "prog_progress", "prog_questions"];
  const read = async () => Object.fromEntries(await Promise.all(tables.map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every course, lesson and progress exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  // Courses: each with the lessons done, and where to carry on: the first lesson not done.
  assert.deepEqual((await query("learn", "prog_courses_shown")).map((row) => [row.title, row.done, row.lessons]), [["Python for games", 1, 2]]);
  assert.deepEqual((await query("learn", "carry")).map((row) => [row.title, row.course_title]), [["Loops", "Python for games"]]);
  // A course's page: its lessons in order, and the person's progress in it.
  const id = String(course.id);
  assert.deepEqual((await query("course", "lessons", { id })).map((row) => row.title), ["Variables", "Loops"]);
  assert.deepEqual((await query("course", "mine", { id })).map((row) => row.done), [true]);
  // A quiz: the question's choices as rows to tap, the empty ones left out.
  assert.deepEqual(await query("quiz", "choices", { lesson: String(second.id), id: String(question.id) }), [{ letter: "A", text: "A loop" }, { letter: "B", text: "A name" }]);
  // Make your own LLM, now in the app: its fourteen lessons, none started.
  const lessons = await query("llm", "lessons");
  assert.equal(lessons.length, 14);
  assert.deepEqual([lessons[0].title, lessons[0].unit, lessons[0].state], ["Lists and loops", "Code basics", "New"]);
});
