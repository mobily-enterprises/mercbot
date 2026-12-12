import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";

// Its own file (split from appsTemplates.integration.test.js, 30 Nov): installing every template is half a minute of real
// work on its own (each template's scripts run their tests as they're saved), so it runs beside the other template tests
// rather than after them in one file. Each template's fresh copy (D-141) installs beside the template in the home its own
// tests have (tests/support/templateTests.mjs), which pays for nothing but the copy.
// Every ready-made app installs with its sample data, one after another in the same home, as a person trying the
// catalogue would: each draft passes its save check on the tables it made or reused, and no sample record is refused.
// Each install is a test of its own, in the catalogue's order, in the home the ones before it filled.
describe("every template, all of them in one home", () => {
  const cleanup = cleanupStack({ after });
  let capability = null;
  let ctx = null;
  // Each template's app, by the template's key.
  const installed = new Map();
  before(async () => {
    const home = await appsHome(cleanup, { slug: "apps-tpl-all" });
    capability = home.apps;
    // Someone of the home, as whoever installs is: a personal table's sample records (Journal's, Workouts') are theirs.
    await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
    ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  });
  for (const template of __testables.TEMPLATES) {
    test(`${template.name} installs with its sample data beside the apps before it, none of it refused`, async () => {
      const done = await capability.installTemplate(ctx, template.key, { sample: true }).catch((error) => ({ errors: [error.message], skipped: 0 }));
      if (done.app) installed.set(template.key, done.app.slug);
      assert.deepEqual([done.errors.slice(0, 2), done.skipped], [[], 0]);
    });
  }
  // Each, as its template made it, differs from it in nothing (D-162): the Builder's comparison never invents a change.
  test("each app as its template made it differs from the template in nothing", async () => {
    const problems = [];
    for (const slug of installed.values()) {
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
  // Publishing re-runs the save's checks (D-283, 2026-12-08): every template's draft passes them again as it goes live,
  // each its own test, in the order they were installed.
  test("every template made an app", () => {
    assert.equal(installed.size, __testables.TEMPLATES.length);
  });
  for (const template of __testables.TEMPLATES) {
    test(`${template.name}'s draft publishes`, async () => {
      const slug = installed.get(template.key);
      assert.ok(slug, `${template.name} made no app`);
      await capability.apps.publish(ctx.actor, slug, { canManage: true }, ctx.options);
    });
  }
});
