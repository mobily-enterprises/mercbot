import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Trip planner, remade on the ready-made pieces (and Packing list's place): an app made from the old template (a timeline
// and a table of trips, each with line items) takes the new version with Has updates and keeps every trip, plan item and
// thing to pack exactly as they were, each in its place: coming trips soonest first, past ones apart, a trip's plan by
// day and its packing list.
const BEFORE = await templateBefore("tripsTemplateBefore.json");

test("an app on the old Trip planner takes the new one and keeps every trip, plan item and thing to pack", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "trips", slug: "trips-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const rome = await gate.create(ctx, "trips", { name: "Rome", destination: "Rome", starts: day(20), ends: day(24), status: "Planning", budget: 90000 });
  await gate.create(ctx, "trips", { name: "Coast", starts: day(60), ends: day(62), status: "Dreaming" });
  await gate.create(ctx, "trips", { name: "Alps", starts: day(-40), ends: day(-33), status: "Done" });
  await gate.create(ctx, "trip_items", { trip: rome.id, day: day(21), kind: "Activity", title: "Colosseum" });
  await gate.create(ctx, "trip_items", { trip: rome.id, day: day(20), kind: "Flight", title: "Flight out", cost: 25000 });
  await gate.create(ctx, "packing_items", { trip: rome.id, item: "Passports", packed: false });
  const read = async () => Object.fromEntries(await Promise.all(["trips", "trip_items", "packing_items"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every trip, plan item and thing to pack exactly as it was");
  const shown = async (screen, query, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params })).records.map((row) => row.name ?? row.title ?? row.item);
  assert.deepEqual(await shown("trips", "trips_shown"), ["Rome", "Coast"]);
  assert.deepEqual(await shown("trips", "trips_shown_2"), ["Alps"]);
  const id = String(rome.id);
  assert.deepEqual(await shown("trip", "trip_items_shown", { id }), ["Flight out", "Colosseum"]);
  assert.deepEqual(await shown("trip", "packing_items_shown", { id }), ["Passports"]);
});
