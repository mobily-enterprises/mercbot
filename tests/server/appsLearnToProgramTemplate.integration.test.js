import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asMember, asOwner, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Learn to program, remade on the ready-made pieces with Make your own LLM folded in: an app made from the old template
// (one screen of courses, its own styled lesson and quiz pages) takes the new version with Has updates and keeps every
// course, lesson and person's progress exactly as they were, each in its place: the courses with how many lessons are
// done, where to carry on, a course's lessons, and a quiz's choices; and it gains the fourteen lessons of the LLM course.
const BEFORE = await templateBefore("learnToProgramTemplateBefore.json");

test("an app on the old Learn to program takes the new one, keeps its courses and progress, and gains the LLM course", async (context) => {
  const { home, ctx, takeUpdate, records, query } = await oldTemplateApp(context, { key: "learn_to_program", slug: "l2p-update", before: BEFORE });
  const { gate } = home.apps;
  const course = await gate.create(ctx, "prog_courses", { goal: "Make a quiz game", title: "Python for games", language: "Python", status: "Ready", started: "2026-06-01" });
  const unit = await gate.create(ctx, "prog_units", { course: course.id, position: 1, title: "Basics" });
  const first = await gate.create(ctx, "prog_lessons", { course: course.id, unit: unit.id, position: 1, title: "Variables", goal: "Name things", status: "New" });
  const second = await gate.create(ctx, "prog_lessons", { course: course.id, unit: unit.id, position: 2, title: "Loops", goal: "Do it again", status: "New" });
  await gate.create(ctx, "prog_progress", { course: course.id, lesson: first.id, code: "x = 1", done: true, tries: 2, finished: "2026-06-02T10:00:00.000Z" });
  const question = await gate.create(ctx, "prog_questions", { lesson: second.id, position: 1, question: "What repeats?", choice_a: "A loop", choice_b: "A name", answer: "A", why: "A loop runs again." });
  const tables = ["prog_courses", "prog_units", "prog_lessons", "prog_progress", "prog_questions"];
  const before = await records(tables);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(tables), before, "every course, lesson and progress exactly as it was");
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

// A person has one progress in a lesson and one answer to a question (each person's own, D-145), so two taps at once on
// a lesson or an answer, both finding none yet, make one: the lesson and the question are unique among each person's own
// (D-218), and another person's are theirs.
test("Learn to program keeps one progress in a lesson and one answer to a question for each person, however fast they tap", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "l2p-once" });
  const ctx = await asOwner(home);
  const { app } = await home.apps.installTemplate(ctx, "learn_to_program");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const course = await gate.create(ctx, "prog_courses", { goal: "Make a quiz game", title: "Python for games", language: "Python", status: "Ready" });
  const unit = await gate.create(ctx, "prog_units", { course: course.id, position: 1, title: "Basics" });
  const lesson = await gate.create(ctx, "prog_lessons", { course: course.id, unit: unit.id, position: 101, title: "Loops", status: "New" });
  const question = await gate.create(ctx, "prog_questions", { lesson: lesson.id, position: 1, question: "What repeats?", choice_a: "A loop", answer: "A" });
  const twice = (who, table, values) => Promise.allSettled([1, 2].map(() => gate.create(who, table, values)));
  const outcome = (settled) => settled.map((each) => (each.status === "fulfilled" ? "made" : `${each.reason.code}: ${each.reason.message}`)).sort();
  const progress = { course: course.id, lesson: lesson.id, code: "", done: false, tries: 0 };
  const answer = { lesson: lesson.id, question: question.id, picked: "A", correct: true };

  assert.deepEqual(outcome(await twice(ctx, "prog_progress", progress)), ["apps_link_unique_taken: Lesson: that record already has one, and it can have only one.", "made"]);
  assert.deepEqual(outcome(await twice(ctx, "prog_answers", answer)), ["apps_link_unique_taken: Question: that record already has one, and it can have only one.", "made"]);
  const kim = await asMember(home, cleanup, "Kim");
  assert.deepEqual(outcome(await twice(kim, "prog_progress", progress)), ["apps_link_unique_taken: Lesson: that record already has one, and it can have only one.", "made"]);
  assert.deepEqual([(await gate.read(ctx, "prog_progress")).records.length, (await gate.read(kim, "prog_progress")).records.length], [1, 1]);
});

// Make your own LLM's records are each person's own too (D-145): one learner record a person, and one piece of work in a
// lesson for each language, so two taps at once on a language or a lesson, both finding none yet, make one. Each is
// keyed by its `slot`, unique among each person's own (D-218, amended 2026-12-12).
test("Make your own LLM keeps one learner and one piece of work in a lesson and language for each person, however fast they tap", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "l2p-llm-once" });
  const ctx = await asOwner(home);
  const { app } = await home.apps.installTemplate(ctx, "learn_to_program");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const twice = (who, table, values) => Promise.allSettled([1, 2].map(() => gate.create(who, table, values)));
  const outcome = (settled) => settled.map((each) => (each.status === "fulfilled" ? "made" : `${each.reason.code}: ${each.reason.message}`)).sort();
  const taken = "apps_value_unique_taken: Key: another record already has that, and each record's must be different.";
  const learner = { language: "Python", status: "No model yet", slot: "learner" };
  const work = { lesson: "l02", language: "Python", slot: "l02 Python", code: "", passed: false, tries: 0 };

  assert.deepEqual(outcome(await twice(ctx, "llm_learners", learner)), [taken, "made"]);
  assert.deepEqual(outcome(await twice(ctx, "llm_work", work)), [taken, "made"]);
  assert.deepEqual(outcome(await twice(ctx, "llm_work", { ...work, language: "JavaScript", slot: "l02 JavaScript" })), [taken, "made"]);
  const kim = await asMember(home, cleanup, "Kim");
  assert.deepEqual(outcome(await twice(kim, "llm_learners", learner)), [taken, "made"]);
  assert.deepEqual([(await gate.read(ctx, "llm_work")).records.length, (await gate.read(kim, "llm_learners")).records.length], [2, 1]);
});
