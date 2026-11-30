import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Trip planner, remade on the ready-made pieces (and Packing list's place): an app made from the old template (a timeline
// and a table of trips, each with line items) takes the new version with Has updates and keeps every trip, plan item and
// thing to pack exactly as they were, each in its place: coming trips soonest first, past ones apart, a trip's plan by
// day and its packing list.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/tripsTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Trip planner takes the new one and keeps every trip, plan item and thing to pack", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "trips-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "trips");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "trips");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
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
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every trip, plan item and thing to pack exactly as it was");
  const shown = async (screen, query, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params })).records.map((row) => row.name ?? row.title ?? row.item);
  assert.deepEqual(await shown("trips", "trips_shown"), ["Rome", "Coast"]);
  assert.deepEqual(await shown("trips", "trips_shown_2"), ["Alps"]);
  const id = String(rome.id);
  assert.deepEqual(await shown("trip", "trip_items_shown", { id }), ["Flight out", "Colosseum"]);
  assert.deepEqual(await shown("trip", "packing_items_shown", { id }), ["Passports"]);
});
