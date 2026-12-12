import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { day } from "../support/templateTests.mjs";

// Contracts and renewals' totals and timeline, read as the owner reads them on a fresh install.

test("Active, worth a year adds up the active contracts' value a year by kind, with a grand total", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "contracts", "contracts-worth");
  await gate.create(ctx, "contracts", { title: "Office cleaning", kind: "Supplier", ends: day(200), value: 960000, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Paper", kind: "Supplier", ends: day(100), value: 100000, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Cloud hosting", kind: "Software", ends: day(300), value: 1440000, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Old lease", kind: "Lease", ends: day(-10), value: 500000, status: "Ended" });
  await gate.create(ctx, "contracts", { title: "Wind-down", kind: "Supplier", ends: day(20), value: 30000, status: "Ending" });
  await gate.create(ctx, "contracts", { title: "Shop deal", kind: "Customer", value: 70000, status: "Draft" });

  const { totals, grandTotal } = await query("contracts", "byKind");
  assert.deepEqual(totals.map((row) => [row.key, row.count, row.total]), [["Software", 1, 1440000], ["Supplier", 2, 1060000]]);
  assert.equal(grandTotal.total, 2500000);
});

test("Timeline shows the contracts that ended in the last 90 days or end later, never one that ended 100 days ago", async (context) => {
  const { gate, ctx, shown } = await freshTemplateApp(context, "contracts", "contracts-timeline");
  await gate.create(ctx, "contracts", { title: "Old lease", kind: "Lease", starts: day(-800), ends: day(-100), status: "Ended" });
  await gate.create(ctx, "contracts", { title: "Old cleaning", kind: "Supplier", starts: day(-400), ends: day(-80), status: "Ended" });
  await gate.create(ctx, "contracts", { title: "Cloud hosting", kind: "Software", starts: day(-30), ends: day(200), status: "Active" });
  await gate.create(ctx, "contracts", { title: "Open-ended", kind: "Other", starts: day(-30), status: "Active" });

  assert.deepEqual((await shown("timeline", "contracts_shown", "title")).sort(), ["Cloud hosting", "Old cleaning"]);
});
