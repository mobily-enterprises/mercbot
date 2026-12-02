import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Stock, remade on the ready-made pieces: an app made from the old template takes the new version with Has updates and
// keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("stockTemplateBefore.json");

test("an app on the old Stock takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "stock", slug: "stock-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "items", { name: "Paper", quantity: 3, reorder_at: 5 });
  await gate.create(ctx, "items", { name: "Beans", quantity: 12, reorder_at: 4 });
  const read = async () => Object.fromEntries(await Promise.all(["items"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("items", "items_shown", "name"), ["Beans", "Paper"]);
  assert.deepEqual(await shown("items", "items_shown_2", "name"), ["Paper"]);
});
