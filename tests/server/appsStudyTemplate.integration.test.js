import assert from "node:assert/strict";
import test, { after, before, describe, mock } from "node:test";
import { botDirectoryOf } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { homeWithBot } from "../support/studyHomes.mjs";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";

// Study, reshaped onto the platform's pieces and theme: an app made from the old template (courses on a list, a
// quiz of coloured buttons) takes the new version with Has updates and keeps its books, courses, lessons and the
// person's own progress, each showing where it should: the course as a card with its lessons done, the tile to carry
// on where they left off, the book on the shelf and the quiz's choices.
const BEFORE = await templateBefore("studyTemplateBefore.json");

// The old app, installed, published and given its records in the suite's hook; the test is the update and what shows.
// Time limit: 25 s, the suite's own: the run's 10 s for each test bounds a suite too, its hook and its test together, so
// the test's own 20 s never applied, and a busy whole run stopped the suite at 10 s with its update half done (its
// after hooks tearing the home down under it). The hook's install and publish took 1.1 to 1.4 s alone, the suite 3.4 to
// 5.2 s alone and 6.6 s beside five of the slowest files (f38-load1.log), 22 Dec 2026: the test's 20 s and the hook's.
describe("an app on the old Study", { timeout: 25_000 }, () => {
  const cleanup = cleanupStack({ after });
  let home, ctx, app, takeUpdate, book, course, unit, water, light, question;
  before(async () => {
    cleanup.after(() => mock.timers.reset());
    const records = (knex) => botDirectoryOf(knex);
    const prepare = async (made, knex) => {
      await knex("bots").insert({ workspace_id: made.workspaceId, made_by: made.userId, name: "Otto", color: "#1E86FC", is_main: true });
    };
    ({ home, ctx, app, takeUpdate } = await oldTemplateApp({ after: cleanup.after, mock }, { key: "study", slug: "study-update", before: BEFORE, records, prepare }));
    // Installed while the template was the old one, then published, with a book, a course and the person's progress on it.
    const { gate } = home.apps;
    book = await gate.create(ctx, "books", { title: "Plants for Beginners", author: "Mira Green", contents_status: "Reading" });
    course = await gate.create(ctx, "study_courses", { goal: "How plants grow", title: "Plants 101", book: book.id, level: "Just starting", started: "2026-11-20", status: "Ready", archived: false });
    unit = await gate.create(ctx, "study_units", { course: course.id, position: 1, title: "Seeds", about: "How seeds start" });
    water = await gate.create(ctx, "study_lessons", { course: course.id, unit: unit.id, position: 101, title: "Water", status: "New", text: "Seeds drink." });
    light = await gate.create(ctx, "study_lessons", { course: course.id, unit: unit.id, position: 102, title: "Light", status: "New", text: "Plants love light." });
    question = await gate.create(ctx, "study_questions", { lesson: light.id, position: 1, question: "What do leaves catch?", choice_a: "Sunlight", choice_b: "Rain", choice_c: "", choice_d: "Snow", answer: "A", why: "Leaves catch sunlight." });
    await gate.create(ctx, "study_progress", { course: course.id, lesson: water.id, done: true, finished: "2026-11-27" });
  });

  // Time limit: 20 s, its own: the template's update, its behaviour, is its work, and with it Study's scripts' own
  // tests run as its new version is saved and published; measured 9.9 s with 10 files at a time (tl-diag-node.log),
  // 8.2 s with 12 (tl-node.log) and 5.2 s with 9 (tl-node-rerun.log), 12 Dec 2026.
  test("takes the new one and keeps its books, courses and progress, each where it shows", { timeout: 20_000 }, async () => {
    const result = await takeUpdate();
    assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
    const read = (screen, query, params = {}) => home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params });

    // Learn: the course is a card with the person's own lessons done, and the tile carries on at the next lesson.
    const [card] = (await read("learn", "study_courses_shown")).records;
    assert.deepEqual([card.id, card.title, card.status, card.done, card.lessons], [String(course.id), "Plants 101", "Ready", 1, 2]);
    const [carry] = (await read("learn", "carry")).records;
    assert.deepEqual([carry.id, carry.title, carry.course_title, carry.done, carry.total], [String(light.id), "Light", "Plants 101", 1, 2]);
    // Books: its shelf and its page, its state in plain words.
    assert.deepEqual((await read("books", "books_shown")).records.map((row) => row.title), ["Plants for Beginners"]);
    const page = (await read("book", "book", { id: book.id })).record;
    assert.deepEqual([page.title, page.author, page.contents_status], ["Plants for Beginners", "Mira Green", "Reading"]);
    // The course, its unit and its lessons as they were, the lesson's own quiz asked with its choices lettered.
    assert.deepEqual([(await read("course", "units", { id: course.id })).records.map((row) => row.title), (await read("unit", "lessons", { id: unit.id })).records.map((row) => row.title)], [["Seeds"], ["Water", "Light"]]);
    assert.deepEqual((await read("quiz", "choices", { lesson: light.id, id: question.id })).records, [{ letter: "A", text: "Sunlight" }, { letter: "B", text: "Rain" }, { letter: "D", text: "Snow" }]);
    assert.deepEqual((await read("course", "done", { id: course.id })).totals.map((group) => group.count), [1], "the person's progress is kept");
  });
});

// Learner, asked how a course is going, read the course's "Lessons to write" as its total: build_course sets it to that
// planning round's lessons, and a unit added later (build_unit) adds lessons without changing it, so a course of 19
// lessons was said to have 15. Its brief names the course's field that counts the lessons not put away.
test("Study's brief points Learner at the course's lesson total, which counts a unit's lessons added after planning and not the ones put away", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-total");
  const { gate, apps, scripts, registry } = home.apps;
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", { allowAi: true });
  assert.deepEqual(errors, []);
  // A course planned with 15 lessons in 3 units, one more lesson put away, and a fourth unit added since, its plan back.
  const course = await gate.create(ctx, "study_courses", { goal: "Plants", title: "Plants", status: "Ready", to_write: 15 });
  for (const position of [1, 2, 3]) {
    const unit = await gate.create(ctx, "study_units", { course: course.id, title: `Unit ${position}`, position });
    await gate.createMany(ctx, "study_lessons", [1, 2, 3, 4, 5].map((step) => ({ course: course.id, unit: unit.id, position: position * 100 + step, title: `Lesson ${position}.${step}`, status: "New" })));
  }
  const old = await gate.create(ctx, "study_units", { course: course.id, title: "Old unit", position: 5 });
  await gate.create(ctx, "study_lessons", { course: course.id, unit: old.id, position: 501, title: "Left out", status: "Put away" });
  const added = await gate.create(ctx, "study_units", { course: course.id, title: "Roots", position: 4, status: "Planning", plan: ["Soil", "Water", "Air", "Food"].map((title) => `LESSON: ${title} | About ${title.toLowerCase()} | `).join("\n") });
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, home.options);

  const built = await scripts.runNamed("job", app.id, "build_unit", { changes: [{ action: "update", changed: ["plan"], record: { id: String(added.id) } }] }, { kind: "watch" }, null, home.job);
  assert.deepEqual(built, { built: [{ unit: String(added.id), writing: 4 }], problems: [] });
  const { brief } = __testables.TEMPLATES.find((template) => template.key === "study").definition;
  const total = /total is its `([a-z_]+)`/.exec(brief)?.[1];
  const fields = (await registry.loadTables(home.options)).find((table) => table.key === "study_courses").fields;
  const valueOf = async (key) => (await gate.get(ctx, "study_courses", course.id))[fields.find((field) => field.key === key)?.id];
  assert.deepEqual([total, await valueOf(total), await valueOf("to_write")], ["course_lessons", 19, 15]);
});

// Carry on (`next`) read a course's lessons, the person's done progress and its units 100 at a time and took that page as
// the whole course, so past 100 lessons it said every lesson was done with lessons left. It reads every page.
test("Carry on in a course past 100 lessons opens the 101st once the first 100 are done", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-next");
  // Pat is one of the home, so their progress is their own (its Whose).
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const { gate, apps, scripts, registry } = home.apps;
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", { allowAi: true });
  assert.deepEqual(errors, []);
  const course = await gate.create(ctx, "study_courses", { goal: "Plants", title: "Plants", status: "Ready" });
  const unit = await gate.create(ctx, "study_units", { course: course.id, title: "Seeds", position: 1 });
  // A hundred records at most a call (createMany), so the 101st lesson comes in a second.
  const made = Array.from({ length: 101 }, (_, index) => ({ course: course.id, unit: unit.id, position: 101 + index, title: `Lesson ${index + 1}`, status: "New" }));
  for (const some of [made.slice(0, 100), made.slice(100)]) await gate.createMany(ctx, "study_lessons", some);
  const title = (await registry.loadTables(home.options)).find((table) => table.key === "study_lessons").fields.find((field) => field.key === "title").id;
  const { records: lessons } = await gate.read(ctx, "study_lessons", { page: { size: 200 }, sort: [] });
  const byTitle = new Map(lessons.map((lesson) => [lesson[title], String(lesson.id)]));
  const ids = Array.from({ length: 101 }, (_, index) => byTitle.get(`Lesson ${index + 1}`));
  await gate.createMany(ctx, "study_progress", ids.slice(0, 100).map((lesson) => ({ course: course.id, lesson, done: true, finished: "2026-12-01" })));
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, home.options);

  const answer = await scripts.runNamed("action", app.id, "next", { course: String(course.id) }, { kind: "button" }, null, home.options);
  assert.deepEqual(answer, { go: { screen: "lesson", params: { id: ids[100] } } });
});
