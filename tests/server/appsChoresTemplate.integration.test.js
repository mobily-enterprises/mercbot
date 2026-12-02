import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Chores and points, remade on the ready-made pieces: an app made from the old template takes the new version and
// keeps every chore exactly as it was, each in its place: what's to do by when, what's waiting for a grown-up's OK,
// and the points.
const BEFORE = await templateBefore("choresTemplateBefore.json");

test("an app on the old chores takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "chores", slug: "chores-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "chores", { task: "Feed the cat", who: "Maya", points: 2, due: day(1), status: "To do" });
  await gate.create(ctx, "chores", { task: "Tidy up", who: "Theo", points: 5, due: day(-1), status: "Done" });
  await gate.create(ctx, "chores", { task: "Wash the car", who: "Maya", points: 8, due: day(-3), status: "Approved" });
  await gate.create(ctx, "chores", { task: "Water plants", who: "Theo", points: 1, due: day(2) });
  const read = async () => Object.fromEntries(await Promise.all(["chores"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("chores", "chores_shown", "task"), ["Feed the cat", "Water plants"]);
  assert.deepEqual(await shown("chores", "chores_shown_2", "task"), ["Tidy up"]);
});
