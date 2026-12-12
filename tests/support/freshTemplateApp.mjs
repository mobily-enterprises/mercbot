// A ready-made app installed as it is now, in a home of the test's own, and published: what the apps<Name>TemplateScreens
// tests read its screens and press its buttons on. The home's person is its owner (asOwner), and the test's day stands
// still at noon (holdToday), so the days it writes (`day`) and the screens' today() are one day however long it runs; a
// test that set its clock first keeps its own.
import assert from "node:assert/strict";
import { appsHome } from "./appsHome.mjs";
import { cleanupStack } from "./cleanupStack.mjs";
import { asOwner, holdToday } from "./templateTests.mjs";

/**
 * Template `key` installed and published in a new home (its slug starts with `slug`), with the owner's ctx, the gate and
 * runtime, and its readers: `query(screen, name, params)`, a screen query's whole answer as the owner reads it (a list's
 * `records`, a total's `totals`, largest first and ties by the group, and `grandTotal`, a record's `record`);
 * `shown(screen, name, field, params)`, one field of each record a list shows; and `press(screen, path, params)`, a
 * button pressed as the owner on the live app.
 * @param {import("node:test").TestContext} context
 * @param {string} key the template's key
 * @param {string} slug the start of the home's slug
 */
export async function freshTemplateApp(context, key, slug) {
  holdToday(context);
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  const query = (screen, name, params = {}) => runtime.query(ctx, { slug: app.slug, screen, query: name, params });
  return {
    cleanup,
    home,
    ctx,
    app,
    gate,
    runtime,
    query,
    shown: async (screen, name, field, params = {}) => (await query(screen, name, params)).records.map((row) => row[field]),
    press: (screen, path, params = {}) => runtime.action(ctx, { slug: app.slug, version: "live", screen, path, params, values: {} })
  };
}
