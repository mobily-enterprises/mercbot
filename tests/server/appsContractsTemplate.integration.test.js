import assert from "node:assert/strict";
import test from "node:test";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Contracts and renewals, remade on the ready-made pieces: an app made from the old template takes the new version
// with Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("contractsTemplateBefore.json");

test("an app on the old Contracts and renewals takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "contracts", slug: "contracts-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "contracts", { title: "Cleaning", kind: "Supplier", ends: day(50), notice_days: 30, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Old lease", kind: "Lease", ends: day(-100), status: "Ended" });
  const before = await records(["contracts"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["contracts"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("contracts", "contracts_shown", "title"), ["Cleaning"]);
  assert.deepEqual(await shown("contracts", "contracts_shown_2", "title"), ["Cleaning"]);
});
