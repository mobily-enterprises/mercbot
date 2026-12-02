import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Health and safety incidents, remade on the ready-made pieces: an app made from the old template takes the new
// version with Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("incidentsTemplateBefore.json");

test("an app on the old Health and safety incidents takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "incidents", slug: "incidents-update", before: BEFORE });
  const { gate } = home.apps;
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  await gate.create(ctx, "incidents", { title: "Slip", happened: at(-1), description: "Wet floor", status: "Reported" });
  await gate.create(ctx, "incidents", { title: "Old", happened: at(-40), description: "Done", status: "Closed" });
  const read = async () => Object.fromEntries(await Promise.all(["incidents"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("incidents", "incidents_shown", "title"), ["Slip"]);
  assert.deepEqual(await shown("incidents", "incidents_shown_2", "title"), ["Old"]);
});
