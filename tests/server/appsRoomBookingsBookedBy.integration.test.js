import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner } from "../support/templateTests.mjs";

// Room bookings: a booking added on Bookings is booked by the person adding it. Bookings' line says its times and never
// the member's id: a formula sees a person as their id, so the line once read "10:00 – 11:00 · 1"; who booked it is on
// the booking's page, by name. The app's own test runner tries the screen as the person (Pat, the seeded "Test User 1"),
// whose id and name a template's own tests can't know. Installed afresh on 8 June 2026 at noon and tried before it is
// published, since the runner tries only a draft (so not freshTemplateApp, which publishes at once).

test("A booking added on Bookings is booked by the person adding it, and its line never shows their id", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-06-08T12:00:00.000Z") });
  const home = await appsHome(context, { slug: "room-booked-by" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "room_bookings");
  assert.deepEqual(errors, []);
  const outcome = await home.apps.appTests.run(ctx, {
    slug: app.slug,
    tests: [{
      name: "Booking a room",
      today: "2026-06-08",
      given: [{ table: "rooms", values: { name: "Garden room", seats: 8 } }],
      steps: [
        { press: "Add a booking" },
        {
          press: "Add",
          values: { room: "Garden room", title: "Interview", starts: "2026-06-09T10:00:00.000Z", ends: "2026-06-09T11:00:00.000Z" },
          expect: { shows: ["Interview", "10:00 – 11:00"], hides: [`10:00 – 11:00 · ${home.userId}`] }
        }
      ]
    }]
  });
  assert.deepEqual(outcome.results.map((result) => [result.name, result.ok ? "passes" : result.why]), [["Booking a room", "passes"]]);
  // The same, saved for real once the app is published: the booking's Booked by is the person.
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const room = await home.apps.gate.create(ctx, "rooms", { name: "Atlas", seats: 4 });
  await home.apps.runtime.action(ctx, { slug: app.slug, version: "live", screen: "bookings", path: "content/3/content/0/buttons/0/do", params: {}, values: { room: room.id, title: "Planning", starts: "2026-06-09T12:00:00.000Z", ends: "2026-06-09T13:00:00.000Z" } });
  const { records } = await home.apps.runtime.query(ctx, { slug: app.slug, screen: "bookings", query: "room_bookings_shown", params: {} });
  assert.deepEqual(records.map((row) => [row.title, row.booked_by]), [["Planning", { id: home.userId, label: "Test User 1" }]]);
});
