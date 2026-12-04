import assert from "node:assert/strict";
import test from "node:test";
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
});
