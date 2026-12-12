import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Jobs and work orders, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("workOrdersTemplateBefore.json");

test("an app on the old Jobs and work orders takes the new template and keeps every job and part where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "work_orders", slug: "work-orders-update", before: BEFORE });
  const { gate } = home.apps;
  const refit = await gate.create(ctx, "work_orders", { title: "Refit", starts: day(-1), finishes: day(2), crew: "Crew A", status: "In progress" });
  await gate.create(ctx, "work_orders", { title: "Swap", starts: day(4), finishes: day(4), crew: "Crew B", status: "Booked" });
  const fence = await gate.create(ctx, "work_orders", { title: "Fence", starts: day(-9), finishes: day(-8), crew: "Crew A", status: "Done" });
  await gate.create(ctx, "work_parts", { work_order: refit.id, part: "Shower valve", quantity: 1, cost: 13900 });
  await gate.create(ctx, "work_parts", { work_order: fence.id, part: "Posts", quantity: 4, cost: 1200 });
  const before = await records(["work_orders", "work_parts"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["work_orders", "work_parts"]), before, "every job and part exactly as it was");
  assert.deepEqual(await shown("jobs", "work_orders_shown", "title"), ["Refit", "Swap"]);
  assert.deepEqual(await shown("jobs", "work_orders_shown_2", "title"), ["Swap", "Refit", "Fence"]);
  assert.deepEqual(await shown("jobs", "work_orders_shown_3", "title"), ["Fence"]);
});

// A part's cost is its quantity times its cost each (work_parts_line_cost); a part listed with no quantity is one of it,
// as "Cost each" says, where it used to cost nothing and leave the job's parts total short.
test("a work order's part listed with no quantity costs its price once, and adds to the job's parts", async (context) => {
  const { home, gate, ctx } = await freshTemplateApp(context, "work_orders", "work-parts-one");
  const fieldId = async (table, key) => (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === table).fields.find((field) => field.key === key).id;
  const job = await gate.create(ctx, "work_orders", { title: "Tap", starts: day(0), finishes: day(0) });
  const part = await gate.create(ctx, "work_parts", { work_order: job.id, part: "Washer", cost: 1500 });
  await gate.create(ctx, "work_parts", { work_order: job.id, part: "Tape", quantity: 2, cost: 300 });
  assert.equal((await gate.get(ctx, "work_parts", part.id))[await fieldId("work_parts", "line_cost")], 1500);
  assert.equal((await gate.get(ctx, "work_orders", job.id))[await fieldId("work_orders", "total")], 2100);
});
