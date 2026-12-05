import assert from "node:assert/strict";
import test from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { homeWithBot } from "../support/studyHomes.mjs";
import { asMember } from "../support/templateTests.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";

// Study planned again on a course many people took (the templates review, 5 Dec): build_course puts away the lessons the
// new plan leaves out with everyone's progress in them (each person's own, which only a job reaches for everyone), within
// a run's 200 record calls. It put each progress away with a call of its own, so 12 people's progress in 25 lessons left
// out (300) passed the run's limit, and the course stayed planning with nothing changed. Now it puts them away by their
// status, and put_away_lessons and put_away_rest put away their progress over as many runs as it takes.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const PEOPLE = 12;
const LEFT_OUT = 25;

test("Study: planned again, a course 12 people took is built in one run, and the 25 lessons it left out go with their 300 progress", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-plan-again");
  const { userId, options } = home;
  const { gate, apps, scripts, watches } = home.apps;
  const actor = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", { allowAi: true });
  assert.deepEqual(errors, []);
  // The course as its people left it, made before the app is published so no job takes any of it until it's planned again.
  const course = await gate.create(ctx, "study_courses", { goal: "Plants", title: "Plants", status: "Planning" });
  const unit = await gate.create(ctx, "study_units", { course: course.id, title: "Seeds", position: 1 });
  const titles = ["Water", ...Array.from({ length: LEFT_OUT }, (_, index) => `Lesson ${index + 1}`)];
  const lessons = await gate.createMany(ctx, "study_lessons", titles.map((title, index) => ({
    course: course.id, unit: unit.id, title, position: 101 + index, status: "New", text: `About ${title}.`
  })));
  const people = [];
  for (let index = 0; index < PEOPLE; index += 1) people.push(await asMember(home, cleanup, `Learner${index}`));
  for (const person of people) {
    await gate.createMany(person, "study_progress", lessons.map((lesson) => ({ course: course.id, lesson: lesson.id, done: true })));
  }
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, options);

  // The bot's new plan keeps only Water.
  await gate.update({ ...ctx, actor: { type: "bot", id: "1", name: "Learner" } }, "study_courses", course.id, {
    plan: "COURSE: Plants\nUNIT: Seeds | How seeds start\nLESSON: Water | Why seeds need water | "
  });
  await earlierTransactionsEnded(knex);
  const due = async () => {
    await earlierTransactionsEnded(knex);
    await scripts.runDue({ matchChanges: watches.matchChanges });
  };
  await due();
  const tables = await home.apps.registry.loadTables(options);
  const statusField = tables.find((table) => table.key === "study_courses").fields.find((field) => field.key === "status").id;
  assert.equal((await gate.get(ctx, "study_courses", course.id))[statusField], "Ready", "built: the run went through");
  // The lessons it left out set off put_away_lessons, which puts away what its run has room for; put_away_rest, every
  // 15 minutes, the rest. Each of its runs is made due as its timetable would, until nothing is left (a few runs).
  await due();
  const rest = await knex("app_scripts").where({ app_id: app.id, key: "put_away_rest", draft: false }).first("id");
  const runs = [];
  for (let run = 0; run < 4; run += 1) {
    await knex("app_scripts").where({ id: rest.id }).update({ next_run_at: new Date(Date.now() - 1000) });
    await due();
    runs.push(...(await knex("app_script_runs").where({ script_id: rest.id }).orderBy("id").select("ok", "error")).slice(runs.length));
  }
  assert.ok(runs.length > 0 && runs.every((entry) => entry.ok), JSON.stringify(runs));
  const titleField = tables.find((table) => table.key === "study_lessons").fields.find((field) => field.key === "title").id;
  assert.deepEqual((await gate.read(ctx, "study_lessons")).records.map((lesson) => lesson[titleField]), ["Water"]);
  const kept = await Promise.all(people.map(async (person) => (await gate.read(person, "study_progress")).records.length));
  assert.deepEqual(kept, Array(PEOPLE).fill(1), "each person keeps only their progress in Water");
});
