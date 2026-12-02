import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Purchase requests, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("purchaseRequestsTemplateBefore.json");

test("an app on the old Purchase requests takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "purchase_requests", slug: "purchase-requests-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "purchase_requests", { item: "Chairs", quantity: 6, unit_price: 32900, status: "Requested" });
  await gate.create(ctx, "purchase_requests", { item: "Printer", quantity: 1, unit_price: 12900, status: "Approved" });
  await gate.create(ctx, "purchase_requests", { item: "Plant", quantity: 1, unit_price: 2000, status: "Declined" });
  const read = async () => Object.fromEntries(await Promise.all(["purchase_requests"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("requests", "purchase_requests_shown", "item"), ["Chairs", "Printer"]);
  assert.deepEqual(await shown("requests", "purchase_requests_shown_2", "item"), ["Chairs"]);
});
