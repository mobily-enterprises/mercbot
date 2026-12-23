import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// Purchase requests: a request says who asked for it and when, and who approved it; and Over 1,000 lists the requests
// over 1,000, biggest first. Each on 8 June 2026 at noon.
const JUNE_8 = Date.parse("2026-06-08T12:00:00.000Z");

/** A request for a stapler asked for on Requests' Add a request by the home's owner (Pat, the seeded "Test User 1"). */
async function askedFor(context, slug) {
  context.mock.timers.enable({ apis: ["Date"], now: JUNE_8 });
  const { home, ctx, app, query } = await freshTemplateApp(context, "purchase_requests", slug);
  const press = (screen, path, params, values = {}) => home.apps.runtime.action(ctx, { slug: app.slug, version: "live", screen, path, params, values });
  await press("requests", "content/3/content/0/buttons/0/do", {}, { item: "Stapler", quantity: 2, unit_price: 1500 });
  const [asked] = (await query("requests", "purchase_requests_shown")).records;
  return { asked, press, query, pat: { id: home.userId, label: "Test User 1" } };
}

test("A request asked for from the list names who asked for it and when", async (context) => {
  const { asked, pat } = await askedFor(context, "requests-asked");
  assert.deepEqual([asked.item, asked.requested_by, asked.requested_on, asked.status, asked.approver], ["Stapler", pat, "2026-06-08", "Requested", null]);
});

test("Approving a request names who approved it", async (context) => {
  const { asked, press, query, pat } = await askedFor(context, "requests-approved");
  await press("request", "content/5/content/1/do", { id: String(asked.id) });
  const { record } = await query("request", "purchase_requests_record", { id: String(asked.id) });
  assert.deepEqual([record.status, record.approver, record.requested_by], ["Approved", pat, pat]);
});

test("Over 1,000 lists the requests over 1,000, biggest first", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: JUNE_8 });
  const { gate, ctx, query } = await freshTemplateApp(context, "purchase_requests", "requests-big");
  const request = (item, quantity, unit_price) => gate.create(ctx, "purchase_requests", { item, quantity, unit_price, status: "Requested" });
  await request("Desk", 1, 99999);
  await request("Monitor", 1, 100000);
  await request("Laptop", 1, 100001);
  await request("Chairs", 2, 60000);
  const { records } = await query("requests", "big");
  assert.deepEqual(records.map((row) => [row.item, row.total]), [["Chairs", 120000], ["Laptop", 100001]]);
});
