import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Family calendar, remade on the ready-made pieces: an app made from the old template (month and week calendars and a
// table of what's coming up) takes the new version with Has updates and keeps every plan exactly as it was, each in its
// place: the month without what's cancelled, and what's coming up soonest first, cancelled ones still there to see.
const BEFORE = await templateBefore("familyCalendarTemplateBefore.json");

test("an app on the old Family calendar takes the new one and keeps every plan where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "family_calendar", slug: "family-cal-update", before: BEFORE });
  const { gate } = home.apps;
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const lunch = await gate.create(ctx, "events", { title: "Grandma's lunch", starts: at(5), ends: at(5.1), status: "Confirmed", notes: "Bring flowers" });
  await gate.create(ctx, "events", { title: "Swimming", starts: at(2), status: "Planned" });
  await gate.create(ctx, "events", { title: "Cinema", starts: at(3), status: "Cancelled" });
  await gate.create(ctx, "events", { title: "Football", starts: at(-10), status: "Done" });
  const before = (await gate.read(ctx, "events")).records;

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual((await gate.read(ctx, "events")).records, before, "every plan exactly as it was");
  const shown = async (screen, query, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params })).records.map((row) => row.title);
  assert.deepEqual((await shown("month", "events_shown")).sort(), ["Football", "Grandma's lunch", "Swimming"]);
  assert.deepEqual(await shown("upcoming", "events_shown"), ["Swimming", "Cinema", "Grandma's lunch"]);
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "event", query: "events_record", params: { id: String(lunch.id) } })).record;
  assert.deepEqual([page.title, page.status, page.notes], ["Grandma's lunch", "Confirmed", "Bring flowers"]);
});
