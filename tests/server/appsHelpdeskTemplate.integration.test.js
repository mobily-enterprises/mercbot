import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The IT helpdesk, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("helpdeskTemplateBefore.json");

test("an app on the old IT helpdesk takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "helpdesk", slug: "helpdesk-update", before: BEFORE });
  const { gate } = home.apps;
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  await gate.create(ctx, "tickets", { title: "Printer", priority: "Urgent", status: "New", opened: at(-1) });
  await gate.create(ctx, "tickets", { title: "Fixed", status: "Resolved", opened: at(-5) });
  const read = async () => Object.fromEntries(await Promise.all(["tickets"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("tickets", "tickets_shown", "title"), ["Printer"]);
});
