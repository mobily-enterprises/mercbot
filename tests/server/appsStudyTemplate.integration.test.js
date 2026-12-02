import assert from "node:assert/strict";
import test from "node:test";
import { botsOf } from "../support/appsHome.mjs";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Study, reshaped onto the platform's pieces and theme: an app made from the old template (courses on a list, a
// quiz of coloured buttons) takes the new version with Has updates and keeps its books, courses, lessons and the
// person's own progress, each showing where it should: the course as a card with its lessons done, the tile to carry
// on where they left off, the book on the shelf and the quiz's choices.
const BEFORE = await templateBefore("studyTemplateBefore.json");

test("an app on the old Study takes the new one and keeps its books, courses and progress, each where it shows", async (context) => {
  let mainBot = null;
  const faces = async () => [{ id: mainBot, name: "Otto", main: true, archived: false }];
  const records = (knex) => {
    const bots = botsOf(knex);
    return { ...bots, directory: { ...bots.directory, homeBotFaces: faces } };
  };
  const prepare = async (home, knex) => {
    mainBot = String((await knex("bots").insert({ workspace_id: home.workspaceId, made_by: home.userId, name: "Otto", color: "#1E86FC" }).returning("id"))[0].id);
  };
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "study", slug: "study-update", before: BEFORE, records, prepare });
  // Installed while the template was the old one, then published, with a book, a course and the person's progress on it.
  const { gate } = home.apps;
  const book = await gate.create(ctx, "books", { title: "Plants for Beginners", author: "Mira Green", contents_status: "Reading" });
  const course = await gate.create(ctx, "study_courses", { goal: "How plants grow", title: "Plants 101", book: book.id, level: "Just starting", started: "2026-11-20", status: "Ready", archived: false });
  const unit = await gate.create(ctx, "study_units", { course: course.id, position: 1, title: "Seeds", about: "How seeds start" });
  const water = await gate.create(ctx, "study_lessons", { course: course.id, unit: unit.id, position: 101, title: "Water", status: "New", text: "Seeds drink." });
  const light = await gate.create(ctx, "study_lessons", { course: course.id, unit: unit.id, position: 102, title: "Light", status: "New", text: "Plants love light." });
  const question = await gate.create(ctx, "study_questions", { lesson: light.id, position: 1, question: "What do leaves catch?", choice_a: "Sunlight", choice_b: "Rain", choice_c: "", choice_d: "Snow", answer: "A", why: "Leaves catch sunlight." });
  await gate.create(ctx, "study_progress", { course: course.id, lesson: water.id, done: true, finished: "2026-11-27" });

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
  const page = (await read("book", "books_record", { id: book.id })).record;
  assert.deepEqual([page.title, page.author, page.contents_status], ["Plants for Beginners", "Mira Green", "Reading"]);
  // The course, its unit and its lessons as they were, the lesson's own quiz asked with its choices lettered.
  assert.deepEqual([(await read("course", "units", { id: course.id })).records.map((row) => row.title), (await read("unit", "lessons", { id: unit.id })).records.map((row) => row.title)], [["Seeds"], ["Water", "Light"]]);
  assert.deepEqual((await read("quiz", "choices", { lesson: light.id, id: question.id })).records, [{ letter: "A", text: "Sunlight" }, { letter: "B", text: "Rain" }, { letter: "D", text: "Snow" }]);
  assert.deepEqual((await read("course", "done", { id: course.id })).totals.map((group) => group.count), [1], "the person's progress is kept");
});
