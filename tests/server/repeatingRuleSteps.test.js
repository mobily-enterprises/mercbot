import assert from "node:assert/strict";
import test from "node:test";
import * as caldav from "../../packages/bots/src/server/caldavApps.js";
import * as ics from "../../packages/bots/src/server/icsApps.js";
import { DAV_HOME, fakeDav } from "../support/fakeDav.mjs";
import { feedIdOf } from "../../packages/apps/src/server/calendarSync.js";

// A person chooses a calendar feed or a CalDAV server, and so the repeating rules Mercbot works dates out from
// (caldavApps.js `eventsOfParts`, which feeds share). ical.js looks for a rule's next date with no end, so a rule that can
// never come would hold the server for good, and thousands of rules started long ago for minutes (2026-12-06, security
// pass). Each series, and each read, has its steps; past them a series is cut where it got to, the layer cancels nothing
// past that, and the bots' read says it ends early.

const LINK = "https://club.example/fixtures.ics";
const ID = feedIdOf(LINK);
const NOW = Date.UTC(2026, 11, 5, 9);
const SPAN = { from: "2026-11-05T09:00:00.000Z", to: "2027-12-05T09:00:00.000Z" };
const hold = (context) => context.mock.timers.enable({ apis: ["Date"], now: NOW });
const feed = (events) => ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Club fixtures",
  ...events.flatMap(([uid, lines]) => ["BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20260101T000000Z", ...lines, "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");
const keyOf = (text) => ({ token: "feed", api: LINK, fetch: async () => new Response(text, { status: 200 }) });

const LUNCH = ["lunch", ["DTSTART:20261207T120000Z", "DTEND:20261207T130000Z", "SUMMARY:Lunch"]];
const NEVER = ["never", ["DTSTART:20260101T090000Z", "DTEND:20260101T100000Z", "RRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30", "SUMMARY:Never"]];

test("a repeating event whose rule can never come is cut short, never worked out for good; the feed's other events come, and the read says it ends early", async (context) => {
  hold(context);
  const read = await ics.calendarEvents(keyOf(feed([NEVER, LUNCH])), { from: "2026-12-06", to: "2026-12-13", timeZone: "UTC" });
  assert.deepEqual(read, {
    timeZone: "UTC",
    events: [{ id: `${ID}#lunch`, calendarId: ID, calendar: "Club fixtures", title: "Lunch", start: "2026-12-07T12:00+00:00", end: "2026-12-07T13:00+00:00", location: undefined }],
    incomplete: true
  });
});

test("a series cut at its steps comes to the layer saying the feed is known only to its last date found, so nothing after it is cancelled", async (context) => {
  hold(context);
  // Every day at 09:00, written as a rule stepping each second: thousands of steps a date.
  const daily = ["daily", ["DTSTART:20261101T090000Z", "DTEND:20261101T093000Z", "RRULE:FREQ=SECONDLY;BYHOUR=9;BYMINUTE=0;BYSECOND=0", "SUMMARY:Stand-up"]];
  const { events } = await ics.calendarChanges(keyOf(feed([daily, LUNCH])), { calendarId: ID });
  assert.deepEqual(events.map((event) => [event.title, event.start]), [
    ...["05", "06", "07", "08", "09", "10"].map((day) => ["Stand-up", `2026-11-${day}T09:00:00.000Z`]),
    ["Lunch", "2026-12-07T12:00:00.000Z"]
  ]);
  // The feed is one series to the layer: every event of it says the span it's known to, up to the cut series' last date.
  assert.deepEqual(events.map((event) => event.span), Array(7).fill({ from: SPAN.from, to: "2026-11-10T09:00:00.000Z" }));
});

test("a feed whose only series was cut before any date in the span isn't taken as emptied, so the layer keeps its events", async (context) => {
  hold(context);
  // The first of each month at 09:00, stepping each second: no date is reached in the series' steps.
  const monthly = ["monthly", ["DTSTART:20261101T090000Z", "DTEND:20261101T093000Z", "RRULE:FREQ=SECONDLY;BYMONTHDAY=1;BYHOUR=9;BYMINUTE=0;BYSECOND=0", "SUMMARY:Board"]];
  const changes = await ics.calendarChanges(keyOf(feed([monthly])), { calendarId: ID });
  assert.deepEqual(changes.events, []);
});

test("a feed's repeating events share one read's steps: past them the rest are cut, and the read says it ends early", async (context) => {
  hold(context);
  // Sixty weekly series begun in 2000, each about 1,400 steps from its start to this week, every one with a date in it.
  const weekly = Array.from({ length: 60 }, (_, index) => [`w${index}`, [
    "DTSTART:20000103T090000Z", "DTEND:20000103T100000Z", "RRULE:FREQ=WEEKLY;COUNT=5000", `SUMMARY:Weekly ${index}`
  ]]);
  const read = await ics.calendarEvents(keyOf(feed(weekly)), { from: "2026-12-06", to: "2026-12-13", timeZone: "UTC" });
  assert.equal(read.events.length, 35);
  assert.deepEqual(read.events.map((event) => event.title), Array.from({ length: 35 }, (_, index) => `Weekly ${index}`));
  assert.equal(read.incomplete, true);
});

test("a CalDAV calendar's event whose rule can never come is cut short; its other events come, and the read says it ends early", async () => {
  const server = fakeDav();
  const key = { token: "Basic cGF0OmFwcA==", fetch: server.fetch, api: DAV_HOME };
  const object = (uid, lines) => ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20260101T000000Z", ...lines, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  server.put("/cal/pat/family/never.ics", object(...NEVER));
  server.put("/cal/pat/family/lunch.ics", object(...LUNCH));
  const read = await caldav.calendarEvents(key, { from: "2026-12-06T00:00", to: "2026-12-13T00:00", timeZone: "UTC" });
  assert.deepEqual(read.events.map((event) => [event.title, event.start]), [["Lunch", "2026-12-07T12:00+00:00"]]);
  assert.equal(read.incomplete, true);
});
