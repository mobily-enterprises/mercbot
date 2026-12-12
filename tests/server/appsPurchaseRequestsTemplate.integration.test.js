import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Purchase requests, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("purchaseRequestsTemplateBefore.json");

test("an app on the old Purchase requests takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "purchase_requests", slug: "purchase-requests-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "purchase_requests", { item: "Chairs", quantity: 6, unit_price: 32900, status: "Requested" });
  await gate.create(ctx, "purchase_requests", { item: "Printer", quantity: 1, unit_price: 12900, status: "Approved" });
  await gate.create(ctx, "purchase_requests", { item: "Plant", quantity: 1, unit_price: 2000, status: "Declined" });
  const before = await records(["purchase_requests"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Asked on is new to its requests, and empty on each of them: Spend by status counts them while they're open.
  const askedOn = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "purchase_requests").fields.find((field) => field.key === "requested_on").id;
  const after = (await records(["purchase_requests"])).purchase_requests;
  assert.deepEqual(after.map((record) => record[askedOn]), [null, null, null]);
  assert.deepEqual(after.map(({ [askedOn]: _askedOn, ...record }) => record), before.purchase_requests, "every record exactly as it was");
  assert.deepEqual(await shown("requests", "purchase_requests_shown", "item"), ["Chairs", "Printer"]);
  assert.deepEqual(await shown("requests", "purchase_requests_shown_2", "item"), ["Chairs"]);
  assert.deepEqual(await shown("requests", "purchase_requests_shown_3", "item"), ["Plant"], "under Declined");
});

// A declined request under 1,000 left every screen (the deep review, 12 Dec 2026): Requests leaves declined ones out and
// Over 1,000 lists only the big ones. Every declined request waits under Declined, as Assets' retired assets do (D-234).
test("every declined request waits under Declined, whatever its total, and only there", async (context) => {
  const { gate, ctx, query: read, home: { knex } } = await freshTemplateApp(context, "purchase_requests", "purchase-declined");
  const items = async (query) => (await read("requests", query)).records.map((row) => row.item);
  await gate.create(ctx, "purchase_requests", { item: "Chairs", quantity: 2, unit_price: 10000, status: "Requested", requested_on: day(-3) });
  await gate.create(ctx, "purchase_requests", { item: "Plant", quantity: 1, unit_price: 2000, status: "Declined", requested_on: day(-5) });
  await gate.create(ctx, "purchase_requests", { item: "Boat", quantity: 1, unit_price: 900000, status: "Declined", requested_on: day(-2) });
  await gate.create(ctx, "purchase_requests", { item: "Pens", quantity: 10, unit_price: 100, status: "Declined" });
  assert.deepEqual(await items("purchase_requests_shown"), ["Chairs"]);
  assert.deepEqual(await items("purchase_requests_shown_2"), ["Chairs"]);
  assert.deepEqual(await items("purchase_requests_shown_3"), ["Boat", "Plant", "Pens"], "the latest asked for first, one with no Asked on last");
  // Its read is the same with many more requests declined.
  const counted = await queriesDuring(knex, () => items("purchase_requests_shown_3"));
  for (let index = 0; index < 30; index += 1) await gate.create(ctx, "purchase_requests", { item: `Old ${index}`, quantity: 1, unit_price: 500, status: "Declined", requested_on: day(-100 - index) });
  assert.equal(await queriesDuring(knex, () => items("purchase_requests_shown_3")), counted);
});

// "Spend by status" adds up each request's total, a calculated field the data gate works out from the records, refused
// past 5,000 of them (dataGate.js CALCULATED_TOTALS_MAX): over every request ever, a busy office lost it for good. It adds
// up what's still open (asked for, approved or ordered: few at any time) and the requests asked for in the last twelve
// months (Asked on, set as a request is made); an old one received or declined, or one with no Asked on, is left out.
test("Spend by status adds up what's still open and the last twelve months' requests, never every one ever", async (context) => {
  const { gate, ctx, query: read } = await freshTemplateApp(context, "purchase_requests", "purchase-spend");
  const spend = async () => (await read("requests", "byStatus")).totals.map((group) => [group.key, group.total]).sort();
  await gate.create(ctx, "purchase_requests", { item: "Chairs", quantity: 2, unit_price: 10000, status: "Requested" });
  await gate.create(ctx, "purchase_requests", { item: "Old desk", quantity: 1, unit_price: 50000, status: "Received" });
  await gate.create(ctx, "purchase_requests", { item: "Old plant", quantity: 1, unit_price: 3000, status: "Declined" });
  assert.deepEqual(await spend(), [["Requested", 20000]]);
  await gate.create(ctx, "purchase_requests", { item: "Printer", quantity: 1, unit_price: 12900, status: "Received", requested_on: day(-30) });
  await gate.create(ctx, "purchase_requests", { item: "Lamp", quantity: 1, unit_price: 4000, status: "Received", requested_on: day(-400) });
  await gate.create(ctx, "purchase_requests", { item: "Screen", quantity: 1, unit_price: 20000, status: "Ordered", requested_on: day(-400) });
  assert.deepEqual(await spend(), [["Ordered", 20000], ["Received", 12900], ["Requested", 20000]]);
});
