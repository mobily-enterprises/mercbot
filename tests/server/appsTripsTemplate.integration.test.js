import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner, day, holdToday, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Trip planner, remade on the ready-made pieces (and Packing list's place): an app made from the old template (a timeline
// and a table of trips, each with line items) takes the new version with Has updates and keeps every trip, plan item and
// thing to pack exactly as they were, each in its place: coming trips soonest first, past ones apart, a trip's plan by
// day and its packing list.
const BEFORE = await templateBefore("tripsTemplateBefore.json");

test("an app on the old Trip planner takes the new one and keeps every trip, plan item and thing to pack", async (context) => {
  const { home, ctx, takeUpdate, records, query } = await oldTemplateApp(context, { key: "trips", slug: "trips-update", before: BEFORE });
  const { gate } = home.apps;
  const rome = await gate.create(ctx, "trips", { name: "Rome", destination: "Rome", starts: day(20), ends: day(24), status: "Planning", budget: 90000 });
  await gate.create(ctx, "trips", { name: "Coast", starts: day(60), ends: day(62), status: "Dreaming" });
  await gate.create(ctx, "trips", { name: "Alps", starts: day(-40), ends: day(-33), status: "Done" });
  await gate.create(ctx, "trip_items", { trip: rome.id, day: day(21), kind: "Activity", title: "Colosseum" });
  await gate.create(ctx, "trip_items", { trip: rome.id, day: day(20), kind: "Flight", title: "Flight out", cost: 25000 });
  await gate.create(ctx, "packing_items", { trip: rome.id, item: "Passports", packed: false });
  const before = await records(["trips", "trip_items", "packing_items"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["trips", "trip_items", "packing_items"]), before, "every trip, plan item and thing to pack exactly as it was");
  const shown = async (screen, name, params) => (await query(screen, name, params)).map((row) => row.name ?? row.title ?? row.item);
  assert.deepEqual(await shown("trips", "trips_shown"), ["Rome", "Coast"]);
  assert.deepEqual(await shown("trips", "trips_shown_2"), ["Alps"]);
  const id = String(rome.id);
  assert.deepEqual(await shown("trip", "trip_items_shown", { id }), ["Flight out", "Colosseum"]);
  assert.deepEqual(await shown("trip", "packing_items_shown", { id }), ["Passports"]);
});

// The review, 2026-12-12: a trip ends on the day it starts or after it, however it's saved (dates_in_order, as Projects'
// and Leave requests' rules). One typed ending before it started was kept, went under Past trips before it began, and
// read "18 Jun – 10 Jun".
test("Trip planner refuses a trip that ends before it starts, and keeps a day trip", async (context) => {
  holdToday(context);
  const home = await appsHome(cleanupStack(context), { slug: "trips-dates" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "trips");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  const refused = { code: "apps_rule_refused", message: "A trip ends on the day it starts or after it: check its start and end dates." };
  await assert.rejects(gate.create(ctx, "trips", { name: "Backwards", starts: day(10), ends: day(2) }), refused);
  const dayTrip = await gate.create(ctx, "trips", { name: "Seaside", starts: day(10), ends: day(10) });
  await assert.rejects(gate.update(ctx, "trips", dayTrip.id, { ends: day(9) }), refused);
  const trips = (await runtime.query(ctx, { slug: app.slug, screen: "trips", query: "trips_shown" })).records;
  assert.deepEqual(trips.map((trip) => [trip.name, trip.starts, trip.ends]), [["Seaside", day(10), day(10)]]);
});
