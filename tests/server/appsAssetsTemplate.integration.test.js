import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Asset register, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("assetsTemplateBefore.json");

test("an app on the old Asset register takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "assets", slug: "assets-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "assets", { name: "Laptop", kind: "Laptop", status: "In use", warranty_until: day(20) });
  await gate.create(ctx, "assets", { name: "Old chair", kind: "Furniture", status: "Retired" });
  const read = async () => Object.fromEntries(await Promise.all(["assets"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("assets", "assets_shown", "name"), ["Laptop"]);
  assert.deepEqual(await shown("assets", "assets_shown_2", "name"), ["Laptop"]);
});
