import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Plant care, remade from the cheap-model Builder's Green Thumb (the plan's item 33): an app made from the old template
// (a table of plants, its next watering set by a Watered button) takes the new version with Has updates, and keeps its
// plants as they were, each in the right list by the day it's next due.
const BEFORE = await templateBefore("plantsTemplateBefore.json");

test("an app on the old Plant care takes the new one and keeps its plants, each in its list by when it's due", async (context) => {
  // Today stands still while the test runs: the plants' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, app, takeUpdate, records } = await oldTemplateApp(context, { key: "plants", slug: "plants-update", before: BEFORE });
  // Installed while the template was the old one, then published, with a plant on it.
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const monty = await home.apps.gate.create(ctx, "plants", { name: "Monty", kind: "Monstera", spot: "Living room", light: "Bright, no sun", water_every_days: 7, last_watered: day(-9), next_water: day(-2), notes: "Likes a mist" });
  await home.apps.gate.create(ctx, "plants", { name: "Basil", water_every_days: 7, last_watered: day(0), next_water: day(7) });
  const before = await records(["plants"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Each plant exactly as it was, with the pace its waterings learn new and empty, and the new words on when it needs
  // water worked out from its dates: Monty overdue, Basil due in a week.
  const plants = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "plants");
  const added = (values) => Object.fromEntries(Object.entries(values).map(([key, value]) => [plants.fields.find((field) => field.key === key).id, value]));
  const worked = [
    added({ pace_days: null, needs_water: true, overdue: true, water_words: "Overdue by 2 days" }),
    added({ pace_days: null, needs_water: false, overdue: false, water_words: "Water in 7 days" })
  ];
  assert.deepEqual(await records(["plants"]), { plants: before.plants.map((record, at) => ({ ...record, ...worked[at] })) }, "every plant exactly as it was");
  const shown = async (query) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "plants", query })).records.map((row) => row.name);
  assert.deepEqual(await shown("plants_shown"), ["Monty"], "the overdue plant needs water");
  assert.deepEqual(await shown("plants_shown_2"), ["Basil"], "the one watered today is coming up");
  // Its page: as it was, and overdue.
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "plant", query: "plants_record", params: { id: String(monty.id) } })).record;
  assert.deepEqual([page.name, page.last_watered, page.next_water, page.water_words, page.overdue], ["Monty", day(-9), day(-2), "Overdue by 2 days", true]);
});
