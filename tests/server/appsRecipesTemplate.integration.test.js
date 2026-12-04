import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Family recipes, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every recipe exactly as it was, with the favourites apart.
const BEFORE = await templateBefore("recipesTemplateBefore.json");

test("an app on the old recipes takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "recipes", slug: "recipes-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "recipes", { name: "Soup", course: "Starter", minutes: 30 });
  await gate.create(ctx, "recipes", { name: "Cake", course: "Baking", favourite: true });
  const before = await records(["recipes"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["recipes"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("recipes", "recipes_shown", "name"), ["Cake", "Soup"]);
  assert.deepEqual(await shown("recipes", "recipes_shown_2", "name"), ["Cake"]);
});
