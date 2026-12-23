import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asMember, asOwner, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Job applications, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens. Each application becomes its
// applicant's own (D-145, amended 2026-12-02): the job hunt read as the person's own, yet every member of the home saw it.
const BEFORE = await templateBefore("jobApplicationsTemplateBefore.json");

test("an app on the old Job applications takes the new template, keeps every record where it belongs, and each application becomes its applicant's own", async (context) => {
  const { cleanup, home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "job_applications", slug: "job-applications-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "job_applications", { role: "Designer", status: "Interview", next_step: "Call", next_date: day(2) });
  await gate.create(ctx, "job_applications", { role: "Old", status: "Rejected" });
  const kim = await asMember(home, cleanup, "Kim");
  await gate.create(kim, "job_applications", { role: "Kim's role", status: "Applied", salary: 5000000 });
  const before = await records(["job_applications"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const tables = await home.apps.registry.loadTables(home.options);
  const fieldId = (key) => tables.find((table) => table.key === "job_applications").fields.find((field) => field.key === key).id;
  const whose = fieldId("whose");
  const kimsId = before.job_applications.find((record) => record[fieldId("role")] === "Kim's role").id;
  const after = await records(["job_applications"]);
  assert.deepEqual(after.job_applications.map(({ [whose]: _whose, ...record }) => record), before.job_applications.filter((record) => record.id !== kimsId), "every record exactly as it was, Kim's now hers alone");
  assert.deepEqual(after.job_applications.map((record) => record[whose]?.id), after.job_applications.map(() => String(home.userId)), "Pat's own");
  assert.deepEqual((await gate.read(kim, "job_applications")).records.map((record) => [record.id, record[whose]?.id]), [[kimsId, kim.actor.id]], "Kim's own");
  assert.deepEqual(await shown("applications", "job_applications_shown", "role"), ["Designer"]);
  assert.deepEqual(await shown("applications", "job_applications_shown_3", "role"), ["Old"]);
  assert.deepEqual(await shown("applications", "job_applications_shown_2", "role"), ["Designer"]);
});

// By stage groups the applications by their stage, in the stages' own order, the first (Saved) first: the stages sorted as
// words would put Saved last.
test("By stage lists Saved first, then Applied, Interview and Offer", async (context) => {
  const home = await appsHome(cleanupStack(context), { slug: "job-applications-stages" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "job_applications");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  for (const status of ["Offer", "Applied", "Saved", "Interview"]) await home.apps.gate.create(ctx, "job_applications", { role: `${status} role`, status });
  const rows = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "applications", query: "job_applications_shown" })).records;
  assert.deepEqual(rows.map((row) => row.status), ["Saved", "Applied", "Interview", "Offer"]);
});
