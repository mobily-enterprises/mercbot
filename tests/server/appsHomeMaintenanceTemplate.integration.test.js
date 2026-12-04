import assert from "node:assert/strict";
import test from "node:test";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Home maintenance, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every job exactly as it was, soonest due first.
const BEFORE = await templateBefore("homeMaintenanceTemplateBefore.json");

test("an app on the old home maintenance takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "home_maintenance", slug: "home-maintenance-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "home_jobs", { task: "Boiler", area: "Heating", every_months: 12, next_due: day(30) });
  await gate.create(ctx, "home_jobs", { task: "Alarms", area: "Safety", every_months: 1, next_due: day(-2) });
  const before = await records(["home_jobs"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Each job exactly as it was, with the dates a tick keeps for its Undo new and empty.
  const jobs = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "home_jobs");
  const kept = Object.fromEntries(["done_before", "due_before"].map((key) => [jobs.fields.find((field) => field.key === key).id, null]));
  assert.deepEqual(await records(["home_jobs"]), { home_jobs: before.home_jobs.map((record) => ({ ...record, ...kept })) }, "every record exactly as it was");
  assert.deepEqual(await shown("jobs", "home_jobs_shown", "task"), ["Alarms", "Boiler"]);
});
