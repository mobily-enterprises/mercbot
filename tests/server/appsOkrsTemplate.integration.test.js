import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Goals and key results, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("okrsTemplateBefore.json");

test("an app on the old Goals and key results takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "okrs", slug: "okrs-update", before: BEFORE });
  const { gate } = home.apps;
  const grow = await gate.create(ctx, "objectives", { title: "Grow", status: "At risk" });
  await gate.create(ctx, "key_results", { objective: grow.id, title: "Customers", start_value: 0, target: 40, current: 10 });
  const read = async () => Object.fromEntries(await Promise.all(["objectives", "key_results"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("objectives", "objectives_shown", "title"), ["Grow"]);
  assert.deepEqual(await shown("objective", "key_results_shown", "title", { id: String(grow.id) }), ["Customers"]);
});
