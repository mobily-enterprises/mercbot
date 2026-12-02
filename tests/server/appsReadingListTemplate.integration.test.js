import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Reading list, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every book exactly as it was, each in its place: what's on the shelf (being read, wanted, finished lately) and every
// book.
const BEFORE = await templateBefore("readingListTemplateBefore.json");

test("an app on the old reading list takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "reading_list", slug: "reading-list-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "books", { title: "Dune", status: "Reading" });
  await gate.create(ctx, "books", { title: "Emma", status: "Want to read" });
  await gate.create(ctx, "books", { title: "Ulysses", status: "Finished", finished: day(-400) });
  await gate.create(ctx, "books", { title: "Beloved", status: "Finished", finished: day(-30) });
  const read = async () => Object.fromEntries(await Promise.all(["books"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("shelf", "books_shown", "title"), ["Dune"]);
  assert.deepEqual(await shown("shelf", "books_shown_2", "title"), ["Emma"]);
  assert.deepEqual(await shown("shelf", "books_shown_3", "title"), ["Beloved"], "finished in the last year, never the one finished long ago");
});
