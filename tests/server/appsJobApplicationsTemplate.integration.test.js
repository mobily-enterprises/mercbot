import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Job applications, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens. Each application becomes its
// applicant's own (D-145, amended 2026-12-02): the job hunt read as the person's own, yet every member of the home saw it.
const BEFORE = await templateBefore("jobApplicationsTemplateBefore.json");

/** Kim, a member of the home beside its owner, and her gate ctx. */
async function kimIn(home, knex, cleanup) {
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const [kim] = await knex("users").insert({ auth_provider: "test", auth_provider_user_sid: `kim-${stamp}`, email: `kim-${stamp}@example.com`, username: `kim${stamp}`, display_name: "Kim" }).returning("id");
  const kimId = String(kim.id ?? kim);
  cleanup.after(() => knex("users").where({ id: kimId }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: kimId, role_sid: "member", status: "active" });
  return { options: home.memberOptions(kimId, home.workspace, { role: "member", permissions: [] }), actor: { type: "person", id: kimId, name: "Kim" }, via: { kind: "data" } };
}

test("an app on the old Job applications takes the new template, keeps every record where it belongs, and each application becomes its applicant's own", async (context) => {
  const { cleanup, knex, home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "job_applications", slug: "job-applications-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "job_applications", { role: "Designer", status: "Interview", next_step: "Call", next_date: day(2) });
  await gate.create(ctx, "job_applications", { role: "Old", status: "Rejected" });
  const kim = await kimIn(home, knex, cleanup);
  await gate.create(kim, "job_applications", { role: "Kim's role", status: "Applied", salary: 5000000 });
  const read = async () => Object.fromEntries(await Promise.all(["job_applications"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const tables = await home.apps.registry.loadTables(home.options);
  const fieldId = (key) => tables.find((table) => table.key === "job_applications").fields.find((field) => field.key === key).id;
  const whose = fieldId("whose");
  const kimsId = before.job_applications.find((record) => record[fieldId("role")] === "Kim's role").id;
  const after = await read();
  assert.deepEqual(after.job_applications.map(({ [whose]: _whose, ...record }) => record), before.job_applications.filter((record) => record.id !== kimsId), "every record exactly as it was, Kim's now hers alone");
  assert.deepEqual(after.job_applications.map((record) => record[whose]?.id), after.job_applications.map(() => String(home.userId)), "Pat's own");
  assert.deepEqual((await gate.read(kim, "job_applications")).records.map((record) => [record.id, record[whose]?.id]), [[kimsId, kim.actor.id]], "Kim's own");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("applications", "job_applications_shown", "role"), ["Designer"]);
  assert.deepEqual(await shown("applications", "job_applications_shown_3", "role"), ["Old"]);
  assert.deepEqual(await shown("applications", "job_applications_shown_2", "role"), ["Designer"]);
});
