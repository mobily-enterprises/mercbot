// Two kinds of template test share this module. Every template installed in a home of its own, as a person's first app
// from it: one that carries tests (D-175) has them run, so a change to a template that breaks one of them fails the
// suite, as it would fail the person's app on its next save or update; and one whose copy can start fresh (D-141) installs
// again beside it as a fresh copy, on tables of its own, the copy's install paying for nothing but itself. They're shared
// among a few files (appsTemplateTests*.integration.test.js), each taking every `parts`th template from its `part`, so
// the files run beside each other instead of one file running them all one after another. And an app made from a
// template as it was, which then takes the template's update (`oldTemplateApp`, the apps*Template.integration.test.js
// files), with what those tests share: the home's owner and members as gate ctxs, and days from today.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after, before, describe } from "node:test";
import { CATALOG } from "../../packages/apps/src/server/tableCatalog.js";
import { canStartFresh } from "../../packages/apps/src/server/templateCopies.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "./appsFeatures.mjs";
import { appsHome } from "./appsHome.mjs";
import { startBotRecords } from "./botRecords.mjs";
import { cleanupStack } from "./cleanupStack.mjs";
import { addMember, ownerMember } from "./homeMembers.mjs";
import { connectTestDatabase } from "./testDatabase.mjs";

const { TEMPLATES } = __testables;

/**
 * The home's person made its owner member, as a home's owner always is, so "the person using it" (me) can be named in a
 * record; answers the gate ctx of their calls, as Pat.
 * @param {Awaited<ReturnType<typeof appsHome>>} home
 */
export async function asOwner(home) {
  await ownerMember(home);
  return home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
}

/**
 * A person of the test's own named `name`, made a member of the home beside its owner (addMember: removed by `cleanup`
 * when the test ends); answers their gate ctx.
 * @param {Awaited<ReturnType<typeof appsHome>>} home
 * @param {{ after: (work: () => unknown) => void }} cleanup
 * @param {string} name
 */
export async function asMember(home, cleanup, name) {
  const id = await addMember(home, cleanup, name);
  return { options: home.memberOptions(id, home.workspace, { role: "member", permissions: [] }), actor: { type: "person", id, name }, via: { kind: "data" } };
}

/** The date `days` from now (UTC, `YYYY-MM-DD`), on the test's clock. */
export const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

/** The moment `days` from now (ISO), on the test's clock. */
export const at = (days) => new Date(Date.now() + days * 86400000).toISOString();

/**
 * Holds the test's clock at noon (UTC) of the day it starts, as appsKitchen's does, so the days and moments it writes
 * (`day`, `at`) and the today() its screens and scripts read are one day however long it runs, past midnight too. A test
 * that set its clock already keeps its own. Its mock ends with the test.
 * @param {import("node:test").TestContext} context
 */
export function holdToday(context) {
  try {
    context.mock.timers.enable({ apis: ["Date"], now: Date.parse(`${new Date().toISOString().slice(0, 10)}T12:00:00.000Z`) });
  } catch (error) {
    if (error?.code !== "ERR_INVALID_STATE") throw error;
  }
}

/** The templates that carry tests, in the catalogue's order. */
export const TEMPLATES_WITH_TESTS = TEMPLATES.filter((template) => template.definition.tests?.length);

/**
 * Registers one suite per template, for the templates at `part`, `part + parts` and so on in the catalogue's order: the
 * template installed in a home of its own, then its tests run, when it carries them, and a fresh copy of it installed,
 * when it can start fresh, each a test of its own, in that order, on the app the install made.
 * @param {number} part
 * @param {number} parts
 */
export function templateTests(part, parts) {
  for (const template of TEMPLATES.filter((_, index) => index % parts === part)) {
    describe(`${template.name}, installed in a home of its own`, () => {
      const cleanup = cleanupStack({ after });
      let home = null;
      let ctx = null;
      let app = null;
      before(async () => {
        home = await appsHome(cleanup, { slug: `tpl-tests-${template.key}`.slice(0, 40) });
        ctx = await asOwner(home);
      });
      test("it installs, none of it refused", async () => {
        const installed = await home.apps.installTemplate(ctx, template.key);
        assert.deepEqual(installed.errors, []);
        app = installed.app;
      });
      const tests = template.definition.tests ?? [];
      if (tests.length) {
        test(`its ${tests.length} tests pass on a fresh install`, async () => {
          const outcome = await home.apps.appTests.run(ctx, { slug: app.slug });
          assert.deepEqual(
            outcome.results.map((result) => [result.name, result.ok ? "passes" : result.why]),
            tests.map((entry) => [entry.name, "passes"])
          );
          assert.equal(outcome.passed, true);
          assert.equal(outcome.line, `Tests: ${tests.length} of ${tests.length} pass`);
          // They are the app's own once installed, stored by ids and shown by names again.
          assert.deepEqual((await home.apps.apps.get(app.slug, { version: "draft" }, home.options)).definition.tests, tests);
        });
        // Publish runs them all again (D-175) and lets them through.
        test("Publish runs its tests again and lets the app through", async () => {
          assert.equal((await home.apps.publishDraft(ctx, app.slug, { canManage: true })).number, 1);
        });
      }
      // Installed again as a copy that starts fresh (D-141): on tables of its own, its sample in them, none of the first's.
      if (canStartFresh(template)) {
        test("it installs again as a fresh copy with its sample, none of it refused, on tables of its own", async () => {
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
 * A template's definition as it was, kept in tests/support (`<name>`, read when the test file loads): the version that
 * shipped, byte for byte (`git show <commit>:packages/apps/templates/<key>.json`). Study's and Learn to program's alone
 * lose what today's save check refuses and oldTemplateApp can't give back as their homes hold it (a screen's opening
 * explanation and the app's style); an update replaces the whole definition, so that proves nothing away.
 * @param {string} name
 */
export async function templateBefore(name) {
  return JSON.parse(await readFile(new URL(name, import.meta.url), "utf8"));
}

/**
 * `before` as today's save check installs it, and the screens given a parent for that: every screen below the top level
 * (neither the home nor in the navigation, nor public or a view's copy) that names none sits under the home screen, as
 * D-211 asks of every inner screen and as every old home's screens were given it (5540b0c0). The installed app's versions
 * then lose those parents again (oldTemplateApp), as every old home holds them.
 * @param {object} before
 */
function withParents(before) {
  const held = structuredClone(before);
  const { home, navigation, screens } = held.definition;
  const top = new Set([home, ...(navigation?.items ?? []).map((item) => item?.screen)]);
  const given = Object.entries(screens)
    .filter(([key, screen]) => !top.has(key) && screen.public !== true && screen.copiedFrom === undefined && screen.parent === undefined)
    .map(([key]) => key);
  for (const key of given) screens[key].parent = home;
  return { held, given };
}

/**
 * A new home whose person (a member, as a home's owner always is) installed `key`'s app while the template was
 * `before`, and published it: the test then gives the app its records and takes the template's update with
 * `takeUpdate()`, which puts the template back as it is now first. The template is put back when the test ends too,
 * whatever happens. The home has the bots' records on the test's own connection (`records` to give others, made from
 * that connection) and no connected apps; `prepare` runs once the home is made, before the install. With it come the
 * readers its tests compare before and after the update: `records(tables, who)`, every record of each table as `who`
 * (the person, by default) reads them; `query(screen, name, params)`, the records a screen's query shows the person;
 * and `shown(screen, name, field, params)`, one field of each. Its day stands still (holdToday), so a test's `day()` and the
 * screens' today() never fall on two days. A suite that makes it in its `before` passes its own cleanup's `after` and
 * node:test's `mock`, and puts the clock back itself when it ends (`mock.timers.reset()`).
 * @param {{ after: (work: () => unknown) => void, mock: import("node:test").MockTracker }} context the test's
 * @param {object} options
 * @param {string} options.key the template's key
 * @param {string} options.slug the start of the home's slug
 * @param {object} options.before the template's old definition (templateBefore)
 * @param {(knex: import("knex").Knex) => object} [options.records] the home's `mercbot.bots.records`
 * @param {(home: Awaited<ReturnType<typeof appsHome>>, knex: import("knex").Knex) => Promise<void>} [options.prepare]
 */
export async function oldTemplateApp(context, { key, slug, before, records, prepare }) {
  holdToday(context);
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug, knex, records: records ? records(knex) : await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  if (prepare) await prepare(home, knex);
  const ctx = await asOwner(home);
  const index = TEMPLATES.findIndex((template) => template.key === key);
  const now = TEMPLATES[index];
  const { held, given } = withParents(before);
  TEMPLATES[index] = held;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  // A version today's save check refuses never made the app: the test stops here, saying why (its first three refusals).
  if (errors.length) {
    const more = errors.length > 3 ? ` (and ${errors.length - 3} more)` : "";
    throw new Error(`The ${key} template as it was doesn't install today: ${errors.slice(0, 3).map((entry) => `${entry.path}: ${entry.message}`).join(" ")}${more}`);
  }
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  // Its draft and live versions as the home holds them: without the parents given only so it installs (withParents).
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  for (const screen of given) {
    await knex("app_versions").where({ app_id: appId }).update({ definition: knex.raw("definition #- ?::text[]", [`{screens,${screen},parent}`]) });
  }
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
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
    },
    records: async (tables, who = ctx) => Object.fromEntries(await Promise.all(tables.map(async (table) => [table, (await home.apps.gate.read(who, table)).records]))),
    query,
    shown: async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field])
  };
}
