import assert from "node:assert/strict";
import test from "node:test";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The Car log, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every vehicle and log entry exactly as they were: a vehicle's log, newest first.
const BEFORE = await templateBefore("carLogTemplateBefore.json");

test("an app on the old car log takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "car_log", slug: "car-log-update", before: BEFORE });
  const { gate } = home.apps;
  const car = await gate.create(ctx, "vehicles", { name: "Blue car", tax_due: day(10) });
  await gate.create(ctx, "vehicle_events", { vehicle: car.id, on: day(-20), kind: "Service", cost: 18000 });
  await gate.create(ctx, "vehicle_events", { vehicle: car.id, on: day(-2), kind: "Fuel", cost: 6000 });
  const before = await records(["vehicles", "vehicle_events"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["vehicles", "vehicle_events"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("vehicles", "vehicles_shown", "name"), ["Blue car"]);
  assert.deepEqual(await shown("vehicle", "vehicle_events_shown", "kind", { id: String(car.id) }), ["Fuel", "Service"]);
});
