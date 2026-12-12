import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Asset register, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("assetsTemplateBefore.json");

test("an app on the old Asset register takes the new template and keeps every record where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "assets", slug: "assets-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "assets", { name: "Laptop", kind: "Laptop", status: "In use", warranty_until: day(20) });
  await gate.create(ctx, "assets", { name: "Old chair", kind: "Furniture", status: "Retired" });
  const before = await records(["assets"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["assets"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("assets", "assets_shown", "name"), ["Laptop"]);
  assert.deepEqual(await shown("assets", "assets_shown_2", "name"), ["Laptop"]);
});

// The review (2026-12-11): Warranty ending listed a retired asset whose warranty was ending, beside Retired, as if it
// still needed seeing to.
test("Warranty ending lists the assets in use whose warranty ends in the next three months, never a retired one", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const home = await appsHome(cleanupStack(context), { slug: "assets-warranty" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "assets");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const shown = async (name) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "assets", query: name })).records.map((row) => row.name);
  const { gate } = home.apps;
  await gate.create(ctx, "assets", { name: "Laptop", kind: "Laptop", status: "In use", warranty_until: day(20) });
  await gate.create(ctx, "assets", { name: "Phone", kind: "Phone", status: "In storage", warranty_until: day(40) });
  await gate.create(ctx, "assets", { name: "Old printer", kind: "Other", status: "Retired", warranty_until: day(30) });
  assert.deepEqual(await shown("assets_shown_2"), ["Laptop", "Phone"]);
  assert.deepEqual(await shown("assets_shown_3"), ["Old printer"], "under Retired");
});
