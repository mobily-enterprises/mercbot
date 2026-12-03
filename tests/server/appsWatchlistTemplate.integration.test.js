import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Films and shows, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every title exactly as it was: what's being watched or wanted, and everything.
const BEFORE = await templateBefore("watchlistTemplateBefore.json");

test("an app on the old watchlist takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "watchlist", slug: "watchlist-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "watchlist", { title: "The Bear", kind: "Series", status: "Watching" });
  await gate.create(ctx, "watchlist", { title: "Heat", kind: "Film", status: "Watched", rating: 4 });
  await gate.create(ctx, "watchlist", { title: "Arrival", kind: "Film", status: "Want to watch" });
  const read = async () => Object.fromEntries(await Promise.all(["watchlist"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("board", "watchlist_shown", "title"), ["The Bear"]);
  assert.deepEqual(await shown("board", "watchlist_shown_2", "title"), ["Arrival"]);
  assert.deepEqual(await shown("board", "watchlist_shown_3", "title"), ["Arrival", "Heat", "The Bear"]);
});
