import assert from "node:assert/strict";
import test from "node:test";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Stock, remade on the ready-made pieces: an app made from the old template takes the new version with Has updates and
// keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("stockTemplateBefore.json");

test("an app on the old Stock takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "stock", slug: "stock-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "items", { name: "Paper", quantity: 3, reorder_at: 5 });
  await gate.create(ctx, "items", { name: "Beans", quantity: 12, reorder_at: 4 });
  const before = await records(["items"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["items"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("items", "items_shown", "name"), ["Beans", "Paper"]);
  assert.deepEqual(await shown("items", "items_shown_2", "name"), ["Paper"]);
});

// "One used" and "One more" set the quantity from the row ("=row.quantity - 1.0"): two presses at once on one item each
// count. The presses are held together once each has read the item for its screen, so both start from the same quantity,
// as two people pressing at the same moment do; each one's data steps then read the item again under its lock.
test("Stock's One used pressed twice at once counts both, and so does One more", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "stock-presses" });
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app } = await home.apps.installTemplate(ctx, "stock");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, apps, practices } = appsParts(home);
  const item = await gate.create(ctx, "items", { name: "Paper", quantity: 10, reorder_at: 2 });
  const waiting = [];
  const together = {
    ...gate,
    withTransaction: async (...args) => {
      await new Promise((resolve) => {
        waiting.push(resolve);
        if (waiting.length === 2) waiting.splice(0).forEach((release) => release());
      });
      return gate.withTransaction(...args);
    }
  };
  const runtime = createRuntime({ apps, gate: together, practices, scripts: { functionsFor: async () => null } });
  // The item's page's buttons, as its ready-made record piece lays them out.
  const press = (button) => runtime.action(ctx, { slug: app.slug, screen: "item", path: `content/4/content/${button}/do`, params: { id: item.id } });
  const quantityId = (await gate.tableFor("items", home.options)).table.fields.find((field) => field.key === "quantity").id;
  const quantity = async () => (await gate.get(ctx, "items", item.id))[quantityId];

  const [used] = await Promise.all([press(0), press(0)]);
  assert.deepEqual(used.effects, [{ notify: "One fewer." }]);
  assert.equal(await quantity(), 8);
  await Promise.all([press(1), press(1)]);
  assert.equal(await quantity(), 10);
});

// Running low lists what's at or below its reorder level, and what's run out whatever its level: an item at 0 (or with
// no quantity, which reads "0 left") and no reorder level showed "0 left" in red and was missing from Running low.
test("Stock's Running low lists an item that's run out though it has no reorder level", async (context) => {
  const { gate, ctx, query: read } = await freshTemplateApp(context, "stock", "stock-run-out");
  await gate.create(ctx, "items", { name: "Paper", quantity: 3, reorder_at: 5 });
  await gate.create(ctx, "items", { name: "Beans", quantity: 12, reorder_at: 4 });
  await gate.create(ctx, "items", { name: "Tape", quantity: 0 });
  await gate.create(ctx, "items", { name: "Glue" });
  await gate.create(ctx, "items", { name: "Pens", quantity: 9 });
  assert.deepEqual((await read("items", "items_shown_2")).records.map((row) => row.name).sort(), ["Glue", "Paper", "Tape"]);
});
