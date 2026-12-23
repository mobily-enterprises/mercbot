import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner } from "../support/templateTests.mjs";

// Stock's By location: how many of everything is kept in each place.

/**
 * `key` installed afresh in a home of its own and published by its owner (Pat), on 8 June 2026 at noon, which stands
 * still while the test runs: their gate ctx, the gate and the app's screens' reads.
 */
async function installed(context, slug, key) {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-08T12:00:00.000Z") });
  const home = await appsHome(context, { slug });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, key);
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const read = (screen, query, params = {}) => home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params });
  return { home, ctx, app, gate: home.apps.gate, read };
}

test("By location adds up the quantity kept in each place", async (context) => {
  const { gate, ctx, read } = await installed(context, "stock-places", "stock");
  for (const [name, quantity, location] of [["Paper", 3, "Store room"], ["Beans", 12, "Store room"], ["Labels", 7, "Shop floor"], ["Pens", 4, undefined]]) {
    await gate.create(ctx, "items", { name, quantity, location });
  }
  const { totals } = await read("where", "byPlace");
  assert.deepEqual(totals.map((group) => [group.key, group.total]), [["Store room", 15], ["Shop floor", 7], [null, 4]], "the largest first");
});
