import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The CRM, remade on the ready-made pieces: an app made from the old template takes the new version with Has updates
// and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("crmTemplateBefore.json");

test("an app on the old CRM takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "crm", slug: "crm-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const ana = await gate.create(ctx, "contacts", { name: "Ana" });
  await gate.create(ctx, "crm_contacts", { contact: ana.id, stage: "Qualified", value: 1000, next_step: "Call", next_step_date: day(2) });
  await gate.create(ctx, "deals", { title: "Refresh", contact: ana.id, amount: 5000, stage: "Proposal" });
  const read = async () => Object.fromEntries(await Promise.all(["crm_contacts", "deals"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual((await query("pipeline", "crm_contacts_shown")).map((row) => [row.contact?.label, row.stage, row.value]), [["Ana", "Qualified", 1000]]);
  assert.deepEqual(await shown("deals", "deals_shown", "title"), ["Refresh"]);
  assert.deepEqual(await shown("contact", "deals_shown", "title", { id: String(ana.id) }), ["Refresh"]);
});
