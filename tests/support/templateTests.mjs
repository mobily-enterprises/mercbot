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
 * `before` as today's save check installs it, and `restore`, which gives a version the install made back what was
 * changed for that, as every old home holds it (oldTemplateApp). Two changes, each only what a later rule refuses:
 * - every screen below the top level (neither the home nor in the navigation, nor public or a view's copy) that names no
 *   parent sits under the home screen, as D-211 asks of every inner screen and as every old home's screens were given it
 *   (5540b0c0);
 * - a dialog's own buttons (D-330, Material 3): a button of a dialog's whose steps only close it is left out (the dialog
 *   draws its own Cancel or Done), and one that is primary outside its form loses its emphasis. A button left out names
 *   no field, only its dialog, so it goes back as it was written.
 * @param {object} before
 */
function installable(before) {
  const held = structuredClone(before);
  const { home, navigation, screens } = held.definition;
  const keys = []; // [path to an object, key, what it was, what it is to install (undefined: none)]
  const removed = []; // [path to an array's part, the part]
  const top = new Set([home, ...(navigation?.items ?? []).map((item) => item?.screen)]);
  for (const [key, screen] of Object.entries(screens)) {
    if (!top.has(key) && screen.public !== true && screen.copiedFrom === undefined && screen.parent === undefined) keys.push([["screens", key], "parent", undefined, home]);
    for (const [path, dialog] of dialogsIn(screen.content, ["screens", key, "content"])) dialogButtons(dialog.content, [...path, "content"], false, keys, removed);
  }
  const at = (definition, path) => path.reduce((node, step) => node[step], definition);
  const set = (node, key, value) => {
    if (value === undefined) delete node[key];
    else node[key] = value;
  };
  // Keys first, on the parts' places as `before` has them; then the parts, last first, so no place moves before it's used.
  const descending = (a, b) => compare(b[0], a[0]);
  for (const [path, key, , value] of keys) set(at(held.definition, path), key, value);
  for (const [path] of removed.sort(descending)) at(held.definition, path.slice(0, -1)).splice(path.at(-1), 1);
  return {
    held,
    restore(definition) {
      for (const [path, part] of removed.toSorted((a, b) => compare(a[0], b[0]))) at(definition, path.slice(0, -1)).splice(path.at(-1), 0, part);
      for (const [path, key, was] of keys) set(at(definition, path), key, was);
      return definition;
    }
  };
}

/** Orders two paths as their places come in a definition (a number before or after another at the same depth). */
function compare(a, b) {
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] !== b[index]) return typeof a[index] === "number" && typeof b[index] === "number" ? a[index] - b[index] : String(a[index]).localeCompare(String(b[index]));
  }
  return a.length - b.length;
}

/** Every dialog in a list of parts, with its path, as the save check finds them (its parts' content and tabs). */
function dialogsIn(nodes, path, found = []) {
  (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "dialog") return void found.push([[...path, index], node]);
    dialogsIn(node.content, [...path, index, "content"], found);
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => dialogsIn(tab?.content, [...path, index, "tabs", tabIndex, "content"], found));
  });
  return found;
}

// The names of a dialog's own buttons (checkDialogButtons): one so named that only closes it is left out with no steps too.
const DIALOG_OWN_BUTTONS = new Set(["cancel", "close", "done", "back"]);

/** A dialog's buttons as the save check reads them (outside its inner dialogs; a form's buttons are its form's). */
function dialogButtons(nodes, path, inForm, keys, removed) {
  (Array.isArray(nodes) ? nodes : []).forEach((node, index) => {
    if (!node || typeof node !== "object" || node.type === "dialog") return;
    const at = [...path, index];
    if (node.type === "button") {
      const steps = Array.isArray(node.do) ? node.do : [];
      const named = DIALOG_OWN_BUTTONS.has(typeof node.label === "string" ? node.label.trim().toLowerCase() : "");
      const onlyCloses = steps.every((step) => step && typeof step === "object" && Object.keys(step).join() === "closeDialog") && (named || steps.length > 0);
      if (onlyCloses) removed.push([at, node]);
      else if (node.emphasis === "primary" && !inForm) keys.push([at, "emphasis", "primary", undefined]);
    }
    dialogButtons(node.content, [...at, "content"], inForm, keys, removed);
    dialogButtons(node.buttons, [...at, "buttons"], inForm || node.type === "form", keys, removed);
    (Array.isArray(node.tabs) ? node.tabs : []).forEach((tab, tabIndex) => dialogButtons(tab?.content, [...at, "tabs", tabIndex, "content"], inForm, keys, removed));
  });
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
  const { held, restore } = installable(before);
  TEMPLATES[index] = held;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  // A version today's save check refuses never made the app: the test stops here, saying why (its first three refusals).
  if (errors.length) {
    const more = errors.length > 3 ? ` (and ${errors.length - 3} more)` : "";
    throw new Error(`The ${key} template as it was doesn't install today: ${errors.slice(0, 3).map((entry) => `${entry.path}: ${entry.message}`).join(" ")}${more}`);
  }
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  // Its draft and live versions as the home holds them: without what was changed only so it installs (installable).
  const appId = (await home.apps.apps.find(app.slug, home.options)).id;
  for (const version of await knex("app_versions").where({ app_id: appId }).select("id", "definition")) {
    const definition = typeof version.definition === "string" ? JSON.parse(version.definition) : version.definition;
    await knex("app_versions").where({ id: version.id }).update({ definition: JSON.stringify(restore(definition)) });
  }
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  return {
    cleanup,
    knex,
    home,
    ctx,
    app,
    /** The template as it is now, and its update taken by `who` (the person, by default): takeTemplateUpdate's result. */
    takeUpdate: (who = ctx) => {
      TEMPLATES[index] = now;
      return home.apps.takeTemplateUpdate(app.slug, who.actor, who.options);
    },
    records: async (tables, who = ctx) => Object.fromEntries(await Promise.all(tables.map(async (table) => [table, (await home.apps.gate.read(who, table)).records]))),
    query,
    shown: async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field])
  };
}
