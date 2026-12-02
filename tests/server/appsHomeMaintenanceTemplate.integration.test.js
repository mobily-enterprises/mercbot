import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Home maintenance, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every job exactly as it was, soonest due first.
const BEFORE = await templateBefore("homeMaintenanceTemplateBefore.json");

test("an app on the old home maintenance takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "home_maintenance", slug: "home-maintenance-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "home_jobs", { task: "Boiler", area: "Heating", every_months: 12, next_due: day(30) });
  await gate.create(ctx, "home_jobs", { task: "Alarms", area: "Safety", every_months: 1, next_due: day(-2) });
  const read = async () => Object.fromEntries(await Promise.all(["home_jobs"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Each job exactly as it was, with the dates a tick keeps for its Undo new and empty.
  const jobs = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "home_jobs");
  const kept = Object.fromEntries(["done_before", "due_before"].map((key) => [jobs.fields.find((field) => field.key === key).id, null]));
  assert.deepEqual(await read(), { home_jobs: before.home_jobs.map((record) => ({ ...record, ...kept })) }, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("jobs", "home_jobs_shown", "task"), ["Alarms", "Boiler"]);
});
