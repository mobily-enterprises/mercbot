import assert from "node:assert/strict";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";

// Every template that carries tests (D-175) is installed in a home of its own and has its tests run, so a change to a
// template that breaks one of them fails the suite, as it would fail the person's app on its next save or update. A
// template's tests are the reference for what an app keeps: few, one for each thing a person does.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const withTests = __testables.TEMPLATES.filter((template) => template.definition.tests?.length);

test("the templates that carry tests are the ones this file runs", () => {
  assert.ok(withTests.some((template) => template.key === "shopping_list"), "Shopping is the reference");
  assert.ok(withTests.every((template) => template.definition.tests.length <= 20), "no template has more tests than an app may");
});

for (const template of withTests) {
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
