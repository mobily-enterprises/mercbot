import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Visitor sign-in, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("visitorLogTemplateBefore.json");

test("an app on the old Visitor sign-in takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "visitor_log", slug: "visitor-log-update", before: BEFORE });
  const { gate } = home.apps;
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  await gate.create(ctx, "office_visits", { name: "Dan", visiting: "Ana", arrived: at(-0.1), status: "Here" });
  await gate.create(ctx, "office_visits", { name: "Eve", visiting: "Bo", arrived: at(-2), status: "Left" });
  const read = async () => Object.fromEntries(await Promise.all(["office_visits"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("here", "office_visits_shown", "name"), ["Dan"]);
  assert.deepEqual(await shown("visits", "office_visits_shown", "name"), ["Dan", "Eve"]);
});
