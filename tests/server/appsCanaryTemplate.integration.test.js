import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Canary, remade on the ready-made pieces: an app made from the old template takes the new version with Has updates
// and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("canaryTemplateBefore.json");

test("an app on the old Canary takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "canary", slug: "canary-update", before: BEFORE });
  const { gate } = home.apps;
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  await gate.create(ctx, "emails", { message_id: "m1", subject: "Blocked", verdict: "URGENT: card", received: at(-0.1) });
  await gate.create(ctx, "emails", { message_id: "m2", subject: "Sale", verdict: "Not urgent", received: at(-0.2) });
  const read = async () => Object.fromEntries(await Promise.all(["emails"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("urgent", "emails_shown", "subject"), ["Blocked"]);
  assert.deepEqual(await shown("urgent", "emails_shown_2", "subject"), ["Blocked", "Sale"]);
});
