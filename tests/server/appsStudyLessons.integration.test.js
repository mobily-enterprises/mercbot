import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { homeWithBot } from "../support/studyHomes.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";

// Study's lessons, quizzes and progress (D-143, D-145) on the test database, through the real gate: a lesson the bot
// wrote made into its text and quiz however the bot lays its quiz out, a unit or lesson moved, each person's Progress
// screen, and archived courses past a page. Study is installed and published once; its jobs here queue no AI work, so
// they're run with the changes their watches hand them (make_quiz) or as their timetable starts them (make_quiz_rest).

/** A quiz laid out as a bot may write it: bold numbered questions, bracketed letters, "Answer:" and "Why:". */
const LOOSE = [
  "Seeds need water.",
  "",
  "**QUIZ**",
  "**Q1: What wakes a seed?**",
  "A) Water",
  "B) Noise",
  "C) Wind",
  "D) The moon",
  "Answer: A",
  "Why: Water soaks in.",
  "**Question 2. What goes down first?**",
  "(A) A leaf",
  "(B) A root",
  "(C) A flower",
  "(D) A fruit",
  "ANSWER: (B)",
  "WHY: Roots find water.",
  "Q3: Which is a seed?",
  "A: A bean",
  "B: A stone",
  "ANSWER: A",
  "WHY: Beans are seeds."
].join("\n");
/** The two whole questions of LOOSE, as the lesson's quiz keeps them (the third has two choices of four). */
const LOOSE_QUIZ = [
  [1, "What wakes a seed?", "Water", "Noise", "Wind", "The moon", "A", "Water soaks in."],
  [2, "What goes down first?", "A leaf", "A root", "A flower", "A fruit", "B", "Roots find water."]
];

const cleanups = [];
let study = null;
before(async () => {
  const knex = await connectTestDatabase();
  const cleanup = { after: (work) => cleanups.push(work) };
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-lessons");
  // Pat installs it; Sam is the home's other person.
  const sam = String((await knex("users").whereNot({ id: home.userId }).orderBy("id").first()).id);
  await knex("workspace_memberships").insert([
    { workspace_id: home.workspaceId, user_id: home.userId, role_sid: "member", status: "active" },
    { workspace_id: home.workspaceId, user_id: sam, role_sid: "member", status: "active" }
  ]);
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", {});
  assert.deepEqual(errors, []);
  await earlierTransactionsEnded(knex);
  await home.apps.apps.publish(actor, app.slug, {}, home.options);
  const { gate, runtime, scripts } = home.apps;
  const samCtx = { options: home.memberOptions(sam, home.workspace), actor: { type: "person", id: sam, name: "Sam" }, via: { kind: "data" } };
  const query = (who, screen, name, params = {}, page = 1) => runtime.query(who, { slug: app.slug, screen, query: name, params, page });
  study = {
    knex,
    home,
    ctx,
    samCtx,
    app,
    gate,
    query,
    /** A job of Study's with this input, as its watch or its timetable hands it over. */
    job: (key, input, kind) => scripts.runNamed("job", app.id, key, input, { kind }, null, home.job),
    /** A button's script, pressed by Pat. */
    press: (key, input) => scripts.runNamed("action", app.id, key, input, { kind: "button" }, null, home.options),
    /** A lesson as its page shows it, and its quiz. */
    lesson: async (id) => {
      const { record } = await query(ctx, "lesson", "lesson", { id: String(id) });
      const questions = (await query(ctx, "lesson", "questions", { id: String(id) })).records;
      return [record.status, record.text, questions.map((row) => [row.position, row.question, row.choice_a, row.choice_b, row.choice_c, row.choice_d, row.answer, row.why])];
    }
  };
});
after(async () => {
  while (cleanups.length) await cleanups.pop()();
});

/** A course being written, with one unit of lessons waiting for their text (`titles`). */
async function writing(goal, titles) {
  const { gate, ctx } = study;
  const course = await gate.create(ctx, "study_courses", { goal, status: "Writing" });
  const unit = await gate.create(ctx, "study_units", { course: course.id, title: "First steps", position: 1 });
  const lessons = [];
  for (const [index, title] of titles.entries()) lessons.push(await gate.create(ctx, "study_lessons", { course: course.id, unit: unit.id, title, position: 101 + index, status: "Writing" }));
  return { course: String(course.id), lessons: lessons.map((lesson) => String(lesson.id)) };
}

/** The bot's answer written into a lesson's material, as the bots' runner writes it. */
const written = (lesson, material) => study.gate.update({ ...study.ctx, actor: { type: "bot", id: "1", name: "Learner" } }, "study_lessons", lesson, { material });

test("Study's make_quiz makes a lesson's quiz however the bot lays it out, at most 6 questions, each whole, and a lesson without one keeps its text whole", async () => {
  const { course, lessons: [loose, eight, plain] } = await writing("Seeds", ["Waking up", "Eight questions", "No quiz"]);
  const many = ["Seeds sleep.", "QUIZ", ...Array.from({ length: 8 }, (_, index) => [`Q: Question ${index + 1}?`, "A: Yes", "B: No", "C: Maybe", "D: Never", "ANSWER: A", `WHY: Because ${index + 1}.`]).flat()].join("\n");
  await written(loose, LOOSE);
  await written(eight, many);
  await written(plain, "Just a text.\n\nNo quiz here.");
  const changes = [loose, eight, plain].map((id) => ({ action: "update", changed: ["material"], record: { id } }));
  assert.deepEqual(await study.job("make_quiz", { changes }, "watch"), { written: 3, ready: [course] });
  assert.deepEqual(await study.lesson(loose), ["New", "Seeds need water.", LOOSE_QUIZ]);
  assert.deepEqual(await study.lesson(eight), ["New", "Seeds sleep.", Array.from({ length: 6 }, (_, index) => [index + 1, `Question ${index + 1}?`, "Yes", "No", "Maybe", "Never", "A", `Because ${index + 1}.`])]);
  assert.deepEqual(await study.lesson(plain), ["New", "Just a text.\n\nNo quiz here.", []]);
  assert.equal((await study.query(study.ctx, "course", "course", { id: course })).record.status, "Ready");
});

test("Study's make_quiz_rest makes a lesson's quiz however the bot lays it out, as make_quiz does", async () => {
  const { course, lessons: [loose] } = await writing("Roots", ["Waking up"]);
  await written(loose, LOOSE);
  assert.deepEqual(await study.job("make_quiz_rest", { at: "2026-11-29T09:15:00.000Z", every: "15min", timeZone: "UTC" }, "timetable"), { written: 1, ready: [course] });
  assert.deepEqual(await study.lesson(loose), ["New", "Seeds need water.", LOOSE_QUIZ]);
});

test("Study's Move up and Move down swap a unit or a lesson with its neighbour, and say when it can't move", async () => {
  const { gate, ctx } = study;
  const course = await gate.create(ctx, "study_courses", { goal: "Rivers", title: "Rivers 101", status: "Ready" });
  const springs = await gate.create(ctx, "study_units", { course: course.id, title: "Springs", position: 1 });
  const deltas = await gate.create(ctx, "study_units", { course: course.id, title: "Deltas", position: 2 });
  const rain = await gate.create(ctx, "study_lessons", { course: course.id, unit: springs.id, title: "Rain", position: 101, status: "New" });
  await gate.create(ctx, "study_lessons", { course: course.id, unit: springs.id, title: "Snow", position: 102, status: "New" });
  const units = async () => (await study.query(ctx, "course", "units", { id: String(course.id) })).records.map((row) => [row.position, row.title]);
  const lessons = async () => (await study.query(ctx, "unit", "lessons", { id: String(springs.id), course: String(course.id) })).records.map((row) => [row.position, row.title]);

  assert.deepEqual(await study.press("move", { table: "units", id: String(deltas.id), by: -1 }), {});
  assert.deepEqual(await units(), [[1, "Deltas"], [2, "Springs"]]);
  assert.deepEqual(await study.press("move", { table: "units", id: String(deltas.id), by: -1 }), { notify: "It's first already." });
  assert.deepEqual(await study.press("move", { table: "lessons", id: String(rain.id), by: 1 }), {});
  assert.deepEqual(await lessons(), [[101, "Snow"], [102, "Rain"]]);
  assert.deepEqual(await study.press("move", { table: "lessons", id: String(rain.id), by: 1 }), { notify: "It's last already." });
  // A unit put away meanwhile (on another page, or by another person).
  await gate.markObsolete(ctx, "study_units", springs.id);
  assert.deepEqual(await study.press("move", { table: "units", id: String(springs.id), by: -1 }), { notify: "That's no longer there." });
});

test("Study's Progress shows each person the lessons they finished each week and their stars by course, and nothing of another's", async () => {
  const { gate, ctx, samCtx } = study;
  const course = await gate.create(ctx, "study_courses", { goal: "Weather", title: "Weather 101", status: "Ready" });
  const unit = await gate.create(ctx, "study_units", { course: course.id, title: "Clouds", position: 1 });
  const lesson = async (title, position) => gate.create(ctx, "study_lessons", { course: course.id, unit: unit.id, title, position, status: "New" });
  const [fog, hail] = [await lesson("Fog", 101), await lesson("Hail", 102)];
  const question = await gate.create(ctx, "study_questions", { lesson: fog.id, position: 1, question: "What is fog?", choice_a: "A low cloud", choice_b: "Smoke", choice_c: "Snow", choice_d: "Rain", answer: "A" });
  // Pat finished Fog on Wednesday 25 November, its one question right, and started Hail.
  const finished = await gate.create(ctx, "study_progress", { course: course.id, lesson: fog.id, done: true, finished: "2026-11-25" });
  await gate.create(ctx, "study_answers", { progress: finished.id, question: question.id, picked: "A", correct: true });
  await gate.create(ctx, "study_progress", { course: course.id, lesson: hail.id, done: false });
  const progress = async (who) => [
    (await study.query(who, "progress", "weeks")).totals,
    (await study.query(who, "progress", "stars")).totals
  ];
  assert.deepEqual(await progress(ctx), [[{ key: "2026-11-23", label: "Week of 23 Nov 2026", count: 1 }], [{ key: String(course.id), label: "Weather 101", count: 2, total: 1 }]]);
  assert.deepEqual(await progress(samCtx), [[], []], "Sam has finished nothing: Nothing finished yet");
});

test("Study's Archived courses shows 50 at a time, newest first, and Show more reaches the oldest of 60", async () => {
  const { home, gate, ctx } = study;
  const ids = Object.fromEntries((await home.apps.registry.loadTables(home.options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  const day = (index) => new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10);
  await gate.importRecords(ctx, "study_courses", Array.from({ length: 60 }, (_, index) => ({
    [ids["study_courses.goal"]]: `Old course ${index + 1}`,
    [ids["study_courses.title"]]: `Archived ${index + 1}`,
    [ids["study_courses.status"]]: "Ready",
    [ids["study_courses.started"]]: day(index),
    [ids["study_courses.archived"]]: "true"
  })));
  const page = async (number) => {
    const result = await study.query(ctx, "archived", "courses", {}, number);
    return [result.records.map((row) => row.title), result.total];
  };
  const titles = (from, to) => Array.from({ length: from - to + 1 }, (_, index) => `Archived ${from - index}`);
  assert.deepEqual(await page(1), [titles(60, 11), 60]);
  assert.deepEqual(await page(2), [titles(10, 1), 60]);
});
