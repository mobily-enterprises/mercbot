import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Hiring pipeline, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("hiringTemplateBefore.json");

test("an app on the old Hiring pipeline takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "hiring", slug: "hiring-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "candidates", { name: "Ada", role: "Designer", stage: "Interview" });
  await gate.create(ctx, "candidates", { name: "Ben", role: "Designer", stage: "Hired" });
  const read = async () => Object.fromEntries(await Promise.all(["candidates"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("candidates", "candidates_shown", "name"), ["Ada"]);
  assert.deepEqual(await shown("candidates", "candidates_shown_2", "name"), ["Ben"]);
});
