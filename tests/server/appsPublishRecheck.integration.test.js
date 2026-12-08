import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// Publishing re-runs the save's checks (D-283, 2026-12-08): a draft saved before a rule, or an older version restored,
// goes live only when it passes today's checks; refused, it says each finding in the save's own words and the live
// version stays as it was.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

// A dotted background at 20% strength: D-283's rule refuses anything behind the words over 6%.
const STRONG = ":root { background: radial-gradient(rgba(var(--v-theme-primary), 0.2) 2px, transparent 2px) 0 0 / 16px 16px }";
const FINDING = {
  path: "style (line 1)",
  message: "\"background\" draws a pattern behind the app's words at 20% strength: what's behind content stays faint, at most 6% " +
    "(a contrast of 1.15:1 with the page, in light and dark mode), so the words stay what people see. Draw its colours at 6% " +
    "or less, such as fill-opacity='0.06' in an SVG or rgba(var(--v-theme-primary), 0.06), and say the numbers when asked to make it lighter."
};

test("publishing and restoring run the save's checks on the version made live", async (context) => {
  const { knex, apps: capability, userId, options } = await appsHome(context, { slug: "apps-recheck" });
  const { registry, apps } = capability;
  const builder = { type: "bot", id: "1", name: "Builder" };
  const person = { type: "person", id: String(userId), name: "Owner" };
  await registry.createTable(builder, { key: "pets", fields: [{ key: "name", type: "text" }] }, options);
  const definition = (empty) => ({
    home: "list",
    screens: { list: { data: { all: { from: "pets", sort: "name" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }], empty }] } }
  });
  // A version saved under an older rule set: its stored definition given the strong background behind the check's back.
  const withStrongBackground = async (versionId) => {
    const row = await knex("app_versions").where({ id: versionId }).first();
    await knex("app_versions").where({ id: versionId }).update({ definition: JSON.stringify({ ...row.definition, style: STRONG }) });
  };
  const app = await apps.createApp(builder, { name: "Vet Nursing" }, options);
  const first = await (async () => {
    await apps.saveDraft(builder, app.slug, definition("No pets yet."), "First", options);
    return apps.publish(person, app.slug, {}, options);
  })();

  await context.test("a draft saved before a style rule is refused at publish with the save's finding, and the live version stays", async () => {
    const saved = await apps.saveDraft(builder, app.slug, definition("Nobody yet."), "Second", options);
    await withStrongBackground(saved.draftVersionId);
    await assert.rejects(apps.publish(person, app.slug, {}, options), {
      status: 409,
      code: "apps_check_failed",
      message: `Not published: the draft doesn't pass today's checks. ${FINDING.path}: ${FINDING.message} Ask the Builder to fix the app, then publish again.`,
      params: { errors: [FINDING] }
    });
    const live = await apps.get(app.slug, {}, options);
    assert.equal(live.version.number, 1);
    assert.equal(live.definition.screens.list.content[0].empty, "No pets yet.");
    assert.equal((await apps.get(app.slug, { version: "draft" }, options)).version.id, saved.draftVersionId, "the draft stays a draft");
  });

  await context.test("a clean draft publishes as the next version", async () => {
    await apps.saveDraft(builder, app.slug, definition("Nobody yet."), "Second, fixed", options);
    assert.equal((await apps.publish(person, app.slug, {}, options)).number, 2);
  });

  await context.test("an app of scripts alone, with no screen a save checked, publishes", async () => {
    const background = await apps.createApp(builder, { name: "Night jobs" }, options);
    const greet = { key: "greet", kind: "action", summary: "Greets", code: "async function main() { return { notify: \"hi\" } }", tests: [{ name: "says it", input: {}, expect: { notify: "hi" } }] };
    assert.deepEqual((await capability.scripts.save(builder, background.slug, greet, options)).errors, []);
    assert.equal((await apps.publish(person, background.slug, {}, options)).number, 1);
  });

  await context.test("restoring an older version that fails today's checks is refused with its finding, and the live version stays", async () => {
    await withStrongBackground(first.versionId);
    await assert.rejects(apps.restore(person, app.slug, first.versionId, {}, options), {
      status: 409,
      code: "apps_check_failed",
      message: `Version 1 wasn't restored: it doesn't pass today's checks. ${FINDING.path}: ${FINDING.message} ` +
        "The live version stays as it is: ask the Builder to make these changes in the draft, then publish it.",
      params: { errors: [FINDING], version: 1 }
    });
    const live = await apps.get(app.slug, {}, options);
    assert.equal(live.version.number, 2);
    assert.deepEqual((await apps.versions(app.slug, {}, options)).versions.map((version) => version.number), [2, 1]);
  });
});
