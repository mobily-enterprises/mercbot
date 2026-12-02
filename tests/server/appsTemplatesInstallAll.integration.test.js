import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

// Its own file (split from appsTemplates.integration.test.js, 30 Nov): installing every template, then every fresh copy,
// is a minute of real work on its own (each template's scripts run their tests as they're saved), so it runs beside the
// other template tests rather than after them in one file.
// Every ready-made app installs with its sample data, one after another in the same home, as a person trying the
// catalogue would: each draft passes its save check on the tables it made or reused, and no sample record is refused.
test("every template, all of them in one home", async (context) => {
  const { apps: capability, userId, workspaceId, knex, ctx: ctxOf } = await appsHome(context, { slug: "apps-tpl-all" });
  // Someone of the home, as whoever installs is: a personal table's sample records (Journal's, Workouts') are theirs.
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = ctxOf({ type: "person", id: String(userId), name: "Pat" });
  const { __testables } = await import("../../packages/apps/src/server/templates.js");
  const installed = [];
  await context.test("every template installs with its sample data, none of it refused", async () => {
    const problems = [];
    for (const template of __testables.TEMPLATES) {
      const done = await capability.installTemplate(ctx, template.key, { sample: true }).catch((error) => ({ errors: [error.message], skipped: 0 }));
      if (done.errors.length || done.skipped) problems.push(`${template.key}: ${done.skipped} skipped, ${JSON.stringify(done.errors.slice(0, 2))}`);
      if (done.app) installed.push(done.app.slug);
    }
    assert.deepEqual(problems, []);
  });
  // Each, as its template made it, differs from it in nothing (D-162): the Builder's comparison never invents a change.
  await context.test("each app as its template made it differs from the template in nothing", async () => {
    const problems = [];
    for (const slug of installed) {
      const compared = await capability.compareWithTemplate(ctx.options, slug);
      const differences = [
        ...["added", "removed"].flatMap((kind) => [...compared.screens[kind].map((key) => `screen ${key} ${kind}`), ...compared.scripts[kind].map((key) => `script ${key} ${kind}`)]),
        ...compared.screens.changed.map((part) => `screen ${part.key} changed`),
        ...compared.scripts.changed.map((part) => `script ${part.key} changed`),
        ...compared.newTables.map((key) => `table ${key} new`),
        ...compared.newFields.map((entry) => `fields new in ${entry.table}`),
        ...(compared.otherSettingsChange ? ["its other settings changed"] : [])
      ];
      if (differences.length) problems.push(`${slug}: ${differences.slice(0, 4).join(", ")}`);
    }
    assert.deepEqual(problems, []);
  });
  // And each again as a copy that starts fresh (D-141): on tables of its own, the sample in them, none of the first's.
  await context.test("each template that can installs again as a fresh copy, on tables of its own", async () => {
    const problems = [];
    const { canStartFresh } = await import("../../packages/apps/src/server/templateCopies.js");
    const { CATALOG } = await import("../../packages/apps/src/server/tableCatalog.js");
    for (const template of __testables.TEMPLATES.filter(canStartFresh)) {
      const copy = await capability.installTemplate(ctx, template.key, { sample: true, again: true, fresh: true }).catch((error) => ({ errors: [error.message], skipped: 0 }));
      if (copy.errors.length || copy.skipped) problems.push(`${template.key} copy: ${copy.skipped} skipped, ${JSON.stringify(copy.errors.slice(0, 2))}`);
      if (!copy.app) continue;
      // Its definition, by names, names none of the first app's own tables.
      const named = JSON.stringify((await capability.apps.get(copy.app.slug, { version: "draft" }, ctx.options)).definition);
      const firsts = template.tables.filter((table) => !CATALOG.has(table.key)).filter((table) => new RegExp(`"(from|table|record)":"${table.key}"`, "u").test(named)).map((table) => table.key);
      if (firsts.length) problems.push(`${template.key} copy uses the first app's ${firsts.join(", ")}`);
    }
    assert.deepEqual(problems, []);
  });
});
