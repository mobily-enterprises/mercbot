import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Learn to program, remade on the ready-made pieces with Make your own LLM folded in: an app made from the old template
// (one screen of courses, its own styled lesson and quiz pages) takes the new version with Has updates and keeps every
// course, lesson and person's progress exactly as they were, each in its place: the courses with how many lessons are
// done, where to carry on, a course's lessons, and a quiz's choices; and it gains the fourteen lessons of the LLM course.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/learnToProgramTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Learn to program takes the new one, keeps its courses and progress, and gains the LLM course", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "l2p-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "learn_to_program");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "learn_to_program");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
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
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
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
