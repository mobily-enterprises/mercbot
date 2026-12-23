import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test, { after, before } from "node:test";
import { homeWithBot, recordFilesIn } from "../support/studyHomes.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";

// Study's books (D-143) on the test database: read_book run as the watches run it once a book's file is given, through
// the real gate, and what it says on a book it couldn't read, or read only in part, or had no room for in its run; a
// course made from a book's page; and the course form's book choices past a page of books. Study is installed and
// published once, with AI allowed, so a reading queues its batch for the bot (a job the test never runs: no model is
// reached). Each test first runs what earlier ones left due and clears the AI work queued (an app has at most 3 batches
// for a bot at once), so its own run takes only its own books.

const LATER = "I read the other books added with it first: press Read it again to read this one.";
/** A paragraph of exactly 6,998 characters: with the blank line after it, one of a book's parts at their largest (7,000). */
const paragraph = (number) => `${(`Part ${number}. ${"Seeds wait in the soil until rain comes. ".repeat(180)}`).slice(0, 6997)}.`;
const bookOf = (paragraphs) => Array.from({ length: paragraphs }, (_, index) => paragraph(index + 1)).join("\n\n");

const cleanups = [];
let study = null;
before(async () => {
  const knex = await connectTestDatabase();
  const cleanup = { after: (work) => cleanups.push(work) };
  cleanup.after(() => knex.destroy());
  const home = await homeWithBot(cleanup, knex, "apps-study-books");
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "member", status: "active" });
  const dir = await recordFilesIn(home, cleanup, "mb-study-books-");
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { app, errors } = await home.apps.installTemplate(ctx, "study", { allowAi: true });
  assert.deepEqual(errors, []);
  await earlierTransactionsEnded(knex);
  await home.apps.apps.publish(actor, app.slug, {}, home.options);
  const { gate, runtime, scripts, watches } = home.apps;
  /** The due jobs, as the watches loop runs them: those watching books take the files given since their last run. */
  const run = async () => {
    await earlierTransactionsEnded(knex);
    await scripts.runDue({ matchChanges: watches.matchChanges });
  };
  study = {
    knex,
    home,
    ctx,
    app,
    /** A book with `text` as its file `name` (of `type`), attached as a person attaches one. */
    book: async (title, name, text, type = "text/plain") => {
      const made = await gate.create(ctx, "books", { title, author: "Ana Ruiz" });
      const source = path.join(dir, `${made.id}-${name}`);
      await writeFile(source, text);
      await gate.attachFile(ctx, "books", made.id, "file", { source, name, type });
      return String(made.id);
    },
    run,
    /** What earlier tests left due run, and no AI work waiting. */
    settle: async () => {
      await run();
      await knex("app_jobs").where({ app_id: app.id }).del();
    },
    /** A book as its page shows it: its state, its note and how many parts it has. */
    shelf: async (id) => {
      const { record } = await runtime.query(ctx, { slug: app.slug, screen: "book", query: "book", params: { id } });
      return [record.contents_status, record.contents_note, record.parts];
    },
    /** The batches queued for the bot: each one's steps, by record and field. */
    batches: async () => (await knex("app_jobs").where({ app_id: app.id, kind: "ai_batch" }).orderBy("id")).map((job) => job.steps.map((step) => [step.table, step.into]))
  };
});
after(async () => {
  while (cleanups.length) await cleanups.pop()();
});

test("Study: a book whose file has no text says so, and that a scanned book needs its text first", async () => {
  await study.settle();
  const id = await study.book("Scanned", "scanned.txt", "\n\n   \n");
  await study.run();
  assert.deepEqual(await study.shelf(id), ["Problem", "This file has no text I can read. A scanned book needs its text first: try a text, Word or PDF file with words in it.", 0]);
  assert.deepEqual(await study.batches(), []);
});

test("Study: a book whose file can't be read as text says why on the book", async () => {
  await study.settle();
  const id = await study.book("Scans", "scans.zip", "PK not text", "application/zip");
  await study.run();
  assert.deepEqual(await study.shelf(id), ["Problem", "I couldn't read this file: scans.zip can't be read as text here: give it as a text, Word or PDF file.", 0]);
  assert.deepEqual(await study.batches(), []);
});

test("Study: a book longer than 80 parts is read to its 80th, saying it's a long one and about how many pages", async () => {
  await study.settle();
  // 85 parts of text: the first 80 are read, 80 × 6,998 characters, about 280 pages of 2,000.
  const id = await study.book("Oceans", "oceans.txt", bookOf(85));
  await study.run();
  assert.deepEqual(await study.shelf(id), ["Reading", "It's a long one: I read the first 80 parts, about 280 pages.", 80]);
  assert.deepEqual((await study.batches()).map((steps) => steps.length), [80]);
});

test("Study: a book of a batch past the run's 100 parts waits in Problem, saying to read it again", async () => {
  await study.settle();
  // Two books of 80 parts each, given their files together: the first's 80 are the run's, the second's would take it
  // past 100.
  const first = await study.book("Rivers", "rivers.txt", bookOf(80));
  const second = await study.book("Lakes", "lakes.txt", bookOf(80));
  await study.run();
  assert.deepEqual([await study.shelf(first), await study.shelf(second)], [["Reading", null, 80], ["Problem", LATER, 0]]);
  // One batch for the bot, of the first book's parts alone.
  assert.deepEqual(await study.batches(), [Array.from({ length: 80 }, () => ["book_parts", "summary"])]);
});

test("Study: a course made from a book's page is that book's", async () => {
  const { home, ctx, app } = study;
  const { gate, runtime } = home.apps;
  const book = await gate.create(ctx, "books", { title: "Mountains", author: "Ana Ruiz" });
  const template = __testables.TEMPLATES.find((entry) => entry.key === "study");
  const page = expandApp(template.definition, templateTables(template)).screens.book;
  const dialog = page.content.findIndex((part) => part.type === "dialog" && part.key === "new_course");
  const { effects } = await runtime.action(ctx, { slug: app.slug, screen: "book", path: `content/${dialog}/content/0/buttons/0/do`, params: { id: String(book.id) }, values: { goal: "How mountains form" } });
  assert.deepEqual(effects, [{ closeDialog: "new_course" }, { celebrate: "Planning your course: find it under Learn in a minute or two!" }]);
  const courses = (await runtime.query(ctx, { slug: app.slug, screen: "learn", query: "study_courses_shown" })).records;
  // A course's card is titled by its goal until it's planned.
  const made = courses.find((course) => course.title === "How mountains form");
  const { record } = await runtime.query(ctx, { slug: app.slug, screen: "course", query: "course", params: { id: made.id } });
  assert.deepEqual([record.goal, record.status, record.book], ["How mountains form", "Planning", { id: String(book.id), label: "Mountains", obsolete: false, missing: false }]);
});

test("Study: of 120 books read, the course form offers the first 100 by title and finds the 120th by its title", async () => {
  const { home, ctx, app } = study;
  const { gate, runtime, registry } = home.apps;
  const ids = Object.fromEntries((await registry.loadTables(home.options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));
  const titles = Array.from({ length: 120 }, (_, index) => `Shelf book ${String(index + 1).padStart(3, "0")}`);
  await gate.importRecords(ctx, "books", titles.map((title) => ({ [ids["books.title"]]: title, [ids["books.contents_status"]]: "Reading" })));
  const made = [];
  for (let number = 1; made.length < 120; number += 1) {
    const { records } = await gate.read(ctx, "books", { where: null, page: { size: 100, number } });
    if (!records.length) break;
    made.push(...records.filter((record) => titles.includes(record[ids["books.title"]])));
  }
  // Each read: one part, summarised.
  await gate.importRecords(ctx, "book_parts", made.map((record) => ({ [ids["book_parts.book"]]: String(record.id), [ids["book_parts.position"]]: "1", [ids["book_parts.summary"]]: "Read." })));
  // The course form, in the New course dialog of Learn as Study shows it.
  const template = __testables.TEMPLATES.find((entry) => entry.key === "study");
  const learn = expandApp(template.definition, templateTables(template)).screens.learn;
  const dialog = learn.content.findIndex((part) => part.type === "dialog" && part.key === "new_course");
  const form = learn.content[dialog].content.findIndex((part) => part.type === "form");
  const choices = async (search = "") =>
    (await runtime.linkChoices(ctx, { slug: app.slug, version: "live", screen: "learn", path: `content/${dialog}/content/${form}`, field: "book", search }))
      .items.map((item) => item.title);
  assert.deepEqual(await choices(), titles.slice(0, 100));
  assert.deepEqual(await choices("Shelf book 120"), ["Shelf book 120"]);
});
