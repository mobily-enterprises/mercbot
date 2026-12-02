import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Job applications, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("jobApplicationsTemplateBefore.json");

test("an app on the old Job applications takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "job_applications", slug: "job-applications-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "job_applications", { role: "Designer", status: "Interview", next_step: "Call", next_date: day(2) });
  await gate.create(ctx, "job_applications", { role: "Old", status: "Rejected" });
  const read = async () => Object.fromEntries(await Promise.all(["job_applications"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("applications", "job_applications_shown", "role"), ["Designer"]);
  assert.deepEqual(await shown("applications", "job_applications_shown_2", "role"), ["Old"]);
  assert.deepEqual(await shown("next", "job_applications_shown", "role"), ["Designer"]);
});
