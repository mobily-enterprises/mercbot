// Every template that carries tests (D-175) installed in a home of its own and its tests run, so a change to a
// template that breaks one of them fails the suite, as it would fail the person's app on its next save or update.
// They're shared among a few files (appsTemplateTests*.integration.test.js), each taking every `parts`th template from
// its `part`, so each file runs beside the others well inside the database suite's file bound instead of one file
// running them all one after another.
import assert from "node:assert/strict";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { appsHome } from "./appsHome.mjs";
import { cleanupStack } from "./cleanupStack.mjs";

/** The templates that carry tests, in the catalogue's order. */
export const TEMPLATES_WITH_TESTS = __testables.TEMPLATES.filter((template) => template.definition.tests?.length);

/**
 * Registers one test per template that carries tests, for the templates at `part`, `part + parts` and so on.
 * @param {number} part
 * @param {number} parts
 */
export function templateTests(part, parts) {
  for (const template of TEMPLATES_WITH_TESTS.filter((_, index) => index % parts === part)) {
    test(`${template.name}: its ${template.definition.tests.length} tests pass on a fresh install`, async (context) => {
      const cleanup = cleanupStack(context);
      const home = await appsHome(cleanup, { slug: `tpl-tests-${template.key}`.slice(0, 40) });
      // Its person is a member, as a home's owner always is, so "the person using it" (me) can be named in a record.
      await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
      const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
      const { app, errors } = await home.apps.installTemplate(ctx, template.key);
      assert.deepEqual(errors, []);
      const outcome = await home.apps.appTests.run(ctx, { slug: app.slug });
      assert.deepEqual(
        outcome.results.map((result) => [result.name, result.ok ? "passes" : result.why]),
        template.definition.tests.map((entry) => [entry.name, "passes"])
      );
      assert.equal(outcome.passed, true);
      assert.equal(outcome.line, `Tests: ${template.definition.tests.length} of ${template.definition.tests.length} pass`);
      // They are the app's own once installed, stored by ids and shown by names again, and Publish lets them through.
      assert.deepEqual((await home.apps.apps.get(app.slug, { version: "draft" }, home.options)).definition.tests, template.definition.tests);
      assert.equal((await home.apps.publishDraft(ctx, app.slug, { canManage: true })).number, 1);
    });
  }
}
