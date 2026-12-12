import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Films and shows, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every title exactly as it was: what's being watched or wanted, and everything.
const BEFORE = await templateBefore("watchlistTemplateBefore.json");

test("an app on the old watchlist takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "watchlist", slug: "watchlist-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "watchlist", { title: "The Bear", kind: "Series", status: "Watching" });
  await gate.create(ctx, "watchlist", { title: "Heat", kind: "Film", status: "Watched", rating: 4 });
  await gate.create(ctx, "watchlist", { title: "Arrival", kind: "Film", status: "Want to watch" });
  const before = await records(["watchlist"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["watchlist"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("board", "watchlist_shown", "title"), ["The Bear"]);
  assert.deepEqual(await shown("board", "watchlist_shown_2", "title"), ["Arrival"]);
  assert.deepEqual(await shown("board", "watchlist_shown_3", "title"), ["Arrival", "Heat", "The Bear"]);
});

// The old version is installed through today's save check (oldTemplateApp): one it refuses never made the app the test
// then updates, so the test stops there, saying why, rather than proving an update from a version it never had. (A
// screen naming no parent isn't such a version: oldTemplateApp gives it one to install and takes it away again, as old
// homes hold it.)
test("an old template today's save check refuses stops its update test, saying why", async (context) => {
  const before = structuredClone(BEFORE);
  before.definition.screens.title.title = "";
  await assert.rejects(oldTemplateApp(context, { key: "watchlist", slug: "watchlist-refused", before }), {
    message: 'The watchlist template as it was doesn\'t install today: screens.title.title: is the screen\'s title in its top bar: words (at most 80 characters), or a formula such as "=data.item.name".'
  });
});
