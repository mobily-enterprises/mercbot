import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test, { after, before } from "node:test";
import { homeWithBot, recordFilesIn } from "../support/studyHomes.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { PICTURE } from "../support/browser.mjs";

// Study's courses planned, built and written (D-143, D-144) on the test database, through the real gate: what each job
// writes past what it returns: the courses a run has no room for, the covers drawn, the book's contents cut to fit the
// bot's item, a plan in another shape, a plan made again into units and lessons, and lessons the bot can't write. Study
// is installed and published once, with AI allowed, so a run queues its batch and pictures (jobs the test never runs: no
// model is reached). plan_course and write_lessons, which queue AI work as their job's person, run as the watches loop
// runs them; build_course, which queues none, is run with the changes its watch hands it, to see what it returns. Each
// test first runs what earlier ones left due and clears the AI work queued (an app has at most 3 batches for a bot at
// once).

const NO_AI = "this app may not use bots and pictures: the home's owners and admins allow them in the app's Logic tab";

const cleanups = [];
let study = null;
before(async () => {
  const knex = await connectTestDatabase();
  const cleanup = { after: (work) => cleanups.push(work) };
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-plans");
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "member", status: "active" });
  const dir = await recordFilesIn(home, cleanup, "mb-study-plans-");
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", { allowAi: true });
  assert.deepEqual(errors, []);
  await earlierTransactionsEnded(knex);
  await home.apps.apps.publish(actor, app.slug, {}, home.options);
  const { gate, runtime, scripts, watches, registry } = home.apps;
  const ids = Object.fromEntries((await registry.loadTables(home.options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  const query = async (screen, name, params) => runtime.query(ctx, { slug: app.slug, screen, query: name, params });
  study = {
    knex,
    home,
    ctx,
    app,
    gate,
    ids,
    dir,
    /** The due jobs, as the watches loop runs them. */
    run: async () => {
      await earlierTransactionsEnded(knex);
      await scripts.runDue({ matchChanges: watches.matchChanges });
    },
    /** A job of Study's run with these records' changes, as its watch hands them over. */
    job: (key, records) => scripts.runNamed("job", app.id, key, { changes: records.map((id) => ({ action: "update", changed: ["status"], record: { id: String(id) } })) }, { kind: "watch" }, null, home.job),
    course: async (id) => (await query("course", "course", { id: String(id) })).record,
    units: async (id) => (await query("course", "units", { id: String(id) })).records,
    lessons: async (id) => (await query("course", "lessons", { id: String(id) })).records,
    /** The app's AI work queued, of a kind: each job's steps by record and field. */
    queued: async (kind) => (await knex("app_jobs").where({ app_id: app.id, kind }).orderBy("id")).map((job) => job.steps.map((step) => [step.table, step.id, step.into])),
    /** What earlier tests left due run, and no AI work waiting. */
    settle: async () => {
      await earlierTransactionsEnded(knex);
      await scripts.runDue({ matchChanges: watches.matchChanges });
      await knex("app_jobs").where({ app_id: app.id }).del();
    }
  };
});
after(async () => {
  while (cleanups.length) await cleanups.pop()();
});

test("Study: past the 30 courses a run plans, the next is put to Problem, saying to plan it again", async () => {
  await study.settle();
  // 31 courses asked for before the job runs: one batch of changes.
  const courses = [];
  for (let number = 1; number <= 31; number += 1) courses.push(String((await study.gate.create(study.ctx, "study_courses", { goal: `Batch course ${number}`, status: "Planning" })).id));
  await study.run();
  const states = [];
  for (const id of courses) {
    const course = await study.course(id);
    states.push([course.status, course.note]);
  }
  assert.deepEqual(states, [
    ...courses.slice(0, 30).map(() => ["Planning", null]),
    ["Problem", "I planned the other courses asked for with it first: press Plan again to plan this one."]
  ]);
  // The 30 in one batch for the bot, a cover drawn for the first 5 (a run draws at most 5).
  assert.deepEqual(await study.queued("ai_batch"), [courses.slice(0, 30).map((id) => ["study_courses", id, "plan"])]);
  assert.deepEqual(await study.queued("ai_picture"), courses.slice(0, 5).map((id) => [["study_courses", id, "cover"]]));
});

test("Study: a course to plan that already has its cover gets no new one drawn", async () => {
  await study.settle();
  const covered = await study.gate.create(study.ctx, "study_courses", { goal: "Knitting", status: "Planning" });
  const source = path.join(study.dir, "cover.png");
  await writeFile(source, PICTURE);
  await study.gate.attachFile(study.ctx, "study_courses", covered.id, "cover", { source, name: "cover.png", type: "image/png" });
  const bare = await study.gate.create(study.ctx, "study_courses", { goal: "Baking", status: "Planning" });
  // A cover given while it waits to be planned: it's planned with the other, and only the other gets one drawn.
  await study.run();
  assert.deepEqual(await study.queued("ai_batch"), [[["study_courses", String(covered.id), "plan"], ["study_courses", String(bare.id), "plan"]]]);
  assert.deepEqual(await study.queued("ai_picture"), [[["study_courses", String(bare.id), "cover"]]]);
});

test("Study: a course from a long book gives the bot the book's part headings alone, as many as fit its 7,900 characters", async () => {
  await study.settle();
  const { gate, ctx, ids } = study;
  const book = await gate.create(ctx, "books", { title: "Rivers", author: "Ana Ruiz", contents_status: "Reading" });
  const heading = (number) => `Rivers part ${String(number).padStart(2, "0")}: how the water finds its way down from the high hills, through the valleys, to the sea`;
  await gate.importRecords(ctx, "book_parts", Array.from({ length: 80 }, (_, index) => ({
    [ids["book_parts.book"]]: String(book.id),
    [ids["book_parts.position"]]: String(index + 1),
    [ids["book_parts.heading"]]: heading(index + 1),
    [ids["book_parts.summary"]]: `The river in part ${index + 1} carries rain from the hills to the sea and shapes the land on its way. More follows.`
  })));
  const course = await gate.create(ctx, "study_courses", { goal: "How rivers work", book: book.id, status: "Planning" });
  await study.run();
  const [batch] = await study.knex("app_jobs").where({ app_id: study.app.id, kind: "ai_batch" });
  assert.deepEqual(batch.steps.map((step) => step.id), [String(course.id)]);
  // Each part with its summary would be 15,981 characters: each by its heading alone, the first 73 fit.
  const headings = Array.from({ length: 73 }, (_, index) => `${index + 1}. ${heading(index + 1)}`);
  const text = ["What I want to learn: How rivers work", "The book \"Rivers\" by Ana Ruiz, part by part:", ...headings].join("\n");
  assert.deepEqual([batch.steps[0].text, text.length], [text, 7811]);
});

test("Study: a plan in a shape it can't use puts its course to Problem, saying to plan it again", async () => {
  // The bot's answer, as it's written into the course's plan.
  const course = await study.gate.create(study.ctx, "study_courses", { goal: "Knitting", status: "Planning" });
  await study.gate.update(study.ctx, "study_courses", course.id, { plan: "Sorry, I can only knit in my head." });
  assert.deepEqual(await study.job("build_course", [course.id]), { built: [] });
  const after = await study.course(course.id);
  assert.deepEqual([after.status, after.note], ["Problem", "The plan came back in a shape I can't use. Press Plan again."]);
});

test("Study: planned again, units move to their new places, one left out is put away, and a kept lesson moves to its new unit", async () => {
  const { gate, ctx } = study;
  const course = await gate.create(ctx, "study_courses", { goal: "How plants grow", title: "Plants 101", status: "Ready" });
  const unit = async (title, position) => gate.create(ctx, "study_units", { course: course.id, title, position });
  const [seeds, soil, leaves] = [await unit("Seeds", 1), await unit("Soil", 2), await unit("Leaves", 3)];
  const lesson = async (where, title, position) => gate.create(ctx, "study_lessons", { course: course.id, unit: where.id, title, position, status: "New", material: "Done." });
  const kept = { water: await lesson(seeds, "Water", 101), worms: await lesson(soil, "Worms", 201), food: await lesson(leaves, "Making food", 301) };
  await gate.update(ctx, "study_courses", course.id, {
    plan: [
      "COURSE: 🌱 Plants 102",
      "UNIT: 🍃 Leaves | What leaves do",
      "LESSON: 🍃 Making food | How leaves make food | 3",
      "UNIT: 🌰 Seeds | How seeds start",
      "LESSON: 💧 Water | Why seeds need water | 1",
      "LESSON: ☀️ Light | Why light matters | 2",
      "UNIT: 🌳 Roots | What roots do",
      "LESSON: 🪱 Worms | How worms help roots | "
    ].join("\n")
  });
  // When its writing started is the moment of the run (a script's own clock, until scripts get the host's moment as
  // they get today()): between now, to the second, and the run's end.
  const from = Math.floor(Date.now() / 1000) * 1000;
  const built = await study.job("build_course", [course.id]);
  const to = Date.now();
  assert.deepEqual(built, { built: [{ course: String(course.id), units: 3, writing: 1, kept: 3, putAway: 0, status: "Writing" }] });
  assert.deepEqual((await study.units(course.id)).map((row) => [row.position, row.title]), [[1, "Leaves"], [2, "Seeds"], [3, "🌳 Roots"]]);
  const lessons = await study.lessons(course.id);
  assert.deepEqual(lessons.map((row) => [row.title, row.unit.label, row.position, row.status]), [
    ["Making food", "Leaves", 101, "New"],
    ["Water", "Seeds", 201, "New"],
    ["☀️ Light", "Seeds", 202, "Writing"],
    ["Worms", "🌳 Roots", 301, "New"]
  ]);
  assert.deepEqual([lessons[0].id, lessons[1].id, lessons[3].id], [String(kept.food.id), String(kept.water.id), String(kept.worms.id)], "the kept lessons are the same records");
  const after = await study.course(course.id);
  const started = Date.parse(after.writing_started);
  assert.deepEqual([after.title, after.status, after.to_write, started >= from && started <= to], ["🌱 Plants 102", "Writing", 1, true], after.writing_started);
});

test("Study: a plan of more than 8 units is built into its first 8", async () => {
  const course = await study.gate.create(study.ctx, "study_courses", { goal: "Everything", status: "Ready" });
  const plan = ["COURSE: Everything", ...Array.from({ length: 9 }, (_, index) => [`UNIT: Unit ${index + 1} | Part ${index + 1}`, `LESSON: Lesson ${index + 1} | Lesson ${index + 1} | `]).flat()].join("\n");
  await study.gate.update(study.ctx, "study_courses", course.id, { plan });
  const built = await study.job("build_course", [course.id]);
  assert.deepEqual(built.built.map((entry) => [entry.units, entry.writing]), [[8, 8]]);
  assert.deepEqual((await study.units(course.id)).map((row) => row.title), Array.from({ length: 8 }, (_, index) => `Unit ${index + 1}`));
});

test("Study: lessons the bot may not write put every course of the batch to Problem, saying why", async () => {
  await study.settle();
  const { gate, ctx, knex, app } = study;
  const courses = [];
  // AI switched off for the app: the bot may not write them.
  await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify([]) });
  for (const goal of ["Plants", "Rivers"]) {
    const course = await gate.create(ctx, "study_courses", { goal, status: "Writing" });
    const unit = await gate.create(ctx, "study_units", { course: course.id, title: "First steps", position: 1 });
    await gate.create(ctx, "study_lessons", { course: course.id, unit: unit.id, title: "Hello", position: 101, status: "Writing" });
    courses.push(course.id);
  }
  try {
    await study.run();
  } finally {
    await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify(["ai"]) });
  }
  const states = [];
  for (const id of courses) {
    const course = await study.course(id);
    states.push([course.status, course.note]);
  }
  assert.deepEqual(states, [["Problem", `I couldn't write its lessons: ${NO_AI}`], ["Problem", `I couldn't write its lessons: ${NO_AI}`]]);
});
