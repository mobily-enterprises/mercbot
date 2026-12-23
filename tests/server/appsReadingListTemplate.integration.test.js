import assert from "node:assert/strict";
import test from "node:test";
import { queriesDuring } from "../support/queryCount.mjs";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Reading list, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every book exactly as it was, each in its place: what's on the shelf (being read, wanted, finished lately) and every
// book.
const BEFORE = await templateBefore("readingListTemplateBefore.json");

test("an app on the old reading list takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "reading_list", slug: "reading-list-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "books", { title: "Dune", status: "Reading" });
  await gate.create(ctx, "books", { title: "Emma", status: "Want to read" });
  await gate.create(ctx, "books", { title: "Ulysses", status: "Finished", finished: day(-400) });
  await gate.create(ctx, "books", { title: "Beloved", status: "Finished", finished: day(-30) });
  const before = await records(["books"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["books"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("shelf", "books_shown", "title"), ["Dune"]);
  assert.deepEqual(await shown("shelf", "books_shown_2", "title"), ["Emma"]);
  assert.deepEqual(await shown("shelf", "books_shown_3", "title"), ["Beloved"], "finished in the last year, never the one finished long ago");
  assert.deepEqual(await shown("shelf", "books_shown_4", "title"), ["Ulysses"], "the one finished long ago, under Put down or read earlier");
});

// A book put down, or finished over a year ago, left every screen (the deep review, 12 Dec 2026): the shelf keeps what's
// being read, wanted and finished lately. They wait under "Put down or read earlier", as Assets' retired assets do
// (D-234), with a finished book that has no finishing day, which no list showed either.
test("books put down or finished over a year ago wait under Put down or read earlier, and only there", async (context) => {
  const { home, ctx, knex, takeUpdate, shown } = await oldTemplateApp(context, { key: "reading_list", slug: "reading-earlier", before: BEFORE });
  const { gate } = home.apps;
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  await gate.create(ctx, "books", { title: "Dune", status: "Reading" });
  await gate.create(ctx, "books", { title: "Beloved", status: "Finished", finished: day(-30) });
  await gate.create(ctx, "books", { title: "Ulysses", status: "Finished", finished: day(-400) });
  await gate.create(ctx, "books", { title: "Moby-Dick", status: "Gave up" });
  // Reaching Finished stamps today (its moves, D-334), so the day is cleared after, as a book finished before then has none.
  const middlemarch = await gate.create(ctx, "books", { title: "Middlemarch", status: "Finished" });
  await gate.update(ctx, "books", middlemarch.id, { finished: null });
  assert.deepEqual(await shown("shelf", "books_shown", "title"), ["Dune"]);
  assert.deepEqual(await shown("shelf", "books_shown_3", "title"), ["Beloved"]);
  assert.deepEqual(await shown("shelf", "books_shown_4", "title"), ["Middlemarch", "Moby-Dick", "Ulysses"]);
  // Its read is the same with many more books put down.
  const read = await queriesDuring(knex, () => shown("shelf", "books_shown_4", "title"));
  for (let index = 0; index < 30; index += 1) await gate.create(ctx, "books", { title: `Zz ${String(index).padStart(2, "0")}`, status: "Gave up" });
  assert.equal(await queriesDuring(knex, () => shown("shelf", "books_shown_4", "title")), read);
});
