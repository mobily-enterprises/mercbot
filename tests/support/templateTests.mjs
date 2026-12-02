// Two kinds of template test share this module. Every template installed in a home of its own, as a person's first app
// from it: one that carries tests (D-175) has them run, so a change to a template that breaks one of them fails the
// suite, as it would fail the person's app on its next save or update; and one whose copy can start fresh (D-141) installs
// again beside it as a fresh copy, on tables of its own, the copy's install paying for nothing but itself. They're shared
// among a few files (appsTemplateTests*.integration.test.js), each taking every `parts`th template from its `part`, so
// the files run beside each other instead of one file running them all one after another. And an app made from a
// template as it was, which then takes the template's update (`oldTemplateApp`, the apps*Template.integration.test.js
// files).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { CATALOG } from "../../packages/apps/src/server/tableCatalog.js";
import { canStartFresh } from "../../packages/apps/src/server/templateCopies.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "./appsFeatures.mjs";
import { appsHome } from "./appsHome.mjs";
import { startBotRecords } from "./botRecords.mjs";
import { cleanupStack } from "./cleanupStack.mjs";
import { connectTestDatabase } from "./testDatabase.mjs";

const { TEMPLATES } = __testables;

/** The templates that carry tests, in the catalogue's order. */
export const TEMPLATES_WITH_TESTS = TEMPLATES.filter((template) => template.definition.tests?.length);

/**
 * Registers one test per template, for the templates at `part`, `part + parts` and so on in the catalogue's order: the
 * template installed in a home of its own, then its tests run, when it carries them, and a fresh copy of it installed,
 * when it can start fresh.
 * @param {number} part
 * @param {number} parts
 */
export function templateTests(part, parts) {
  for (const template of TEMPLATES.filter((_, index) => index % parts === part)) {
    test(`${template.name}, installed in a home of its own`, async (context) => {
      const cleanup = cleanupStack(context);
      const home = await appsHome(cleanup, { slug: `tpl-tests-${template.key}`.slice(0, 40) });
      // Its person is a member, as a home's owner always is, so "the person using it" (me) can be named in a record.
      await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
      const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
      const { app, errors } = await home.apps.installTemplate(ctx, template.key);
      assert.deepEqual(errors, []);
      const tests = template.definition.tests ?? [];
      if (tests.length) {
        await context.test(`its ${tests.length} tests pass on a fresh install`, async () => {
          const outcome = await home.apps.appTests.run(ctx, { slug: app.slug });
          assert.deepEqual(
            outcome.results.map((result) => [result.name, result.ok ? "passes" : result.why]),
            tests.map((entry) => [entry.name, "passes"])
          );
          assert.equal(outcome.passed, true);
          assert.equal(outcome.line, `Tests: ${tests.length} of ${tests.length} pass`);
          // They are the app's own once installed, stored by ids and shown by names again, and Publish lets them through.
          assert.deepEqual((await home.apps.apps.get(app.slug, { version: "draft" }, home.options)).definition.tests, tests);
          assert.equal((await home.apps.publishDraft(ctx, app.slug, { canManage: true })).number, 1);
        });
      }
      // Installed again as a copy that starts fresh (D-141): on tables of its own, its sample in them, none of the first's.
      if (canStartFresh(template)) {
        await context.test("it installs again as a fresh copy with its sample, none of it refused, on tables of its own", async () => {
          const copy = await home.apps.installTemplate(ctx, template.key, { sample: true, again: true, fresh: true });
          assert.deepEqual([copy.errors, copy.skipped], [[], 0]);
          // Its definition, by names, names none of the first app's own tables.
          const named = JSON.stringify((await home.apps.apps.get(copy.app.slug, { version: "draft" }, home.options)).definition);
          const firsts = template.tables.filter((table) => !CATALOG.has(table.key)).filter((table) => new RegExp(`"(from|table|record)":"${table.key}"`, "u").test(named)).map((table) => table.key);
          assert.deepEqual(firsts, [], "the copy uses none of the first app's tables");
        });
      }
    });
  }
}

/**
 * A template's definition as it was, kept in tests/support (`<name>`, read when the test file loads).
 * @param {string} name
 */
export async function templateBefore(name) {
  return JSON.parse(await readFile(new URL(name, import.meta.url), "utf8"));
}

/**
 * A new home whose person (a member, as a home's owner always is) installed `key`'s app while the template was
 * `before`, and published it: the test then gives the app its records and takes the template's update with
 * `takeUpdate()`, which puts the template back as it is now first. The template is put back when the test ends too,
 * whatever happens. The home has the bots' records on the test's own connection (`records` to give others, made from
 * that connection) and no connected apps; `prepare` runs once the home is made, before the install.
 * @param {import("node:test").TestContext} context
 * @param {object} options
 * @param {string} options.key the template's key
 * @param {string} options.slug the start of the home's slug
 * @param {object} options.before the template's old definition (templateBefore)
 * @param {(knex: import("knex").Knex) => object} [options.records] the home's `mercbot.bots.records`
 * @param {(home: Awaited<ReturnType<typeof appsHome>>, knex: import("knex").Knex) => Promise<void>} [options.prepare]
 */
export async function oldTemplateApp(context, { key, slug, before, records, prepare }) {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug, knex, records: records ? records(knex) : await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  if (prepare) await prepare(home, knex);
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === key);
  const now = TEMPLATES[index];
  TEMPLATES[index] = before;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, key);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  return {
    cleanup,
    knex,
    home,
    ctx,
    app,
    /** The template as it is now, and its update taken: takeTemplateUpdate's result. */
    takeUpdate: () => {
      TEMPLATES[index] = now;
      return home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
    }
  };
}
