import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MockLanguageModelV4 } from "ai/test";
import { appsHome, botsOf } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { PICTURE } from "../support/browser.mjs";
import { createAppAiWork } from "../../packages/bots/src/server/appAiWork.js";
import { createFileStore } from "../../packages/files/src/server/fileStore.js";
import { testServerEnv } from "../support/testEnv.mjs";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { dataOnly } from "../../packages/apps/src/shared/index.js";

// The Study template (D-143), end to end on the test database, as a person uses it once it's published with AI allowed:
// a book's text file is read in parts the home's main bot summarises, each heading kept by the template's rule; a course
// asked for on the Learn screen is planned from the book, made into units and lessons, each written with its quiz; a
// quiz is taken (a right answer and the finished lesson celebrate); planned again, a lesson that keeps its title keeps
// its progress, a new one is written as New and one left out is put away; a rewritten lesson starts fresh; a lesson gets
// the pictures the person and Learner ask for, each with its caption; and a course is archived and brought back from its
// card or its page. Stand-ins:
// the model, the meter, the picture service (globalThis.fetch) and its checks; everything else is the real thing.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const filler = (topic) => Array.from({ length: 75 }, (_, index) => `${topic} fact ${index + 1} is worth knowing.`).join(" ");
const BOOK = [
  `Chapter 1. Seeds wake up. ${filler("Seed")}`,
  `Chapter 2. Good soil. ${filler("Soil")}`,
  `Chapter 3. Leaves make food. ${filler("Leaf")}`
].join("\n\n");
const HEADINGS = { 1: "Seeds wake up", 2: "Good soil", 3: "Leaves make food" };
const PLAN = [
  "COURSE: 🌱 Plants 101",
  "UNIT: 🌰 Seeds | How seeds start",
  "LESSON: 💧 Water | Why seeds need water | 1",
  "LESSON: ☀️ Light | Why light matters | 3",
  "UNIT: 🍃 Leaves | What leaves do",
  "LESSON: 🍃 Making food | How leaves make food | 3"
].join("\n");
// Planned again: Water stays (its emoji changed), Soil is new, Light is left out.
const REPLAN = [
  "COURSE: 🌱 Plants 101",
  "UNIT: 🌰 Seeds | How seeds start",
  "LESSON: 💦 Water | Why seeds need water | 1",
  "LESSON: 🪱 Soil | What soil gives roots | 2",
  "UNIT: 🍃 Leaves | What leaves do",
  "LESSON: 🍃 Making food | How leaves make food | 3"
].join("\n");
const lessonFor = (title) => [
  `All about ${title}.`,
  "",
  "Plants are amazing.",
  "QUIZ",
  `Q: First question on ${title}?`, "A: Right one", "B: Wrong", "C: Wrong", "D: Wrong", "ANSWER: A", "WHY: Because it is.",
  `Q: Second question on ${title}?`, "A: Wrong", "B: Right one", "C: Wrong", "D: Wrong", "ANSWER: B", "WHY: That's how it works."
].join("\n");

/** The model: a book's part gets its heading and summary, a course its plan, a lesson its text and quiz. */
function studyModel(prompts) {
  return new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => {
      const system = String(prompt[0].content);
      const item = JSON.stringify(prompt.at(-1));
      prompts.push({ system, item });
      let text;
      if (system.includes("This is one part of a book")) {
        const part = /Part (\d) of 3/u.exec(item)[1];
        text = `# ${HEADINGS[part]}\nPart ${part} explains it simply.`;
      } else if (system.includes("Plan a complete, fun course")) {
        text = item.includes("What to change this time") ? REPLAN : PLAN;
      } else {
        text = lessonFor(/This lesson: ([^\\]+)/u.exec(item)[1]);
      }
      return { content: [{ type: "text", text }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } }, warnings: [] };
    }
  });
}

test("Study, as a person uses it once it's published with AI allowed", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const bots = botsOf(knex);
  let mainBot = null;
  // The bot Study comes with (D-144), as the bots make it the first time: Learner, on its library template.
  let learner = null;
  const appBot = async (slug) => {
    learner ??= String((await knex("bots").insert({ workspace_id: home.workspaceId, made_by: home.userId, name: "Learner", color: "#8F59F9", library_template: slug }).returning("id"))[0].id);
    return { id: learner, name: "Learner" };
  };
  const faces = async () => [{ id: mainBot, name: "Otto", main: true, archived: false }, ...(learner ? [{ id: learner, name: "Learner", main: false, archived: false }] : [])];
  const records = { ...bots, directory: { ...bots.directory, homeBotFaces: faces } };
  // What the app's scripts tell a person in their chat with its bot (D-147): the bots' side, kept to be read.
  const told = [];
  const telling = { members: async () => [home.userId], tellPerson: async (_call, message) => told.push(message) };
  const home = await appsHome(cleanup, { slug: "apps-study", knex, records, extras: { inputs: { "mercbot.app-connected": { ...NO_CONNECTED_APPS, appBot, ...telling } } } });
  const { userId, workspaceId, options } = home;
  const { gate, apps, runtime, scripts, watches, jobs, registry } = home.apps;
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "member", status: "active" });
  mainBot = String((await knex("bots").insert({ workspace_id: workspaceId, made_by: userId, name: "Otto", color: "#1E86FC" }).returning("id"))[0].id);
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-study-"));
  cleanup.after(() => rm(dir, { recursive: true, force: true }));
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  home.apps.useRecordFiles({
    write: store.writeRecordFile,
    remove: store.removeRecordFile,
    real: async (homeId, virtualPath) => (await store.existingFile(store.homePlace(homeId), virtualPath)).real
  });
  const original = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: PICTURE.toString("base64") } }] } }] });
  cleanup.after(() => {
    globalThis.fetch = original;
  });

  // ---- Installed, published, and AI allowed for it by an owner ----
  const actor = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", {});
  assert.deepEqual(errors, []);
  await context.test("the app comes with its Learner bot, and one brought up to its template gets the same Learner again", async () => {
    assert.equal(String((await knex("apps").where({ id: app.id }).first()).bot_id), learner, "the app comes with its Learner bot");
    // An app made before templates brought bots gets its bot when it's brought up to its template, the home's own Learner.
    await knex("apps").where({ id: app.id }).update({ bot_id: null });
    assert.deepEqual((await home.apps.updateFromTemplate(ctx, app.slug)).errors, []);
    assert.equal(String((await knex("apps").where({ id: app.id }).first()).bot_id), learner, "brought up to its template, it has its bot again");
    assert.equal((await knex("bots").where({ workspace_id: home.workspaceId, name: "Learner" })).length, 1, "the same Learner, never a second");
  });
  // A watching job's cursor starts at the horizon when it's published: after every change made before it.
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, options);
  await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify(["ai"]) });

  // The bots' runner for the work the scripts queue, and the watches loop that runs the jobs.
  const prompts = [];
  const systemContext = () => home.systemContext;
  const runner = createAppAiWork({
    model: studyModel(prompts),
    meter: { track: async (_who, run) => run() },
    records: { bots: { get: async (id) => ({ id, name: "Otto" }) } },
    apps: { gate, jobs },
    files: { media: { checkText: async () => ({ verdict: "allow" }), check: async () => ({ verdict: "allow" }) } },
    env: { ...testServerEnv(), AI_IMAGES_PROVIDER: "gemini", AI_IMAGES_API_KEY: "test-key" },
    systemContext
  });
  // The watching jobs read changes up to the database's change horizon, which a transaction still open in it (a job's,
  // the server's) holds back: each round first waits for those to end, so it sees every change made before it, and the work is done when a round finds no job (testDatabase.mjs earlierTransactionsEnded).
  // A job a round runs can set off the next (a plan written makes lessons, which are then written): its own writes may
  // be past the horizon the next one read in the same pass, so each round waits and runs the due jobs again.
  const work = async () => {
    for (let round = 0; round < 6; round += 1) {
      for (let pass = 0; pass < 2; pass += 1) {
        await earlierTransactionsEnded(knex);
        await scripts.runDue({ matchChanges: watches.matchChanges });
      }
      const job = await jobs.withTransaction({ context: home.systemContext }, (txOptions) => jobs.claimNext(txOptions, 60));
      if (!job) return;
      await runner.run(job);
      await jobs.finish(job, "done", { context: home.systemContext.forWorkspace(workspaceId) });
    }
  };
  const press = async (screen, at, { params = {}, values = {}, row } = {}) =>
    (await runtime.action(ctx, { slug: app.slug, screen, path: at, params, values, ...(row === undefined ? {} : { row }) })).effects;
  const query = (screen, name, params = {}) => runtime.query(ctx, { slug: app.slug, screen, query: name, params });
  const rows = async (screen, name, params) => (await query(screen, name, params)).records;
  const record = async (screen, name, params) => (await query(screen, name, params)).record;

  let book = null;
  let course = null;
  let units = null;
  let seedLessons = null;
  let water = null;
  let mineOf = null;
  await context.test("a book's text is read in parts, each with its heading and summary, and only then offered for a course", async () => {
    // ---- A book: added on the shelf, its text file attached, read in parts with a heading and summary each ----
    await press("books", "content/3/content/0/buttons/0/do", { values: { title: "Plants for Beginners", author: "Mira Green" } });
    [book] = await rows("books", "books_shown");
    const source = path.join(dir, "plants.txt");
    await writeFile(source, BOOK);
    await gate.attachFile(ctx, "books", book.id, "file", { source, name: "plants.txt", type: "text/plain" });
    const bookChoices = async () =>
      (await runtime.linkChoices(ctx, { slug: app.slug, version: "live", screen: "learn", path: "content/6/content/0", field: "book" })).items.map((item) => item.title);
    assert.deepEqual(await bookChoices(), [], "a book not read yet isn't offered for a course");
    await work();
    assert.deepEqual(await bookChoices(), ["Plants for Beginners"], "once its contents are written, it is");
    const parts = await rows("book", "parts", { id: book.id });
    assert.deepEqual(parts.map((part) => [part.position, part.heading, part.summary]), [
      [1, "Seeds wake up", "Part 1 explains it simply."],
      [2, "Good soil", "Part 2 explains it simply."],
      [3, "Leaves make food", "Part 3 explains it simply."]
    ]);
    assert.deepEqual(parts.map((part) => part.text), BOOK.split("\n\n"), "a part is a chapter, cut where a paragraph ends");
    const shelf = await record("book", "book", { id: book.id });
    assert.deepEqual([shelf.contents_status, shelf.parts, shelf.parts_read], ["Reading", 3, 3]);
  });

  await context.test("a course asked for on Learn is planned from the book, made into units and lessons, each written with its quiz", async () => {
    // ---- A course: asked for on Learn, planned from the book, made into units and lessons, each written ----
    const asked = await press("learn", "content/6/content/0/buttons/0/do", { values: { goal: "How plants grow", book: book.id, level: "Just starting" } });
    assert.deepEqual(asked, [{ closeDialog: "new_course" }, { celebrate: "Planning your course: it's ready in a minute or two!" }]);
    [course] = await rows("learn", "study_courses_shown");
    await work();
    const planPrompt = prompts.find((entry) => entry.system.includes("Plan a complete, fun course"));
    assert.match(planPrompt.item, /What I want to learn: How plants grow\\nHow much I know already: Just starting\\nThe book \\"Plants for Beginners\\" by Mira Green, part by part:\\n1\. Seeds wake up - Part 1 explains it simply\./u);
    const planned = await record("course", "course", { id: course.id });
    assert.deepEqual([planned.title, planned.status, planned.units, planned.lessons, planned.written], ["🌱 Plants 101", "Ready", 2, 3, 3]);
    const ready = "Your course \"🌱 Plants 101\" is ready: every lesson is written. Open it whenever you like! 🎉";
    assert.deepEqual(told, [{ appId: app.id, title: "Study", botId: learner, userId: home.userId, text: ready }], "its learner hears it once, in their chat with Learner");
    assert.deepEqual([planned.to_write, typeof planned.writing_started], [3, "string"], "the round's lessons to write, and when it started");
    assert.equal(planned.cover?.type, "image/png", "its cover is drawn");
    units = await rows("course", "units", { id: course.id });
    assert.deepEqual(units.map((unit) => [unit.position, unit.title, unit.about]), [[1, "🌰 Seeds", "How seeds start"], [2, "🍃 Leaves", "What leaves do"]]);
    seedLessons = await rows("unit", "lessons", { id: units[0].id });
    assert.deepEqual(seedLessons.map((lesson) => [lesson.position, lesson.title, lesson.status, lesson.questions]), [[101, "💧 Water", "New", 2], [102, "☀️ Light", "New", 2]]);
    water = seedLessons[0];
    assert.equal(water.text, "All about 💧 Water.\n\nPlants are amazing.");
    const waterPrompt = prompts.find((entry) => entry.item.includes("This lesson: 💧 Water"));
    assert.match(waterPrompt.item, /From the book, part 1:\\nChapter 1\. Seeds wake up\./u, "a lesson is written from the book's parts it uses");
  });

  await context.test("a lesson's pictures are drawn when the person asks, each about one idea with its caption, in order after its text", async () => {
    // ---- A lesson's pictures (D-247): drawn when the person asks, each into a picture of the lesson's with its caption ----
    const pictures = async () => (await rows("lesson", "study_pictures_shown", { id: water.id })).map((row) => [row.position, row.caption, row.picture?.type ?? null]);
    assert.deepEqual(await pictures(), [], "no pictures until they're asked for");
    // They're put in while changing the lesson, never offered beside reading it (the person, 29 Nov, D-163): the lesson's
    // own buttons end with Change this lesson, whose dialog offers its Pictures.
    assert.deepEqual(await press("lesson", "content/5/content/0/do", { params: { id: water.id } }), [{ openDialog: "change_lesson" }]);
    assert.deepEqual(await press("lesson", "content/9/content/2/content/0/do", { params: { id: water.id } }), [{ closeDialog: "change_lesson" }, { openDialog: "lesson_picture" }]);
    const drawn = await press("lesson", "content/10/content/1/buttons/0/do", { params: { id: water.id }, values: { caption: "A seed drinking rain" } });
    assert.deepEqual(drawn, [{ closeDialog: "lesson_picture" }, { notify: "Drawing \"A seed drinking rain\": it shows in the lesson in a moment." }]);
    await work();
    assert.deepEqual(await pictures(), [[1, "A seed drinking rain", "image/png"]]);
    const drawing = await knex("app_jobs").where({ app_id: app.id, kind: "ai_picture" }).orderBy("id", "desc").first();
    assert.equal(drawing.prompt, "A clear, friendly flat illustration that teaches one idea of a lesson, bold simple shapes and bright colours, no words or letters, wide, with what it shows in the middle. It shows: A seed drinking rain. The lesson: 💧 Water - Why seeds need water");
  });

  await context.test("Learner draws a lesson's next picture with Study's tool, about what it's asked to show, straight into the lesson", async () => {
    // Learner draws them through Study's own tool (D-245, D-247), straight into the lesson: never a picture in its chat.
    const learnerTools = buildAppTools({ apps: home.apps, directory: { findBot: async () => ({ name: "Learner" }) }, call: options, botId: String(learner), chatBotId: null, userId, isBuilder: false, appSlug: app.slug, after: [], attempted: [], via: null });
    const asked = await learnerTools.appCall.execute({ tool: "draw_picture", input: { lesson: water.id, shows: "A bean on a wet paper towel in a jar, its root poking out", caption: "A bean wakes up on a wet towel" } }, {});
    assert.equal(asked.error, undefined, asked.error);
    await work();
    const shown = await rows("lesson", "study_pictures_shown", { id: water.id });
    assert.deepEqual(shown.map((row) => [row.position, row.caption, row.picture?.type ?? null]), [[1, "A seed drinking rain", "image/png"], [2, "A bean wakes up on a wet towel", "image/png"]]);
    assert.equal(asked.result, dataOnly({ picture: shown[1].id, position: 2, notify: "Drawing \"A bean wakes up on a wet towel\": it shows in the lesson in a moment." }), "it tells Learner the picture it made");
    const drawing = await knex("app_jobs").where({ app_id: app.id, kind: "ai_picture" }).orderBy("id", "desc").first();
    assert.equal(drawing.prompt, "A clear, friendly flat illustration that teaches one idea of a lesson, bold simple shapes and bright colours, no words or letters, wide, with what it shows in the middle. It shows: A bean on a wet paper towel in a jar, its root poking out. The lesson: 💧 Water - Why seeds need water", "drawn from what it shows, its caption only the words under it");
  });

  await context.test("a picture of the person's own is added after the lesson's others, with its caption", async () => {
    const added = await press("lesson", "content/10/content/1/buttons/1/do", { params: { id: water.id }, values: { caption: "My bean sprout" } });
    assert.deepEqual(added, [{ closeDialog: "lesson_picture" }, { notify: "Added: it shows after the lesson's text." }]);
    const shown = await rows("lesson", "study_pictures_shown", { id: water.id });
    assert.deepEqual(shown.map((row) => [row.position, row.caption]), [[1, "A seed drinking rain"], [2, "A bean wakes up on a wet towel"], [3, "My bean sprout"]]);
  });

  await context.test("a quiz's right answer celebrates, a wrong one doesn't, and finishing the lesson celebrates its score", async () => {
    // ---- The quiz: a right answer celebrates, a wrong one doesn't, finishing the lesson celebrates its score ----
    assert.deepEqual(await press("course", "content/8/content/0/do", { params: { id: course.id } }), [{ go: { screen: "lesson", params: { id: water.id } } }], "Continue opens the first lesson");
    const [start] = await press("lesson", "content/8/content/0/do", { params: { id: water.id } });
    const quiz = start.go.params;
    assert.deepEqual([start.go.screen, quiz.lesson, (await record("quiz", "q", quiz)).question], ["quiz", water.id, "First question on 💧 Water?"]);
    const choice = (letter, question) => ({ letter, text: question[`choice_${letter.toLowerCase()}`] });
    const firstQuestion = await record("quiz", "q", quiz);
    assert.deepEqual((await rows("quiz", "choices", quiz)).map((row) => row.letter), ["A", "B", "C", "D"]);
    assert.deepEqual(await press("quiz", "content/3/onOpen", { params: quiz, row: choice("A", firstQuestion) }), [{ celebrate: "Right!" }]);
    const [onwards] = await press("quiz", "content/6/do", { params: quiz });
    const second = onwards.go.params;
    assert.equal((await record("quiz", "q", second)).question, "Second question on 💧 Water?");
    assert.deepEqual(await press("quiz", "content/3/onOpen", { params: second, row: choice("A", await record("quiz", "q", second)) }), [], "a wrong answer");
    assert.equal((await rows("quiz", "mine", second))[0].answered, 2, "every question answered");
    const finished = await press("quiz", "content/7/do", { params: second });
    assert.deepEqual(finished, [{ celebrate: "Lesson done! 1 of 2 right ⭐" }, { go: { screen: "lesson", params: { id: water.id } } }]);
    // The person's own progress: the course's totals of it, as the course screen reads them.
    mineOf = async (id) => {
      const [done] = (await query("course", "done", { id })).totals;
      const [stars] = (await query("course", "stars", { id })).totals;
      return [done?.count ?? 0, stars?.total ?? 0];
    };
    assert.deepEqual(await mineOf(course.id), [1, 1]);
    // The Builder trying the course screen (app_try) reads its progress bars as a percentage, a hidden one marked so.
    assert.deepEqual((await apps.saveDraft(actor, app.slug, (await apps.get(app.slug, {}, options)).definition, "Try it", options)).errors, []);
    const tried = await home.apps.trial.tryScreen(ctx, { slug: app.slug, screen: "course", params: { id: course.id } });
    assert.deepEqual(tried.shown.parts.filter((part) => "progress" in part), [
      { progress: "Writing lessons: 3 of 3", percent: 100, hidden: true },
      { progress: "Your progress", percent: 33 }
    ]);
    // A lesson's pictures are cards right after its text, each its picture over its caption, shown once it has some
    // (D-247); its head keeps the one picture beside its title a lesson had before.
    const page = (await apps.get(app.slug, { version: "live", running: true }, options)).definition.screens.lesson.content;
    assert.deepEqual([page[0].image, page[6].value, page[7].type, page[7].image, page[7].title, page[7].showIf], [
      "=data.lesson.picture", "=data.lesson.text", "cards", "=row.picture", "=row.caption", "=data.lesson.status != \"Writing\" && data.lesson.pictures > 0.0"
    ]);
    const counted = async (id) => (await record("lesson", "lesson", { id })).pictures;
    assert.deepEqual([await counted(water.id), await counted(seedLessons[1].id)], [3, null], "a lesson without pictures counts none");
  });

  await context.test("planned again, a lesson that keeps its title keeps its progress, a new one is written and one left out is put away", async () => {
    // ---- Planned again: Water keeps its progress, Soil is new, Light is put away ----
    await press("course", "content/11/tabs/1/content/1/buttons/0/do", {
      params: { id: course.id },
      values: { goal: "How plants grow", level: "Just starting", changes: "Teach soil instead of light" }
    });
    await work();
    const replanPrompt = prompts.findLast((entry) => entry.system.includes("Plan a complete, fun course"));
    assert.match(replanPrompt.item, /What to change this time: Teach soil instead of light\\nThe course so far \(keep the exact titles of the lessons that stay\):\\nUNIT: 🌰 Seeds \| How seeds start\\nLESSON: 💧 Water \| Why seeds need water \| 1/u);
    const changed = await rows("unit", "lessons", { id: units[0].id });
    assert.deepEqual(changed.map((lesson) => [lesson.id === water.id, lesson.title, lesson.status]), [[true, "💧 Water", "New"], [false, "🪱 Soil", "New"]]);
    const [kept] = await rows("lesson", "mine", { id: water.id });
    assert.deepEqual([kept.done, kept.stars], [true, 1], "the kept lesson keeps the person's progress");
    const after = await record("course", "course", { id: course.id });
    assert.deepEqual([after.status, after.lessons, after.changes, ...(await mineOf(course.id))], ["Ready", 3, null, 1, 1]);
  });

  await context.test("a lesson written again starts fresh as New, with a new quiz", async () => {
    // ---- A lesson rewritten starts fresh as New, with a new quiz; the others keep theirs ----
    await press("lesson", "content/9/content/1/buttons/0/do", { params: { id: water.id }, values: { title: "💧 Water", goal: "Why seeds drink", request: "Shorter, please" } });
    await work();
    const rewritten = await record("lesson", "lesson", { id: water.id });
    assert.deepEqual([rewritten.status, rewritten.goal, rewritten.questions, rewritten.request], ["New", "Why seeds drink", 2, null]);
    assert.deepEqual(await rows("lesson", "mine", { id: water.id }), [], "the person's progress in it is put away");
    assert.match(prompts.at(-1).item, /Change this time: Shorter, please/u);
    assert.deepEqual(await mineOf(course.id), [0, 0]);
  });
  await context.test("a course is archived from its page and brought back from Archived courses or its page", async () => {
    // ---- A course archived from its page (its card only opens it, D-167): off Learn, kept in Archived courses, back with
    // Unarchive there or on its page ----
    const pressRow = async (screen, at, row) => (await runtime.action(ctx, { slug: app.slug, screen, path: at, row, params: {}, values: {} })).effects;
    assert.deepEqual(await press("course", "content/8/content/1/do", { params: { id: course.id } }), [{ notify: "Archived: it waits in Archived courses." }, { go: { screen: "learn", params: {} } }]);
    assert.deepEqual(await rows("learn", "study_courses_shown"), []);
    assert.deepEqual((await rows("archived", "courses")).map((row) => row.id), [course.id]);
    assert.deepEqual(await pressRow("archived", "content/0/trailing/button/do", course.id), [{ notify: "Back in your courses." }]);
    assert.deepEqual((await rows("learn", "study_courses_shown")).map((row) => row.id), [course.id]);
    assert.deepEqual(await rows("archived", "courses"), []);
    assert.deepEqual(await press("course", "content/8/content/1/do", { params: { id: course.id } }), [{ notify: "Archived: it waits in Archived courses." }, { go: { screen: "learn", params: {} } }]);
    assert.deepEqual((await rows("archived", "courses")).map((row) => row.id), [course.id]);
    assert.deepEqual(await press("course", "content/8/content/2/do", { params: { id: course.id } }), [{ notify: "Back in your courses." }]);
    assert.deepEqual(await rows("archived", "courses"), []);
  });

  await context.test("a book put away leaves the shelf at once, and its contents go with it", async () => {
    // ---- The book is put away from its page: it leaves the shelf at once, and its contents go with it ----
    await press("book", "content/12/content/1/do", { params: { id: book.id } });
    assert.deepEqual(await rows("books", "books_shown"), [], "off the shelf at once");
    await work();
    assert.deepEqual(await rows("book", "parts", { id: book.id }), [], "its contents go with it");
    assert.equal((await gate.read(ctx, "books")).records.length, 0, "the book is put away, not deleted");
  });
  await context.test("every bit of its AI work is its own bot's, and none of it failed", async () => {
    const failed = await knex("app_jobs").where({ app_id: app.id, status: "failed" });
    assert.deepEqual(failed.map((job) => job.error), []);
    const workers = await knex("app_jobs").where({ app_id: app.id }).distinct("bot_id");
    assert.deepEqual(workers.map((job) => String(job.bot_id)), [learner], "every bit of its AI work is its own bot's, never the main bot's");
  });
  await context.test("its tables are the template's", async () => {
    const tables = (await registry.loadTables(options)).map((table) => table.key).sort();
    assert.deepEqual(tables, ["book_parts", "books", "study_answers", "study_courses", "study_lessons", "study_pictures", "study_progress", "study_questions", "study_units"]);
  });
});

// Learn (the person, 29 Nov): their courses first, the form to make one in a dialog from a floating button, a tile for
// where to carry on, and archived courses off Learn in their own list until they're brought back. Tried as the Builder
// tries a draft, on its practice copy.
test("Study: Learn shows the person's courses and where to carry on, its form in a dialog, and archived ones apart", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-learn");
  // The new course's learner is the person: someone in the home.
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "member", status: "active" });
  const ctx = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  const { app, errors } = await home.apps.installTemplate(ctx, "study", {});
  assert.deepEqual(errors, []);
  const tryIt = (screen, settings = {}) => home.apps.trial.tryScreen(ctx, { slug: app.slug, screen, ...settings });
  // The parts shown: the focal tile, the cards with their rows, the way to archived courses, and the empty words.
  const shows = ({ shown }) => shown.parts
    .filter((part) => !part.hidden && (part.cards || part.list || part.focus || part.button === "Archived courses"))
    .map((part) => (part.cards || part.list ? `${part.items.length} courses` : part.focus ? `carry on: ${part.focus}` : part.button));

  const empty = await tryIt("learn");
  assert.deepEqual(shows(empty), ["0 courses"], "no course yet: no tile to carry on, and the cards say how to start one");
  assert.deepEqual((await tryIt("learn", { press: "Make a course" })).pressed.effects, [{ openDialog: "new_course" }], "the form is a dialog from the floating button");
  const made = await tryIt("learn", { press: "Make my course", values: { goal: "How plants grow" } });
  assert.deepEqual(made.pressed.effects, [{ closeDialog: "new_course" }, { celebrate: "Planning your course: it's ready in a minute or two!" }]);
  assert.deepEqual(shows(made), ["1 courses"], "their courses; nothing to carry on while it is only being planned");
  const course = made.shown.parts.find((part) => part.cards).items[0].id;

  const archived = await tryIt("course", { press: "Archive", params: { id: course } });
  assert.deepEqual(archived.pressed.saved, [{ table: "study_courses", id: course, action: "update", changed: { archived: [null, true] } }]);
  assert.deepEqual(shows(archived), ["0 courses", "Archived courses"], "none left on Learn: the way to the archived one");
  assert.deepEqual(shows(await tryIt("archived")), ["1 courses"]);
  const back = await tryIt("archived", { press: "Unarchive", row: course });
  assert.deepEqual(shows(back), ["0 courses"], "nothing left in Archived courses");
  assert.deepEqual(shows(await tryIt("learn")), ["1 courses"]);
});

// A course is ready only once every lesson of it is written (D-144): the bot writes them one at a time, and each one in
// sets off make_quiz, which must leave the course writing while others are still to come.
/** A test home whose main bot (Otto) does the scripts' AI work, as a home's does. */
async function homeWithBot(cleanup, knex, slug) {
  const bots = botsOf(knex);
  let mainBot = null;
  const faces = async () => [{ id: mainBot, name: "Otto", main: true, archived: false }];
  const home = await appsHome(cleanup, { slug, knex, records: { ...bots, directory: { ...bots.directory, homeBotFaces: faces } } });
  mainBot = String((await knex("bots").insert({ workspace_id: home.workspaceId, made_by: home.userId, name: "Otto", color: "#1E86FC" }).returning("id"))[0].id);
  return home;
}

test("Study: a course stays writing until its last lesson is in", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-writing");
  const { userId, options } = home;
  const { gate, apps, scripts, watches } = home.apps;
  const actor = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", { allowAi: true });
  assert.deepEqual(errors, []);
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, options);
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
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-study-no-ai-"));
  cleanup.after(() => rm(dir, { recursive: true, force: true }));
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  home.apps.useRecordFiles({
    write: store.writeRecordFile,
    remove: store.removeRecordFile,
    real: async (homeId, virtualPath) => (await store.existingFile(store.homePlace(homeId), virtualPath)).real
  });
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

  // Installed by an owner or admin (the Templates tab's install), the AI it needs is on from the start.
  const other = await appsHome(cleanup, { slug: "apps-study-ai-on", knex });
  const installed = await other.apps.installTemplate(other.ctx({ type: "person", id: other.userId, name: "Pat" }), "study", { allowAi: true });
  assert.equal(installed.aiOn, true);
  assert.deepEqual((await knex("apps").where({ id: installed.app.id }).first()).connected_access, ["ai"]);
});

// Each person's own progress (D-145): two people on one course each see only their own answers, stars, lessons done,
// what's next and retakes, though the course, its lessons and questions are everyone's; a lesson written again starts
// fresh for both.
test("Study: two people on one course each see only their own answers and progress", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "apps-study-two", knex });
  const { userId, workspaceId, options } = home;
  const { gate, apps, runtime, scripts, watches } = home.apps;
  const sam = String((await knex("users").orderBy("id").offset(1).first()).id);
  await knex("workspace_memberships").insert([
    { workspace_id: workspaceId, user_id: userId, role_sid: "member", status: "active" },
    { workspace_id: workspaceId, user_id: sam, role_sid: "member", status: "active" }
  ]);
  const pat = home.ctx({ type: "person", id: userId, name: "Pat" });
  const samCtx = { options: home.memberOptions(sam, home.workspace), actor: { type: "person", id: sam, name: "Sam" }, via: { kind: "data" } };
  const { app, errors } = await home.apps.installTemplate(pat, "study", { sample: true });
  assert.deepEqual(errors, []);
  await earlierTransactionsEnded(knex);
  await apps.publish(pat.actor, app.slug, {}, options);
  const as = (who) => ({
    press: async (screen, at, params, row) => (await runtime.action(who, { slug: app.slug, screen, path: at, params, values: {}, ...(row === undefined ? {} : { row }) })).effects,
    rows: async (screen, name, params) => (await runtime.query(who, { slug: app.slug, screen, query: name, params })).records,
    groups: async (screen, name, params) => (await runtime.query(who, { slug: app.slug, screen, query: name, params })).totals
  });
  const [P, S] = [as(pat), as(samCtx)];
  const [course] = await P.rows("learn", "study_courses_shown");
  const lessons = await P.rows("course", "lessons", { id: course.id });
  const water = lessons[0];
  const [first, second] = await P.rows("lesson", "questions", { id: water.id });

  // Pat answers both (one right, one wrong) and finishes the lesson; Sam answers the first wrong.
  const choose = (who, question, letter) => who.press("quiz", "content/3/onOpen", { lesson: water.id, id: question.id }, { letter, text: question[`choice_${letter.toLowerCase()}`] });
  assert.deepEqual(await choose(P, first, first.answer), [{ celebrate: "Right!" }]);
  await choose(P, second, second.answer === "A" ? "B" : "A");
  assert.deepEqual(await P.press("quiz", "content/7/do", { lesson: water.id, id: second.id }),
    [{ celebrate: "Lesson done! 1 of 2 right ⭐" }, { go: { screen: "lesson", params: { id: water.id } } }]);
  await choose(S, first, first.answer === "A" ? "B" : "A");

  const answerTo = async (who, question) => (await who.rows("quiz", "answer", { lesson: water.id, id: question.id })).map((row) => row.correct);
  assert.deepEqual([await answerTo(P, first), await answerTo(S, first), await answerTo(S, second)], [[true], [false], []], "each sees only their own answers");
  const progressOf = async (who) => (await who.rows("lesson", "mine", { id: water.id })).map((row) => [row.done, row.answered, row.stars]);
  assert.deepEqual([await progressOf(P), await progressOf(S)], [[[true, 2, 1]], [[false, 1, 0]]]);
  const doneOf = async (who) => (await who.groups("course", "done", { id: course.id })).map((group) => group.count);
  assert.deepEqual([await doneOf(P), await doneOf(S)], [[1], []], "lessons done are each person's");
  const next = async (who) => (await who.press("course", "content/8/content/0/do", { id: course.id }))[0].go.params.id;
  assert.deepEqual([await next(P), await next(S)], [lessons[1].id, water.id], "Continue is each person's next lesson");

  // Pat takes the quiz again: only Pat's answers go.
  await P.press("lesson", "content/8/content/1/do", { id: water.id });
  assert.deepEqual([await answerTo(P, first), await answerTo(S, first)], [[], [false]]);

  // The lesson is written again: it starts fresh for both.
  const tables = await home.apps.registry.loadTables(options);
  const field = (key) => tables.find((table) => table.key === "study_lessons").fields.find((entry) => entry.key === key).id;
  await gate.update(pat, "study_lessons", water.id, { [field("status")]: "Writing", [field("material")]: "" });
  await gate.update({ ...pat, actor: { type: "bot", id: "1", name: "Learner" } }, "study_lessons", water.id, { material: "Again.\nQUIZ\nQ: Why?\nA: a\nB: b\nC: c\nD: d\nANSWER: A\nWHY: So." });
  await earlierTransactionsEnded(knex);
  await scripts.runDue({ matchChanges: watches.matchChanges });
  assert.deepEqual([await progressOf(P), await progressOf(S)], [[], []]);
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
  const dir = await mkdtemp(path.join(os.tmpdir(), "mb-study-batch-"));
  cleanup.after(() => rm(dir, { recursive: true, force: true }));
  const store = createFileStore({ root: "", fallback: dir, ownStorage: async () => null, settle: async () => {}, explain: async () => {} });
  home.apps.useRecordFiles({
    write: store.writeRecordFile,
    remove: store.removeRecordFile,
    real: async (homeId, virtualPath) => (await store.existingFile(store.homePlace(homeId), virtualPath)).real
  });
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
  const course = await gate.create(ctx, "study_courses", { goal: "Plants", status: "Problem", note: "I couldn't write its lessons: no credit" });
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

// A unit's screen reads the person's progress in its own course (the data pass, 3 Dec): it read their 100 lessons
// finished most lately across every course, so past those, a lesson done long ago in this unit showed New and the unit's
// done count was short. The course's Units and a lesson's Put this lesson away open it with its course.
test("Study: a unit's screen has the person's progress in its course, past 120 lessons finished lately in another", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-unit");
  const { userId, options } = home;
  const { gate, apps, runtime, registry } = home.apps;
  // The person is a member, so their progress is theirs.
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: userId, role_sid: "member", status: "active" });
  const actor = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", {});
  assert.deepEqual(errors, []);
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, options);
  const ids = Object.fromEntries((await registry.loadTables(options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  const plants = await gate.create(ctx, "study_courses", { goal: "Plants", title: "Plants 101", status: "Ready" });
  const seeds = await gate.create(ctx, "study_units", { course: plants.id, title: "Seeds", position: 1 });
  const water = await gate.create(ctx, "study_lessons", { course: plants.id, unit: seeds.id, title: "Water", position: 101, status: "New" });
  await gate.create(ctx, "study_lessons", { course: plants.id, unit: seeds.id, title: "Light", position: 102, status: "New" });
  await gate.create(ctx, "study_progress", { course: plants.id, lesson: water.id, done: true, finished: "2026-01-05" });
  // Another course, with 120 lessons the person finished since.
  const knitting = await gate.create(ctx, "study_courses", { goal: "Knitting", title: "Knitting", status: "Ready" });
  const stitches = await gate.create(ctx, "study_units", { course: knitting.id, title: "Stitches", position: 1 });
  await gate.importRecords(ctx, "study_lessons", Array.from({ length: 120 }, (_, index) => ({
    [ids["study_lessons.course"]]: String(knitting.id), [ids["study_lessons.unit"]]: String(stitches.id), [ids["study_lessons.title"]]: `Stitch ${index + 1}`,
    [ids["study_lessons.position"]]: String(101 + index), [ids["study_lessons.status"]]: "New"
  })));
  const knitted = [];
  for (let number = 1; number <= 2; number += 1) {
    const { records } = await gate.read(ctx, "study_lessons", { where: null, page: { size: 100, number } });
    knitted.push(...records.filter((record) => String(record[ids["study_lessons.title"]]).startsWith("Stitch ")).map((record) => String(record.id)));
  }
  assert.equal(knitted.length, 120);
  await gate.importRecords(ctx, "study_progress", knitted.map((lesson, index) => ({
    [ids["study_progress.course"]]: String(knitting.id), [ids["study_progress.lesson"]]: lesson, [ids["study_progress.done"]]: "true",
    [ids["study_progress.finished"]]: `2026-11-${String((index % 28) + 1).padStart(2, "0")}`
  })));
  const query = (screen, name, params) => runtime.query(ctx, { slug: app.slug, screen, query: name, params });
  const press = async (screen, at, params, row) => (await runtime.action(ctx, { slug: app.slug, screen, path: at, params, values: {}, ...(row === undefined ? {} : { row }) })).effects;

  const mine = (await query("unit", "mine", { id: seeds.id, course: plants.id })).records;
  assert.deepEqual(mine.map((row) => [row.lesson.id, row.lesson.label, row.done]), [[String(water.id), "Water", true]]);
  // The course's Units open a unit with its course, and so does a lesson put away.
  // Where each is on its screen as the app shows it, its pieces laid out.
  const template = __testables.TEMPLATES.find((entry) => entry.key === "study");
  const { screens } = expandApp(template.definition, templateTables(template));
  const units = screens.course.content.findIndex((part) => part.type === "tabs");
  const lessonButtons = screens.lesson.content.findIndex((part) => JSON.stringify(part).includes("Put this lesson away"));
  const buttons = screens.lesson.content[lessonButtons].content.findIndex((part) => JSON.stringify(part).includes("Put this lesson away"));
  const putAwayAt = screens.lesson.content[lessonButtons].content[buttons].buttons.findIndex((button) => button.label === "Put this lesson away");
  assert.deepEqual(await press("course", `content/${units}/tabs/0/content/0/onOpen`, { id: plants.id }, seeds.id), [{ go: { screen: "unit", params: { id: String(seeds.id), course: String(plants.id) } } }]);
  const putAway = await press("lesson", `content/${lessonButtons}/content/${buttons}/buttons/${putAwayAt}/do`, { id: water.id });
  assert.deepEqual(putAway.at(-1), { go: { screen: "unit", params: { id: String(seeds.id), course: String(plants.id) } } });
});

// A unit moved keeps its lessons' numbers (the data pass, 3 Dec: a course goes by its units' places, then their lessons'),
// so a lesson added to a unit comes after the unit's last, whatever the unit's place now.
test("Study: a lesson added to a unit moved first comes after the unit's last lesson", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-add-lesson");
  const { userId, options } = home;
  const { gate, apps, runtime } = home.apps;
  const actor = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", {});
  assert.deepEqual(errors, []);
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, options);
  const plants = await gate.create(ctx, "study_courses", { goal: "Plants", title: "Plants 101", status: "Ready" });
  await gate.create(ctx, "study_units", { course: plants.id, title: "Seeds", position: 2 });
  // Leaves was the second unit, its lessons numbered 201 and 202, and was moved first.
  const leaves = await gate.create(ctx, "study_units", { course: plants.id, title: "Leaves", position: 1 });
  for (const [title, position] of [["Making food", 201], ["Sunlight", 202]]) {
    await gate.create(ctx, "study_lessons", { course: plants.id, unit: leaves.id, title, position, status: "New" });
  }
  const template = __testables.TEMPLATES.find((entry) => entry.key === "study");
  const unit = expandApp(template.definition, templateTables(template)).screens.unit;
  const dialog = unit.content.findIndex((part) => part.type === "dialog" && part.key === "add_lesson");
  const params = { id: leaves.id, course: plants.id };
  await runtime.action(ctx, { slug: app.slug, screen: "unit", path: `content/${dialog}/content/0/buttons/0/do`, params, values: { title: "Roots", goal: "What roots do" } });
  const lessons = (await runtime.query(ctx, { slug: app.slug, screen: "unit", query: "lessons", params })).records;
  assert.deepEqual(lessons.map((lesson) => [lesson.title, lesson.position]), [["Making food", 201], ["Sunlight", 202], ["Roots", 203]]);
});

// A lesson's picture that can't be drawn (D-247: AI isn't switched on for the app) says why, and takes the picture it
// had made for the drawing away again, so the lesson never shows a caption over no picture.
test("Study: a lesson's picture that can't be drawn says why and leaves no empty picture behind", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-no-picture");
  const { userId, options } = home;
  const { gate, apps, runtime } = home.apps;
  const actor = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", {});
  assert.deepEqual(errors, []);
  await earlierTransactionsEnded(knex);
  await apps.publish(actor, app.slug, {}, options);
  const course = await gate.create(ctx, "study_courses", { goal: "Plants", title: "Plants 101", status: "Ready" });
  const unit = await gate.create(ctx, "study_units", { course: course.id, title: "Seeds", position: 1 });
  const lesson = await gate.create(ctx, "study_lessons", { course: course.id, unit: unit.id, title: "Water", position: 101, status: "New", text: "Seeds drink." });
  const template = __testables.TEMPLATES.find((entry) => entry.key === "study");
  const page = expandApp(template.definition, templateTables(template)).screens.lesson;
  const dialog = page.content.findIndex((part) => part.type === "dialog" && part.key === "lesson_picture");
  const params = { id: lesson.id };
  const { effects } = await runtime.action(ctx, { slug: app.slug, screen: "lesson", path: `content/${dialog}/content/1/buttons/0/do`, params, values: { caption: "A seed drinking rain" } });
  assert.deepEqual(effects, [
    { closeDialog: "lesson_picture" },
    { notify: "I couldn't draw it: this app may not use bots and pictures: the home's owners and admins allow them in the app's Logic tab" }
  ]);
  assert.deepEqual((await runtime.query(ctx, { slug: app.slug, screen: "lesson", query: "study_pictures_shown", params })).records, []);
});

// Learner draws a lesson's pictures as its instructions say (D-247): with Study's draw_picture, naming each input the tool
// takes, so a call it makes fits the tool (D-245: a call that didn't fit was refused, and Learner drew in its chat).
test("Learner's instructions draw a lesson's pictures with every input Study's draw_picture tool takes", async () => {
  const learner = JSON.parse(await readFile(new URL("../../bot-templates/learner.json", import.meta.url), "utf8"));
  const tool = __testables.TEMPLATES.find((entry) => entry.key === "study").scripts.find((script) => script.key === "draw_picture").settings.tool;
  const [said] = /[^.]*draw_picture tool[^.]*\./u.exec(learner.instructions) || [""];
  assert.deepEqual(Object.keys(tool.input).filter((name) => !said.includes(`${name}, `)), [], said);
});
