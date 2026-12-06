import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asOwner } from "../support/templateTests.mjs";

// What the Calendar app's Today costs as a day fills (the templates review, 5 Dec): its `events_shown` reads the days
// around today, then the events' links to their calendars and those calendars, each in one read, so a day of 40 events,
// with 40 more on the days beside it, costs the statements a day of 3 does.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const DAY_MS = 86_400_000;

test("Calendar's Today shows 40 events, each with its calendar, in the statements 3 take", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "calendar-today-cost" });
  const ctx = await asOwner(home);
  const { gate, apps, runtime } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "calendar");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  // Today at 06:00 UTC on a clock that stands still, so the day and the registry's 5-second trust of its tables hold
  // through both counts.
  const midnight = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  context.mock.timers.enable({ apis: ["Date"], now: midnight + 6 * 3_600_000 });
  // Linked calendars and their events' links are the layer's to keep (D-252), so they're made as it makes them.
  const asLayer = { ...ctx, layer: true };
  const family = await gate.create(asLayer, "calendars", { name: "Family", provider: "Google", account: "pat@example.com", external_id: "family@group", colour: "#9fe1e7" });
  /** `count` events `day` days from today, from 08:00 UTC a minute apart, each linked to Family. */
  const events = async (prefix, count, day = 0) => {
    const made = await gate.createMany(ctx, "events", Array.from({ length: count }, (_, index) => ({
      title: `${prefix} ${index + 1}`,
      starts: new Date(midnight + day * DAY_MS + 8 * 3_600_000 + index * 60_000).toISOString(),
      status: "Confirmed"
    })));
    await gate.createMany(asLayer, "calendar_events", made.map((event, index) => ({ event: event.id, calendar: family.id, external_id: `g-${prefix}-${index}` })));
  };
  const today = async () => (await runtime.query(ctx, { slug: app.slug, screen: "day", query: "events_shown" })).records;

  await events("Few", 3);
  await today(); // the app and its tables, read once
  let few = [];
  const fewSent = await queriesDuring(home.knex, async () => (few = await today()));
  await events("Many", 37);
  await events("Yesterday", 20, -1);
  await events("Tomorrow", 20, 1);
  let many = [];
  const manySent = await queriesDuring(home.knex, async () => (many = await today()));

  assert.deepEqual(few.map((row) => [row.title, row.calendar, row.colour]), [1, 2, 3].map((n) => [`Few ${n}`, "Family", "teal"]));
  assert.equal(many.length, 40);
  assert.ok(many.every((row) => row.calendar === "Family" && row.colour === "teal"), "each with its calendar");
  assert.equal(manySent, fewSent, `40 events took ${manySent} statements, 3 took ${fewSent}`);
});

// The quality pass (6 Dec): a linked all-day event is kept at midday UTC on its day (calendarSync.js), which is already
// the next day in a home east of UTC+12, as Auckland is in summer (UTC+13): Today showed the day before's all-day events
// and none of its own. An all-day event is on Today on its own day, whatever the home's time zone; a timed one at its
// moment there.
test("Calendar's Today in Auckland shows today's all-day event and not yesterday's, beside a timed one", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "calendar-today-all-day" });
  const ctx = await asOwner(home);
  const { gate, apps, runtime, homeZone } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "calendar");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  await homeZone.chooseZone(ctx.actor, "Pacific/Auckland", home.options);
  // 13:30 on 15 January 2030 in Auckland (UTC+13).
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2030-01-15T00:30:00.000Z") });
  const asLayer = { ...ctx, layer: true };
  const family = await gate.create(asLayer, "calendars", { name: "Family", provider: "Google", account: "pat@example.com", external_id: "family@group", colour: "#9fe1e7" });
  const made = await gate.createMany(ctx, "events", [
    { title: "Yesterday's school holiday", starts: "2030-01-14T12:00:00.000Z", ends: "2030-01-14T12:00:00.000Z", status: "Confirmed" },
    { title: "Swim gala", starts: "2030-01-15T12:00:00.000Z", ends: "2030-01-15T12:00:00.000Z", status: "Confirmed" },
    // 09:00 on the 15th in Auckland.
    { title: "Dentist", starts: "2030-01-14T20:00:00.000Z", ends: "2030-01-14T20:30:00.000Z", status: "Confirmed" }
  ]);
  await gate.createMany(asLayer, "calendar_events", [
    { event: made[0].id, calendar: family.id, external_id: "g-holiday", all_day: true, day: "2030-01-14" },
    { event: made[1].id, calendar: family.id, external_id: "g-gala", all_day: true, day: "2030-01-15" },
    { event: made[2].id, calendar: family.id, external_id: "g-dentist" }
  ]);

  const { records } = await runtime.query(ctx, { slug: app.slug, screen: "day", query: "events_shown" });
  assert.deepEqual(records.map((row) => [row.title, row.all_day]), [["Swim gala", true], ["Dentist", false]]);
});

// Q3 of the templates review (5 Dec): an event's place could be set when it was added, never changed after. Change takes
// it now: the place is the home's own (a link to its places), set here once the change went through, never sent to a
// calendar; Change without a place takes it away.
test("Calendar's Change sets an event's place, and takes it away when left empty", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "calendar-change-place" });
  const ctx = await asOwner(home);
  const { gate, apps, scripts } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "calendar");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const appId = (await apps.find(app.slug, home.options)).id;
  const hall = await gate.create(ctx, "places", { name: "Town hall" });
  const choir = await gate.create(ctx, "events", { title: "Choir", starts: "2030-03-04T18:00:00.000Z", ends: "2030-03-04T19:00:00.000Z", status: "Confirmed" });
  const placeField = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "events").fields.find((field) => field.key === "place").id;
  const placeNow = async () => {
    const value = (await gate.get(ctx, "events", choir.id))[placeField];
    return value && typeof value === "object" ? String(value.id) : value ?? null;
  };
  const change = (place) => scripts.runNamed("action", appId, "change_event", {
    id: String(choir.id), title: "Choir", starts: "2030-03-04T18:00:00.000Z", ends: "2030-03-04T19:00:00.000Z", notes: "", place
  }, { kind: "button" }, null, home.options, { confirms: [] });

  assert.deepEqual(await change(String(hall.id)), { notify: "Changed." });
  assert.equal(await placeNow(), String(hall.id));
  assert.deepEqual(await change(""), { notify: "Changed." });
  assert.equal(await placeNow(), null);
});
