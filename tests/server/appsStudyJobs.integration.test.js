import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test, { after, before } from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { homeWithBot, recordFilesIn } from "../support/studyHomes.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";

// The Study template's jobs (D-143, D-144), on the test database, as its scripts run them once it's published: a course
// writing until its last lesson is in, a book's reading without AI and again once it's on, every book and course of one
// batch taken, and a lesson still waiting written again when its course is planned again. Its use end to end is
// appsStudy's.

// Study installed by its home's owner with the AI it needs allowed, and published, once for the file: the course test
// below makes its own course in it, and the reading test reads only how it was installed. The tests whose Study is
// installed otherwise, or given records before it's published, install their own.
const fileCleanup = cleanupStack({ after });
let allowed = null;
before(async () => {
  const knex = await connectTestDatabase();
  fileCleanup.after(() => knex.destroy());
  const home = await homeWithBot(fileCleanup, knex, "apps-study-ai-on");
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const installed = await home.apps.installTemplate(ctx, "study", { allowAi: true });
  assert.deepEqual(installed.errors, []);
  await earlierTransactionsEnded(knex);
  await home.apps.apps.publish(actor, installed.app.slug, {}, home.options);
  allowed = { knex, home, ctx, installed };
});

// A course is ready only once every lesson of it is written (D-144): the bot writes them one at a time, and each one in
// sets off make_quiz, which must leave the course writing while others are still to come.
test("Study: a course stays writing until its last lesson is in", async () => {
  const { knex, home, ctx, installed: { errors } } = allowed;
  const { options } = home;
  const { gate, scripts, watches } = home.apps;
  assert.deepEqual(errors, []);
  const course = await gate.create(ctx, "study_courses", { goal: "Plants", status: "Writing", to_write: 2 });
  const unit = await gate.create(ctx, "study_units", { course: course.id, title: "Seeds", position: 1 });
  const lessons = [];
  for (const title of ["Water", "Light"]) lessons.push(await gate.create(ctx, "study_lessons", { course: course.id, unit: unit.id, title, status: "Writing" }));
  const statusOf = async () => {
    const table = (await home.apps.registry.loadTables(options)).find((entry) => entry.key === "study_courses");
    return (await gate.get(ctx, "study_courses", course.id))[table.fields.find((field) => field.key === "status").id];
  };
  const answer = async (lesson) => {
    await gate.update({ ...ctx, actor: { type: "bot", id: "1", name: "Learner" } }, "study_lessons", lesson.id, { material: `About ${lesson.id}.\nQUIZ\nQ: Why?\nA: a\nB: b\nC: c\nD: d\nANSWER: A\nWHY: So.` });
    await earlierTransactionsEnded(knex);
    await scripts.runDue({ matchChanges: watches.matchChanges });
  };
  await answer(lessons[0]);
  assert.equal(await statusOf(), "Writing", "one of two lessons written");
  await answer(lessons[1]);
  assert.equal(await statusOf(), "Ready");
});

// Study installed without AI (the person, 28 Nov, from a live server: its book stayed "Waiting for its file" with the
// file there, and was added again): the reading AI refuses stops with why on the book, never waiting; the app says it
// needs AI; Try again reads it once AI is on. Installed by an owner or admin, AI is on from the start.
test("Study: without AI a book's reading stops with why, and Try again reads it once AI is on", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-no-ai");
  const { userId, options } = home;
  const { gate, apps, runtime, scripts, watches } = home.apps;
  const dir = await recordFilesIn(home, cleanup, "mb-study-no-ai-");
  const actor = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(actor);
  // As the Builder installs it for someone who can't switch AI on: without it.
  const { app, errors, aiOn } = await home.apps.installTemplate(ctx, "study", {});
  assert.deepEqual([errors, aiOn], [[], false]);
  assert.deepEqual((await knex("apps").where({ id: app.id }).first()).connected_access, []);
  const source = path.join(dir, "vet.txt");
  await writeFile(source, "Caring for animals starts with watching them closely.");
  // A book an older Study left waiting with its file (its job failed without saying so): given its file before the app
  // was published, so no job ever reads it.
  const stuck = await gate.create(ctx, "books", { title: "Vet Nursing, older", contents_status: "Waiting" });
  await gate.attachFile(ctx, "books", stuck.id, "file", { source, name: "vet.txt", type: "text/plain" });
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, options);
  const book = await gate.create(ctx, "books", { title: "Vet Nursing" });
  await gate.attachFile(ctx, "books", book.id, "file", { source, name: "vet.txt", type: "text/plain" });
  const run = async () => {
    await earlierTransactionsEnded(knex);
    await scripts.runDue({ matchChanges: watches.matchChanges });
  };
  const shelf = async (id = book.id) => {
    const { record } = await runtime.query(ctx, { slug: app.slug, screen: "book", query: "book", params: { id } });
    return [record.contents_status, record.contents_note];
  };
  await run();
  assert.deepEqual(await shelf(), [
    "Problem",
    "I couldn't finish reading this book: this app may not use bots and pictures: the home's owners and admins allow them in the app's Logic tab"
  ]);

  // Read it again, once an owner switched AI on: read, its parts handed to the bot.
  await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify(["ai"]) });
  const buttons = (await apps.get(app.slug, { version: "live", running: true }, options)).definition.screens.book.content;
  const at = (nodes, prefix) => {
    for (const [index, node] of nodes.entries()) {
      if (node.label === "Read it again") return `${prefix}/${index}/do`;
      const inner = node.content && at(node.content, `${prefix}/${index}/content`);
      if (inner) return inner;
    }
    return null;
  };
  const tryAgain = at(buttons, "content");
  assert.ok(tryAgain, "the book screen has Read it again");
  await runtime.action(ctx, { slug: app.slug, screen: "book", path: tryAgain, params: { id: book.id } });
  await run();
  assert.deepEqual(await shelf(), ["Reading", null]);
  // The older book, still waiting with its file, is read by Read it again too.
  assert.deepEqual(await shelf(stuck.id), ["Waiting", null]);
  await runtime.action(ctx, { slug: app.slug, screen: "book", path: tryAgain, params: { id: stuck.id } });
  await run();
  assert.deepEqual(await shelf(stuck.id), ["Reading", null]);

  // Installed by an owner or admin (the Templates tab's install), the AI it needs is on from the start: the file's own
  // install, made so.
  const { installed } = allowed;
  assert.equal(installed.aiOn, true);
  assert.deepEqual((await knex("apps").where({ id: installed.app.id }).first()).connected_access, ["ai"]);
});

// A batch of changes is one job run (the templates review, 2 Dec): two books given their files, or two courses asked for,
// before the job runs are each taken, not only the first, which left the others waiting for good. Without AI, each
// says why on itself.
test("Study: every book and course of one batch is taken, not only the first", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-batch");
  const { userId, options } = home;
  const { gate, apps, scripts, watches } = home.apps;
  const dir = await recordFilesIn(home, cleanup, "mb-study-batch-");
  const actor = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", {});
  assert.deepEqual(errors, []);
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, options);
  const source = path.join(dir, "vet.txt");
  await writeFile(source, "Caring for animals starts with watching them closely.");
  const books = [];
  for (const title of ["Vet Nursing", "Animal Care"]) {
    const book = await gate.create(ctx, "books", { title });
    await gate.attachFile(ctx, "books", book.id, "file", { source, name: "vet.txt", type: "text/plain" });
    books.push(book);
  }
  const courses = [];
  for (const goal of ["Plants", "Knitting"]) courses.push(await gate.create(ctx, "study_courses", { goal, status: "Planning" }));
  await earlierTransactionsEnded(knex);
  await scripts.runDue({ matchChanges: watches.matchChanges });
  const tables = await home.apps.registry.loadTables(options);
  const valuesOf = async (key, id, fields) => {
    const table = tables.find((entry) => entry.key === key);
    const record = await gate.get(ctx, key, id);
    return fields.map((field) => record[table.fields.find((entry) => entry.key === field).id]);
  };
  const noAi = "this app may not use bots and pictures: the home's owners and admins allow them in the app's Logic tab";
  assert.deepEqual(
    await Promise.all(books.map((book) => valuesOf("books", book.id, ["contents_status", "contents_note"]))),
    [["Problem", `I couldn't finish reading this book: ${noAi}`], ["Problem", `I couldn't finish reading this book: ${noAi}`]]
  );
  assert.deepEqual(
    await Promise.all(courses.map((course) => valuesOf("study_courses", course.id, ["status", "note"]))),
    [["Problem", `I couldn't plan this course: ${noAi}`], ["Problem", `I couldn't plan this course: ${noAi}`]]
  );
});

// A course whose lessons couldn't be written is in Problem with them still waiting (the templates review, 2 Dec): planned
// again, a lesson it keeps that's still waiting for its text is sent to be written again, where it used to be waited for
// for good, the course writing with Plan again turned off.
test("Study: planned again after its lessons couldn't be written, a lesson still waiting is written again", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-rewrite");
  const { userId, options } = home;
  const { gate, apps, scripts, watches } = home.apps;
  const actor = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", { allowAi: true });
  assert.deepEqual(errors, []);
  // As a failed writing left it: given before the app was published, so no job takes it until it's planned again.
  const course = await gate.create(ctx, "study_courses", { goal: "Plants", status: "Problem", note: "I couldn't write its lessons: the work was refused" });
  const unit = await gate.create(ctx, "study_units", { course: course.id, title: "Seeds", position: 1 });
  const water = await gate.create(ctx, "study_lessons", { course: course.id, unit: unit.id, title: "Water", position: 101, status: "Writing" });
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, options);
  // The bot's new plan, which keeps the lesson.
  await gate.update({ ...ctx, actor: { type: "bot", id: "1", name: "Learner" } }, "study_courses", course.id, {
    plan: "COURSE: Plants\nUNIT: Seeds | How seeds start\nLESSON: Water | Why seeds need water | "
  });
  for (let run = 0; run < 2; run += 1) {
    await earlierTransactionsEnded(knex);
    await scripts.runDue({ matchChanges: watches.matchChanges });
  }
  const batches = await knex("app_jobs").where({ app_id: app.id, kind: "ai_batch" }).orderBy("id");
  assert.deepEqual(batches.map((batch) => batch.steps.map((step) => [step.table, step.id, step.into])), [[["study_lessons", String(water.id), "material"]]]);
});
