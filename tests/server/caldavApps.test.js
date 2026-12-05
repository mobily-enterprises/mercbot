import assert from "node:assert/strict";
import test from "node:test";
import * as caldav from "../../packages/bots/src/server/caldavApps.js";
import { DAV_HOME, fakeDav } from "../support/fakeDav.mjs";

// A CalDAV calendar (plan item 12) answering what the calendar layer and the bots' tools ask of Google's, against a
// stand-in server (fakeDav.mjs): its calendars, its changes a page at a time from a sync token with repeating events
// as their occurrences, events added, changed (If-Match) and removed, no live notices, and never an address of another
// server, which would carry the person's password there.

const FAMILY = `${DAV_HOME}family/`;
const ics = (uid, lines) => ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", `UID:${uid}`, ...lines, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
const at = (offsetDays, hour) => {
  const day = new Date(Date.now() + offsetDays * 86400000);
  day.setUTCHours(hour, 0, 0, 0);
  return day.toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
};

function account(options) {
  const server = fakeDav(options);
  return { server, key: { token: "Basic cGF0OmFwcA==", fetch: server.fetch, api: DAV_HOME } };
}

test("a CalDAV account's calendars are its home's collections that hold events, by their addresses", async () => {
  const { key, server } = account({ calendars: [{ path: "family/", name: "Family", colour: "#0B8043FF" }, { path: "todo/", name: "Tasks", components: ["VTODO"] }] });
  assert.deepEqual(await caldav.listCalendars(key), [{ id: FAMILY, name: "Family", access: "owner", colour: "#0B8043" }]);
  assert.ok(server.asked.every((request) => request.auth === "Basic cGF0OmFwcA=="));
});

test("an address of another server is refused before anything is sent there with the password", async () => {
  const { key, server } = account();
  await assert.rejects(caldav.calendarChanges(key, { calendarId: "https://evil.example/cal/" }), /isn't a calendar or an event of this CalDAV account/u);
  await assert.rejects(caldav.deleteCalendarEvent(key, { eventId: "https://evil.example/cal/x.ics" }), /isn't a calendar or an event/u);
  assert.equal(server.asked.length, 0);
});

test("an event's id is one event's file: a calendar's or the home's address is never removed or changed whole", async () => {
  const { key, server } = account({ calendars: [{ path: "family/", name: "Family" }] });
  for (const eventId of [FAMILY, DAV_HOME]) {
    await assert.rejects(caldav.deleteCalendarEvent(key, { eventId }), /is a whole calendar, not one event/u);
    await assert.rejects(caldav.changeCalendarEvent(key, { eventId, title: "Gone" }), /is a whole calendar, not one event/u);
  }
  assert.equal(server.asked.length, 0, "nothing is sent");
});

test("a calendar's changes come a page at a time from one token, a repeating event as its occurrences, a gone one cancelled", async () => {
  const { key, server } = account();
  server.put("/cal/pat/family/a.ics", ics("a", [`DTSTART:${at(2, 9)}`, `DTEND:${at(2, 10)}`, "SUMMARY:Dentist"]));
  server.put("/cal/pat/family/b.ics", ics("b", [`DTSTART:${at(-7, 15)}`, `DTEND:${at(-7, 16)}`, "RRULE:FREQ=WEEKLY;COUNT=4", "SUMMARY:Swim"]));
  server.put("/cal/pat/family/c.ics", ics("c", ["DTSTART;VALUE=DATE:20300704", "DTEND;VALUE=DATE:20300705", "SUMMARY:Holiday"]));

  const first = await caldav.calendarChanges(key, { calendarId: FAMILY, pageSize: 2 });
  // The next page goes on after the last event handed out (its address), so one removed meanwhile skips none.
  assert.deepEqual([first.expired, first.nextPageToken, first.syncToken], [false, `tok-1|${FAMILY}b.ics`, ""]);
  assert.deepEqual(first.events.map((event) => event.title), ["Dentist", "Swim", "Swim", "Swim", "Swim"]);
  const swims = first.events.filter((event) => event.title === "Swim");
  assert.ok(swims.every((event) => event.series === `${FAMILY}b.ics` && event.id.startsWith(`${FAMILY}b.ics#`) && event.span?.from));
  assert.equal(new Set(swims.map((event) => event.id)).size, 4);
  const [dentist] = first.events;
  assert.deepEqual([dentist.id, dentist.series, dentist.start.length > 10], [`${FAMILY}a.ics`, `${FAMILY}a.ics`, true]);

  // The next page reads the list again from the same place, and keeps the first page's token at the end, marked with
  // the week its repeating dates were worked out in.
  const second = await caldav.calendarChanges(key, { calendarId: FAMILY, pageToken: first.nextPageToken, pageSize: 2 });
  assert.deepEqual([second.events.map((event) => [event.title, event.start]), second.nextPageToken, second.syncToken], [[["Holiday", "2030-07-04"]], "", caldav.placeOf("tok-1")]);

  // From a token: what changed, a gone object as one cancelled event of its series; a forgotten token is expired.
  server.state.changes = [{ href: `${FAMILY}b.ics`, gone: true }];
  const gone = await caldav.calendarChanges(key, { calendarId: FAMILY, syncToken: second.syncToken });
  assert.deepEqual(gone.events.map((event) => [event.id, event.cancelled, event.series]), [[`${FAMILY}b.ics`, true, `${FAMILY}b.ics`]]);
  server.state.refuseToken = "tok-0";
  assert.deepEqual(await caldav.calendarChanges(key, { calendarId: FAMILY, syncToken: caldav.placeOf("tok-0") }), { expired: true, events: [], nextPageToken: "", syncToken: "" });
});

test("an event is added in UTC, changed only if no one changed it there meanwhile, and removed; one date of a series isn't", async () => {
  const { key, server } = account();
  const added = await caldav.addCalendarEvent(key, { calendarId: FAMILY, title: "Lunch, with Kim", start: "2030-03-04T12:00:00Z", end: "2030-03-04T13:00:00Z" });
  assert.match(added.id, new RegExp(`^${FAMILY}[0-9a-f-]{36}\\.ics$`, "u"));
  const stored = server.objects.get(added.id);
  assert.match(stored.data, /DTSTART:20300304T120000Z\r\nDTEND:20300304T130000Z\r\nSUMMARY:Lunch\\, with Kim/u);
  assert.equal(added.etag, stored.etag);

  const changed = await caldav.changeCalendarEvent(key, { eventId: added.id, title: "Lunch moved", start: "2030-03-04T13:00:00Z", end: "2030-03-04T14:00:00Z" });
  assert.deepEqual([changed.title, changed.start, server.asked.at(-1).ifMatch], ["Lunch moved", "2030-03-04T13:00:00.000Z", stored.etag]);
  assert.match(server.objects.get(added.id).data, /SUMMARY:Lunch moved/u);

  // Someone changed it there between the read and the write: refused, and said.
  const fetch = key.fetch;
  const racing = { ...key, fetch: async (url, init = {}) => (init.method === "PUT" ? new Response("", { status: 412 }) : fetch(url, init)) };
  await assert.rejects(caldav.changeCalendarEvent(racing, { eventId: added.id, title: "Again" }), /changed in the calendar meanwhile/u);
  await assert.rejects(caldav.changeCalendarEvent(key, { eventId: `${added.id}#20300304T130000Z`, title: "One date" }), /one date of a repeating event/u);

  assert.deepEqual(await caldav.deleteCalendarEvent(key, { eventId: added.id }), { removed: true });
  assert.equal(server.objects.has(added.id), false);
  await assert.rejects(caldav.addCalendarEvent(key, { calendarId: FAMILY, title: "Meeting", start: "2030-03-04T12:00:00Z", attendees: ["kim@example.com"] }), /Invitations aren't sent/u);
});

test("CalDAV sends no notices, so the layer's watch is answered none", async () => {
  assert.deepEqual(await caldav.watchCalendar(), { none: true });
  assert.deepEqual(await caldav.stopWatching(), { stopped: true });
});

test("the bots read a calendar's events between two times, in the person's zone, with a repeating one's dates", async () => {
  const { key, server } = account();
  server.put("/cal/pat/family/b.ics", ics("b", ["DTSTART:20300304T150000Z", "DTEND:20300304T160000Z", "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Swim"]));
  const { events, timeZone } = await caldav.calendarEvents(key, { from: "2030-03-01T00:00", to: "2030-03-15T00:00", timeZone: "Europe/London" });
  assert.equal(timeZone, "Europe/London");
  assert.deepEqual(events.map((event) => [event.title, event.start, event.calendar, Boolean(event.repeats)]), [
    ["Swim", "2030-03-04T15:00+00:00", "Family", true],
    ["Swim", "2030-03-11T15:00+00:00", "Family", true]
  ]);
});

test("an event the server keeps broken is passed over: the rest of the calendar still comes, and the next read goes on", async () => {
  const { key, server } = account();
  server.put("/cal/pat/family/a.ics", ics("a", [`DTSTART:${at(2, 9)}`, `DTEND:${at(2, 10)}`, "SUMMARY:Dentist"]));
  server.put("/cal/pat/family/broken.ics", "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:not a time\r\n");
  const page = await caldav.calendarChanges(key, { calendarId: FAMILY, pageSize: 50 });
  assert.deepEqual(page.events.map((event) => event.title), ["Dentist"]);
  assert.ok(page.syncToken, "its place is kept, so the next read starts after it");
});

// A repeating event's dates are worked out for a window from now (a month back to a year ahead, at most a hundred), so
// the window has to move on: a token from an earlier week is read as expired, and the calendar comes again whole.
test("a calendar's place from an earlier week reads it whole again, so a repeating event's dates move on with time", async () => {
  const { key, server } = account();
  server.put("/cal/pat/family/b.ics", ics("b", [`DTSTART:${at(-7, 15)}`, `DTEND:${at(-7, 16)}`, "RRULE:FREQ=DAILY", "SUMMARY:Standup"]));
  const first = await caldav.calendarChanges(key, { calendarId: FAMILY, pageSize: 50 });
  assert.match(first.syncToken, /^w\d+~/u, "the place names the week its dates were worked out in");
  assert.equal((await caldav.calendarChanges(key, { calendarId: FAMILY, syncToken: first.syncToken })).expired, false);
  const lastWeek = first.syncToken.replace(/^w(\d+)~/u, (_all, week) => `w${Number(week) - 1}~`);
  assert.equal((await caldav.calendarChanges(key, { calendarId: FAMILY, syncToken: lastWeek })).expired, true);
});

test("an event's page reads one date of it, or says plainly that it has none near: never another date, never a crash", async () => {
  const { key, server } = account();
  server.put("/cal/pat/family/old.ics", ics("old", [`DTSTART:${at(-400, 9)}`, "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Old class"]));
  await assert.rejects(caldav.getCalendarEvent(key, { calendarId: FAMILY, eventId: `${FAMILY}old.ics` }), /no dates between a month ago and a year ahead/u);
  server.put("/cal/pat/family/d.ics", ics("d", [`DTSTART:${at(1, 9)}`, "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:Daily"]));
  await assert.rejects(caldav.getCalendarEvent(key, { calendarId: FAMILY, eventId: `${FAMILY}d.ics#20000101T090000Z` }), /isn't one of its dates/u);
});

test("an event's title with a lone carriage return is written as one line: it can't start a line of its own there", async () => {
  const { key, server } = account();
  const added = await caldav.addCalendarEvent(key, { calendarId: FAMILY, title: "Swim\rATTENDEE:mailto:x@evil.example", start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z" });
  const written = server.asked.find((request) => request.method === "PUT" && request.url === added.id).body;
  assert.doesNotMatch(String(written), /\rATTENDEE/u);
});

test("a calendar's own time zone never replaces one already known: another's UTC stays UTC", async (context) => {
  // On a server whose clock isn't on UTC, as a person's laptop or a test host may be: a UTC time read as floating
  // shows there in the server's own zone, while on UTC it would look right.
  const zone = process.env.TZ;
  process.env.TZ = "Asia/Shanghai";
  context.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const { key, server } = account();
  const fakeUtc = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VTIMEZONE", "TZID:UTC", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0500", "TZOFFSETTO:+0500", "END:STANDARD", "END:VTIMEZONE",
    "BEGIN:VEVENT", "UID:z", `DTSTART;TZID=UTC:${at(2, 9).replace("Z", "")}`, "SUMMARY:Elsewhere", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  server.put("/cal/pat/family/0-zone.ics", fakeUtc);
  server.put("/cal/pat/family/a.ics", ics("a", [`DTSTART;TZID=UTC:${at(3, 9).replace("Z", "")}`, "SUMMARY:Ours"]));
  const page = await caldav.calendarChanges(key, { calendarId: FAMILY, pageSize: 50 });
  const ours = page.events.find((event) => event.title === "Ours");
  assert.equal(ours.start.slice(11, 16), "09:00", "UTC is still UTC");
});

test("a first read a page at a time goes on after the last event it handed out: one removed meanwhile never skips another", async () => {
  const { key, server } = account();
  for (const uid of ["a", "b", "c", "d"]) server.put(`/cal/pat/family/${uid}.ics`, ics(uid, [`DTSTART:${at(2, 9)}`, `SUMMARY:Event ${uid}`]));
  const first = await caldav.calendarChanges(key, { calendarId: FAMILY, pageSize: 2 });
  assert.deepEqual(first.events.map((event) => event.title), ["Event a", "Event b"]);
  await caldav.deleteCalendarEvent(key, { eventId: `${FAMILY}a.ics` });
  const second = await caldav.calendarChanges(key, { calendarId: FAMILY, pageToken: first.nextPageToken, pageSize: 2 });
  assert.deepEqual(second.events.map((event) => event.title), ["Event c", "Event d"]);
});

// "My calendar" names none: the event goes in the account's first calendar, as Google's main one; the calendar home
// holds calendars, not events, and a server refuses one written there.
test("an event added with no calendar named goes in the account's first calendar, never the calendar home", async () => {
  const { key, server } = account({ calendars: [{ path: "family/", name: "Family" }, { path: "work/", name: "Work" }] });
  const added = await caldav.addCalendarEvent(key, { title: "Lunch", start: "2030-03-04T12:00:00Z", end: "2030-03-04T13:00:00Z" });
  assert.match(added.id, new RegExp(`^${FAMILY}[0-9a-f-]{36}\\.ics$`, "u"));
  assert.equal(server.objects.has(added.id), true);
});

// A repeating event's dates are read up to a hundred: a stretch holding more says the list ends early, so the bot never
// calls the days after the hundredth free.
test("the bots' read of a repeating event cut at its most dates says the list ends early", async () => {
  const { key, server } = account();
  server.put("/cal/pat/family/d.ics", ics("d", ["DTSTART:20300301T090000Z", "DTEND:20300301T091500Z", "RRULE:FREQ=DAILY", "SUMMARY:Standup"]));
  const long = await caldav.calendarEvents(key, { from: "2030-03-01T00:00", to: "2030-09-01T00:00", timeZone: "UTC" });
  assert.deepEqual([long.events.length, long.incomplete], [100, true]);
  const week = await caldav.calendarEvents(key, { from: "2030-03-01T00:00", to: "2030-03-08T00:00", timeZone: "UTC" });
  assert.deepEqual([week.events.length, week.incomplete], [7, undefined]);
});

// A repeating event started long ago still shows its dates now: its dates are stepped from the requested stretch, not
// from its first date, which a daily one of 25 years would never reach (2026-12-05).
test("an old repeating event's dates now come, every one, on the days its rule gives", async () => {
  const { key, server } = account();
  server.put("/cal/pat/family/d.ics", ics("d", ["DTSTART:20050301T090000Z", "DTEND:20050301T091500Z", "RRULE:FREQ=DAILY", "SUMMARY:Pills"]));
  server.put("/cal/pat/family/w.ics", ics("w", ["DTSTART:20050301T100000Z", "DTEND:20050301T110000Z", "RRULE:FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR", "SUMMARY:Work"]));
  server.put("/cal/pat/family/o.ics", ics("o", ["DTSTART:20050301T120000Z", "DTEND:20050301T130000Z", "RRULE:FREQ=DAILY;INTERVAL=2", "SUMMARY:Run"]));
  const { events } = await caldav.calendarEvents(key, { from: "2030-03-01T00:00", to: "2030-03-08T00:00", timeZone: "UTC" });
  const days = (title) => events.filter((event) => event.title === title).map((event) => event.start.slice(5, 16));
  assert.deepEqual(days("Pills"), ["03-01T09:00", "03-02T09:00", "03-03T09:00", "03-04T09:00", "03-05T09:00", "03-06T09:00", "03-07T09:00"]);
  assert.deepEqual(days("Work"), ["03-01T10:00", "03-04T10:00", "03-05T10:00", "03-06T10:00", "03-07T10:00"], "weekdays only");
  assert.deepEqual(days("Run"), ["03-02T12:00", "03-04T12:00", "03-06T12:00"], "every other day, as counted from its first");
  assert.equal(new Set(events.map((event) => event.id)).size, 15, "each date's id is its own");
});
