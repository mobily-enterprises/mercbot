import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Contracts and renewals, remade on the ready-made pieces: an app made from the old template takes the new version
// with Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("contractsTemplateBefore.json");

test("an app on the old Contracts and renewals takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "contracts", slug: "contracts-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "contracts", { title: "Cleaning", kind: "Supplier", ends: day(50), notice_days: 30, status: "Active" });
  await gate.create(ctx, "contracts", { title: "Old lease", kind: "Lease", ends: day(-100), status: "Ended" });
  const read = async () => Object.fromEntries(await Promise.all(["contracts"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("contracts", "contracts_shown", "title"), ["Cleaning"]);
  assert.deepEqual(await shown("contracts", "contracts_shown_2", "title"), ["Cleaning"]);
});
