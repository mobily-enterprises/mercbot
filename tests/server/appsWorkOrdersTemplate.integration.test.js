import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Jobs and work orders, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("workOrdersTemplateBefore.json");

test("an app on the old Jobs and work orders takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "work_orders", slug: "work-orders-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "work_orders", { title: "Refit", starts: day(-1), finishes: day(2), crew: "Crew A", status: "In progress" });
  await gate.create(ctx, "work_orders", { title: "Swap", starts: day(4), finishes: day(4), crew: "Crew B", status: "Booked" });
  await gate.create(ctx, "work_orders", { title: "Fence", starts: day(-9), finishes: day(-8), crew: "Crew A", status: "Done" });
  const read = async () => Object.fromEntries(await Promise.all(["work_orders"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("jobs", "work_orders_shown", "title"), ["Refit", "Swap"]);
  assert.deepEqual(await shown("jobs", "work_orders_shown_3", "title"), ["Fence"]);
});
