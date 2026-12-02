import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Family recipes, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every recipe exactly as it was, with the favourites apart.
const BEFORE = await templateBefore("recipesTemplateBefore.json");

test("an app on the old recipes takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "recipes", slug: "recipes-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "recipes", { name: "Soup", course: "Starter", minutes: 30 });
  await gate.create(ctx, "recipes", { name: "Cake", course: "Baking", favourite: true });
  const read = async () => Object.fromEntries(await Promise.all(["recipes"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("recipes", "recipes_shown", "name"), ["Cake", "Soup"]);
  assert.deepEqual(await shown("recipes", "recipes_shown_2", "name"), ["Cake"]);
});
