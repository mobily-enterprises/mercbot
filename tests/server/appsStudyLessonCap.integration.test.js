import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { runningScreen } from "../../packages/apps/src/shared/library.js";
import { buttonsOf } from "../../packages/apps/src/shared/presses.js";
import { homeWithBot } from "../support/studyHomes.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";

// A Study course holds at most 100 lessons: its page and its unit pages read the course's lessons a page (100) at a time
// for their counts and formulas, so "Add a lesson" on a unit refuses a course's 101st, saying why, and makes nothing. It
// counts by the course's `lessons` roll-up, so a lesson put away (put_away_lessons puts its record away) doesn't count.
// On the test database, through the runtime as the unit page presses it.

const cleanups = [];
let study = null;
before(async () => {
  const knex = await connectTestDatabase();
  const cleanup = { after: (work) => cleanups.push(work) };
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-lesson-cap");
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "member", status: "active" });
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", {});
  assert.deepEqual(errors, []);
  await earlierTransactionsEnded(knex);
  await home.apps.apps.publish(actor, app.slug, {}, home.options);
  const { definition } = await home.apps.apps.get(app.slug, { version: "live" }, home.options);
  // The unit page's "Write it for me", the Add a lesson dialog's button, where it sits on the page as it runs.
  const unitPage = runningScreen(definition.screens.unit, await home.apps.registry.loadTables(home.options));
  const write = buttonsOf(unitPage).find((button) => button.form && button.label === "Write it for me").press;
  study = { home, ctx, app, gate: home.apps.gate, runtime: home.apps.runtime, write };
});
after(async () => {
  while (cleanups.length) await cleanups.pop()();
});

/** A course with one unit holding `kept` lessons and one put away, its record put away as put_away_lessons leaves it. */
async function courseWith(goal, kept) {
  const { gate, ctx } = study;
  const course = await gate.create(ctx, "study_courses", { goal, title: goal, status: "Ready" });
  const unit = await gate.create(ctx, "study_units", { course: course.id, title: "All of it", position: 1 });
  const lesson = (index, status) => ({ course: course.id, unit: unit.id, title: `Lesson ${index}`, position: 101 + index, status });
  await gate.createMany(ctx, "study_lessons", Array.from({ length: kept }, (_, index) => lesson(index, "New")));
  const putAway = await gate.create(ctx, "study_lessons", lesson(kept, "Put away"));
  await gate.markObsolete(ctx, "study_lessons", putAway.id);
  return { course: String(course.id), unit: String(unit.id) };
}

/** Pressing Write it for me on the unit's page with a lesson's words; the page's effects. */
const addLesson = ({ course, unit }) => study.runtime.action(study.ctx, {
  slug: study.app.slug,
  version: "live",
  screen: "unit",
  path: study.write,
  params: { id: unit, course },
  values: { title: "Lesson 100", goal: "The last one" }
});

/** How many lessons the unit's page lists (those not put away), as its query counts them. */
const listed = async ({ course, unit }) => (await study.runtime.query(study.ctx, { slug: study.app.slug, screen: "unit", query: "lessons", params: { id: unit, course } })).total;

test("Study's Add a lesson adds a course's 100th lesson, a lesson put away not counted", async () => {
  const place = await courseWith("Rivers", 99);
  assert.deepEqual((await addLesson(place)).effects, [{ closeDialog: "add_lesson" }, { notify: "Writing your lesson: it shows up here in a moment." }]);
  assert.equal(await listed(place), 100, "the 99 and the new one");
});

test("Study's Add a lesson refuses a course's 101st lesson, saying why, and makes none", async () => {
  const place = await courseWith("Oceans", 100);
  // The dialog stays open with what the person wrote, for them to put a lesson away first.
  assert.deepEqual((await addLesson(place)).effects, [{ notify: "This course has 100 lessons, as many as a course holds: put one away to add another." }]);
  assert.equal(await listed(place), 100, "the 100, and no new one");
});
