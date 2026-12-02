import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Habit tracker, remade on the ready-made pieces: an app made from the old template takes the new version and
// keeps every habit and day done exactly as they were; Today lists the active habits with how their week goes.
const BEFORE = await templateBefore("habitsTemplateBefore.json");

test("an app on the old habits takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "habits", slug: "habits-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const walk = await gate.create(ctx, "habits", { name: "Walk", per_week: 5, active: true });
  await gate.create(ctx, "habits", { name: "Old habit", active: false });
  await gate.create(ctx, "habit_checks", { habit: walk.id, day: day(0) });
  const read = async () => Object.fromEntries(await Promise.all(["habits", "habit_checks"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual((await query("today", "habits_shown")).map((row) => [row.name, row.done_today, row.this_week]), [["Walk", true, 1]]);
  assert.deepEqual(await shown("habits", "habits_shown", "name"), ["Old habit", "Walk"]);
});
