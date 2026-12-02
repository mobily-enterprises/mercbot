import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Room bookings, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("roomBookingsTemplateBefore.json");

test("an app on the old Room bookings takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "room_bookings", slug: "room-bookings-update", before: BEFORE });
  const { gate } = home.apps;
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const garden = await gate.create(ctx, "rooms", { name: "Garden", seats: 8 });
  await gate.create(ctx, "room_bookings", { room: garden.id, title: "Planning", starts: at(1), ends: at(1.05) });
  const read = async () => Object.fromEntries(await Promise.all(["rooms", "room_bookings"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("bookings", "room_bookings_shown", "title"), ["Planning"]);
  assert.deepEqual(await shown("room", "room_bookings_shown", "title", { id: String(garden.id) }), ["Planning"]);
});
