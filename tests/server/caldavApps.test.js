import assert from "node:assert/strict";
import test from "node:test";
import * as caldav from "../../packages/bots/src/server/caldavApps.js";
import { DAV_HOME, fakeDav } from "../support/fakeDav.mjs";

// A CalDAV calendar (plan item 12) answering what the calendar layer and the bots' tools ask of Google's, against a
// stand-in server (fakeDav.mjs): its calendars, its changes a page at a time from a sync token with repeating events
// as their occurrences, events added, changed (If-Match) and removed, no live notices, and never an address of another
// server, which would carry the person's password there.

const FAMILY = `${DAV_HOME}family/`;
// Today, which the test holds (`hold`): a read's repeating dates are worked out from it (a month back to a year ahead),
// and its place is marked with its week, 2970 counted from 1970.
const NOW = Date.UTC(2026, 11, 5, 9);
const SPAN = { from: "2026-11-05T09:00:00.000Z", to: "2027-12-05T09:00:00.000Z" };
const hold = (context) => context.mock.timers.enable({ apis: ["Date"], now: NOW });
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
  const elsewhere = { message: "That isn't a calendar or an event of this CalDAV account: list them, and use the ids they give." };
  await assert.rejects(caldav.calendarChanges(key, { calendarId: "https://evil.example/cal/" }), elsewhere);
  await assert.rejects(caldav.deleteCalendarEvent(key, { eventId: "https://evil.example/cal/x.ics" }), elsewhere);
  await assert.rejects(caldav.changeCalendarEvent(key, { eventId: "https://dav.example.evil.example/cal/pat/family/x.ics", title: "x" }), elsewhere);
  assert.equal(server.asked.length, 0);
});

test("an event's id is one event's file: a calendar's or the home's address is never removed or changed whole", async () => {
  const { key, server } = account({ calendars: [{ path: "family/", name: "Family" }] });
  for (const eventId of [FAMILY, DAV_HOME]) {
    const whole = { message: `${eventId} is a whole calendar, not one event: list its events, and use the ids they give.` };
    await assert.rejects(caldav.deleteCalendarEvent(key, { eventId }), whole);
    await assert.rejects(caldav.changeCalendarEvent(key, { eventId, title: "Gone" }), whole);
  }
  assert.equal(server.asked.length, 0, "nothing is sent");
});

test("a calendar's changes come a page at a time from one token, a repeating event as its occurrences, a gone one cancelled", async (context) => {
  hold(context);
  const { key, server } = account();
  server.put("/cal/pat/family/a.ics", ics("a", [`DTSTART:${at(2, 9)}`, `DTEND:${at(2, 10)}`, "SUMMARY:Dentist"]));
  server.put("/cal/pat/family/b.ics", ics("b", [`DTSTART:${at(-7, 15)}`, `DTEND:${at(-7, 16)}`, "RRULE:FREQ=WEEKLY;COUNT=4", "SUMMARY:Swim"]));
  server.put("/cal/pat/family/c.ics", ics("c", ["DTSTART;VALUE=DATE:20300704", "DTEND;VALUE=DATE:20300705", "SUMMARY:Holiday"]));

  const first = await caldav.calendarChanges(key, { calendarId: FAMILY, pageSize: 2 });
  // The next page goes on after the last event handed out (its address), so one removed meanwhile skips none.
  assert.deepEqual([first.expired, first.nextPageToken, first.syncToken], [false, `tok-1|${FAMILY}b.ics`, ""]);
  assert.deepEqual(first.events.map((event) => event.title), ["Dentist", "Swim", "Swim", "Swim", "Swim"]);
  const swims = first.events.filter((event) => event.title === "Swim");
  assert.deepEqual(swims.map((event) => [event.id, event.series, event.start, event.span]), [
    [`${FAMILY}b.ics#2026-11-28T15:00:00Z`, `${FAMILY}b.ics`, "2026-11-28T15:00:00.000Z", SPAN],
    [`${FAMILY}b.ics#2026-12-05T15:00:00Z`, `${FAMILY}b.ics`, "2026-12-05T15:00:00.000Z", SPAN],
    [`${FAMILY}b.ics#2026-12-12T15:00:00Z`, `${FAMILY}b.ics`, "2026-12-12T15:00:00.000Z", SPAN],
    [`${FAMILY}b.ics#2026-12-19T15:00:00Z`, `${FAMILY}b.ics`, "2026-12-19T15:00:00.000Z", SPAN]
  ]);
  const [dentist] = first.events;
  assert.deepEqual([dentist.id, dentist.series, dentist.start, dentist.end], [`${FAMILY}a.ics`, `${FAMILY}a.ics`, "2026-12-07T09:00:00.000Z", "2026-12-07T10:00:00.000Z"]);

  // The next page reads the list again from the same place, and keeps the first page's token at the end, marked with
  // the week its repeating dates were worked out in.
  const second = await caldav.calendarChanges(key, { calendarId: FAMILY, pageToken: first.nextPageToken, pageSize: 2 });
  assert.deepEqual([second.events.map((event) => [event.title, event.start]), second.nextPageToken, second.syncToken], [[["Holiday", "2030-07-04"]], "", "w2970~tok-1"]);

  // From a token: what changed, a gone object as one cancelled event of its series; a forgotten token is expired.
  server.state.changes = [{ href: `${FAMILY}b.ics`, gone: true }];
  const gone = await caldav.calendarChanges(key, { calendarId: FAMILY, syncToken: second.syncToken });
  assert.deepEqual(gone.events.map((event) => [event.id, event.cancelled, event.series]), [[`${FAMILY}b.ics`, true, `${FAMILY}b.ics`]]);
  server.state.refuseToken = "tok-0";
  assert.deepEqual(await caldav.calendarChanges(key, { calendarId: FAMILY, syncToken: "w2970~tok-0" }), { expired: true, events: [], nextPageToken: "", syncToken: "" });
});

/** A CalDAV account with one event added to the family calendar: the account, its server and the event. */
async function withLunch() {
  const { key, server } = account();
  const added = await caldav.addCalendarEvent(key, { calendarId: FAMILY, title: "Lunch, with Kim", start: "2030-03-04T12:00:00Z", end: "2030-03-04T13:00:00Z" });
  return { key, server, added };
}

test("an event is added in UTC, as its own object, with its tag", async () => {
  const { server, added } = await withLunch();
  assert.match(added.id, new RegExp(`^${FAMILY}[0-9a-f-]{36}\\.ics$`, "u"));
  const stored = server.objects.get(added.id);
  assert.match(stored.data, /\r\nDTSTART:20300304T120000Z\r\nDTEND:20300304T130000Z\r\nSUMMARY:Lunch\\, with Kim\r\nEND:VEVENT\r\n/u);
  assert.equal(added.etag, stored.etag);
});

test("an event is changed only if no one changed it there since it was read", async () => {
  const { key, server, added } = await withLunch();
  const { etag } = server.objects.get(added.id);
  const changed = await caldav.changeCalendarEvent(key, { eventId: added.id, title: "Lunch moved", start: "2030-03-04T13:00:00Z", end: "2030-03-04T14:00:00Z" });
  assert.deepEqual([changed.title, changed.start, server.asked.at(-1).ifMatch], ["Lunch moved", "2030-03-04T13:00:00.000Z", etag]);
  assert.match(server.objects.get(added.id).data, /SUMMARY:Lunch moved/u);
});

test("a change refused because someone changed the event there meanwhile says so", async () => {
  const { key, added } = await withLunch();
  const fetch = key.fetch;
  const racing = { ...key, fetch: async (url, init = {}) => (init.method === "PUT" ? new Response("", { status: 412 }) : fetch(url, init)) };
  await assert.rejects(caldav.changeCalendarEvent(racing, { eventId: added.id, title: "Again" }), {
    message: "The event changed in the calendar meanwhile: read it again, then change it."
  });
});

test("one date of a repeating event isn't changed here", async () => {
  const { key, added } = await withLunch();
  await assert.rejects(caldav.changeCalendarEvent(key, { eventId: `${added.id}#20300304T130000Z`, title: "One date" }), {
    message: "That's one date of a repeating event: change it in the calendar app, where its repeats are."
  });
});

test("one date of a repeating event isn't removed here", async () => {
  const { key, added } = await withLunch();
  await assert.rejects(caldav.deleteCalendarEvent(key, { eventId: `${added.id}#20300304T130000Z` }), {
    message: "That's one date of a repeating event: remove it in the calendar app, where its repeats are."
  });
});

test("a change inviting guests is refused, nothing sent, rather than made with nobody invited", async () => {
  const { key, server, added } = await withLunch();
  const before = server.asked.length;
  await assert.rejects(caldav.changeCalendarEvent(key, { eventId: added.id, title: "Meeting", attendees: ["kim@example.com"] }), {
    message: "Invitations aren't sent from a CalDAV calendar here: change the event, then invite people from the calendar app."
  });
  assert.equal(server.asked.length, before);
});

test("an event added with guests is refused", async () => {
  const { key } = account();
  await assert.rejects(caldav.addCalendarEvent(key, { calendarId: FAMILY, title: "Meeting", start: "2030-03-04T12:00:00Z", attendees: ["kim@example.com"] }), {
    message: "Invitations aren't sent from a CalDAV calendar here: add the event, then invite people from the calendar app."
  });
});

test("an event is removed", async () => {
  const { key, server, added } = await withLunch();
  assert.deepEqual(await caldav.deleteCalendarEvent(key, { eventId: added.id }), { removed: true });
  assert.equal(server.objects.has(added.id), false);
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

test("an event the server keeps broken is passed over: the rest of the calendar still comes, and the next read goes on", async (context) => {
  hold(context);
  const { key, server } = account();
  server.put("/cal/pat/family/a.ics", ics("a", [`DTSTART:${at(2, 9)}`, `DTEND:${at(2, 10)}`, "SUMMARY:Dentist"]));
  server.put("/cal/pat/family/broken.ics", "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:not a time\r\n");
  const page = await caldav.calendarChanges(key, { calendarId: FAMILY, pageSize: 50 });
  assert.deepEqual(page.events.map((event) => event.title), ["Dentist"]);
  assert.equal(page.syncToken, "w2970~tok-1", "its place is kept, so the next read starts after it");
});

// A repeating event's dates are worked out for a window from now (a month back to a year ahead, at most a hundred), so
// the window has to move on: a token from an earlier week is read as expired, and the calendar comes again whole.
test("a calendar's place from an earlier week reads it whole again, so a repeating event's dates move on with time", async (context) => {
  hold(context);
  const { key, server } = account();
  server.put("/cal/pat/family/b.ics", ics("b", [`DTSTART:${at(-7, 15)}`, `DTEND:${at(-7, 16)}`, "RRULE:FREQ=DAILY", "SUMMARY:Standup"]));
  const first = await caldav.calendarChanges(key, { calendarId: FAMILY, pageSize: 50 });
  assert.equal(first.syncToken, "w2970~tok-1", "the place names the week its dates were worked out in");
  assert.equal((await caldav.calendarChanges(key, { calendarId: FAMILY, syncToken: first.syncToken })).expired, false);
  assert.equal((await caldav.calendarChanges(key, { calendarId: FAMILY, syncToken: "w2969~tok-1" })).expired, true, "last week's place");
  assert.equal((await caldav.calendarChanges(key, { calendarId: FAMILY, syncToken: "tok-1" })).expired, true, "a place with no week");
  // A week on, the place it gave is last week's: the calendar comes again whole.
  context.mock.timers.setTime(NOW + 7 * 86400000);
  assert.deepEqual(await caldav.calendarChanges(key, { calendarId: FAMILY, syncToken: first.syncToken }), { expired: true, events: [], nextPageToken: "", syncToken: "" });
});

test("an event's page reads one date of it, or says plainly that it has none near: never another date, never a crash", async (context) => {
  hold(context);
  const { key, server } = account();
  server.put("/cal/pat/family/old.ics", ics("old", [`DTSTART:${at(-400, 9)}`, "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Old class"]));
  await assert.rejects(caldav.getCalendarEvent(key, { calendarId: FAMILY, eventId: `${FAMILY}old.ics` }), {
    message: "That repeating event has no dates between a month ago and a year ahead: see it in the calendar app."
  });
  server.put("/cal/pat/family/d.ics", ics("d", [`DTSTART:${at(1, 9)}`, "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:Daily"]));
  await assert.rejects(caldav.getCalendarEvent(key, { calendarId: FAMILY, eventId: `${FAMILY}d.ics#20000101T090000Z` }), {
    message: "That isn't one of its dates between a month ago and a year ahead: list the event's dates, and use the ids they give."
  });
  const second = await caldav.getCalendarEvent(key, { calendarId: FAMILY, eventId: `${FAMILY}d.ics#2026-12-07T09:00:00Z`, timeZone: "Europe/London" });
  assert.deepEqual(second, { id: `${FAMILY}d.ics#2026-12-07T09:00:00Z`, calendarId: FAMILY, calendar: "", title: "Daily", start: "2026-12-07T09:00+00:00", end: "2026-12-07T09:00+00:00", location: undefined, repeats: `${FAMILY}d.ics` });
  await assert.rejects(caldav.getCalendarEvent(key, { calendarId: FAMILY, eventId: `${FAMILY}gone.ics` }), { message: "That event isn't in the calendar any more." });
});

test("an event's title with a lone carriage return is written as one line: it can't start a line of its own there", async () => {
  const { key, server } = account();
  const added = await caldav.addCalendarEvent(key, { calendarId: FAMILY, title: "Swim\rATTENDEE:mailto:x@evil.example", start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z" });
  const written = server.asked.find((request) => request.method === "PUT" && request.url === added.id).body;
  assert.deepEqual(String(written).split("\r\n").filter((line) => /^(SUMMARY|ATTENDEE)/u.test(line)), ["SUMMARY:Swim\\nATTENDEE:mailto:x@evil.example"]);
});

test("a calendar's own time zone never replaces one already known: another's UTC stays UTC", async (context) => {
  hold(context);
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
  assert.equal(ours.start, "2026-12-08T09:00:00.000Z", "UTC is still UTC");
});

test("an event removed in the calendar between the read and the write isn't written back, and that is said", async () => {
  const { key, server } = account();
  const added = await caldav.addCalendarEvent(key, { calendarId: FAMILY, title: "Lunch", start: "2030-03-04T12:00:00Z", end: "2030-03-04T13:00:00Z" });
  // Removed there as the change is written: the change still names the version it read (If-Match).
  const removing = { ...key, fetch: async (url, init = {}) => {
    if (init.method === "PUT") server.objects.delete(String(url));
    return key.fetch(url, init);
  } };
  await assert.rejects(caldav.changeCalendarEvent(removing, { eventId: added.id, title: "Lunch moved" }), {
    message: "The event changed in the calendar meanwhile: read it again, then change it."
  });
  assert.equal(server.objects.has(added.id), false, "nothing written back");
});

test("a first read a page at a time goes on after the last event it handed out: one removed meanwhile never skips another", async (context) => {
  hold(context);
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
  const bare = account({ calendars: [] });
  await assert.rejects(caldav.addCalendarEvent(bare.key, { title: "Lunch", start: "2030-03-04T12:00:00Z" }), {
    message: "This CalDAV account has no calendar to add the event to: make one in the calendar app."
  });
  assert.equal(bare.server.asked.some((request) => request.method === "PUT"), false, "nothing is written anywhere");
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

test("a repeating event's dates between two times are its occurrences there, in the person's zone; one gone is said", async () => {
  const { key, server } = account();
  server.put("/cal/pat/family/b.ics", ics("b", ["DTSTART:20300304T150000Z", "DTEND:20300304T160000Z", "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Swim"]));
  const read = await caldav.eventOccurrences(key, { calendarId: FAMILY, eventId: `${FAMILY}b.ics`, from: "2030-03-10T00:00", to: "2030-03-31T00:00", timeZone: "Europe/London" });
  assert.deepEqual(read, {
    timeZone: "Europe/London",
    events: [
      { id: `${FAMILY}b.ics#2030-03-11T15:00:00Z`, calendarId: FAMILY, calendar: "", title: "Swim", start: "2030-03-11T15:00+00:00", end: "2030-03-11T16:00+00:00", location: undefined, repeats: `${FAMILY}b.ics` },
      { id: `${FAMILY}b.ics#2030-03-18T15:00:00Z`, calendarId: FAMILY, calendar: "", title: "Swim", start: "2030-03-18T15:00+00:00", end: "2030-03-18T16:00+00:00", location: undefined, repeats: `${FAMILY}b.ics` }
    ]
  });
  server.put("/cal/pat/family/once.ics", ics("once", ["DTSTART:20300304T150000Z", "DTEND:20300304T160000Z", "SUMMARY:Dentist"]));
  const outside = await caldav.eventOccurrences(key, { calendarId: FAMILY, eventId: `${FAMILY}once.ics`, from: "2030-03-10T00:00", to: "2030-03-31T00:00", timeZone: "UTC" });
  assert.deepEqual(outside.events, [], "an event outside the stretch has no dates in it");
  await assert.rejects(caldav.eventOccurrences(key, { calendarId: FAMILY, eventId: `${FAMILY}gone.ics`, from: "2030-03-10T00:00", to: "2030-03-31T00:00", timeZone: "UTC" }), {
    message: "That event isn't in the calendar any more."
  });
});

// A calendar's first read asks the server the same few times whatever it holds: its list of changes once and its
// objects in one multiget a page, never a request per event.
test("a calendar's first page asks the server as often for 40 events as for 2", async (context) => {
  hold(context);
  const asked = async (count) => {
    const { key, server } = account();
    for (let index = 0; index < count; index += 1) server.put(`/cal/pat/family/e${index}.ics`, ics(`e${index}`, [`DTSTART:${at(2, 9)}`, `SUMMARY:Event ${index}`]));
    const page = await caldav.calendarChanges(key, { calendarId: FAMILY, pageSize: 50 });
    return [page.events.length, server.asked.map((request) => request.method)];
  };
  assert.deepEqual(await asked(2), [2, ["REPORT", "REPORT"]]);
  assert.deepEqual(await asked(40), [40, ["REPORT", "REPORT"]]);
});

// What a CalDAV server's failures say (quality pass, 2026-12-06): in words a bot passes on and a person acts on (the
// calendar layer shows them as the calendar's problem), never tsdav's or fetch's own ("Calendar discovery failed: 401").
const TURNED_DOWN = "The CalDAV server turned down this account's password, so nothing was done: it may have been changed or withdrawn. " +
  "Its details are entered again in Connect accounts.";
const TROUBLE = "The CalDAV server had a problem just now. Try again in a few minutes.";
const refusedConnection = () => Object.assign(new Error("connect ECONNREFUSED 203.0.113.9:443"), { code: "ECONNREFUSED" });
const timedOut = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");
const WEEK = { from: "2026-12-05T00:00", to: "2026-12-12T00:00", timeZone: "UTC" };

test("a CalDAV server that turns the password down, has a problem or doesn't answer says so in words, never the library's", async (context) => {
  hold(context);
  const warned = context.mock.method(console, "warn", () => {});
  const { key, server } = account();
  server.put("/cal/pat/family/a.ics", ics("a", [`DTSTART:${at(2, 9)}`, `DTEND:${at(2, 10)}`, "SUMMARY:Dentist"]));
  server.state.fail = { status: 401 };
  for (const read of [
    () => caldav.listCalendars(key),
    () => caldav.calendarEvents(key, WEEK),
    () => caldav.calendarChanges(key, { calendarId: FAMILY }),
    () => caldav.getCalendarEvent(key, { calendarId: FAMILY, eventId: `${FAMILY}a.ics` })
  ]) {
    await assert.rejects(read(), { message: TURNED_DOWN });
  }
  server.state.fail = { status: 503 };
  await assert.rejects(caldav.calendarChanges(key, { calendarId: FAMILY }), { message: TROUBLE, status: 503 });
  await assert.rejects(caldav.eventOccurrences(key, { calendarId: FAMILY, eventId: `${FAMILY}a.ics`, ...WEEK }), { message: TROUBLE, status: 503 });
  server.state.fail = { error: refusedConnection() };
  await assert.rejects(caldav.listCalendars(key), {
    message: "The CalDAV server couldn't be reached just now, so nothing was done. Say so plainly; it's worth trying again in a few minutes, not over and over now."
  });
  server.state.fail = { error: timedOut() };
  await assert.rejects(caldav.calendarChanges(key, { calendarId: FAMILY }), {
    message: "The CalDAV server didn't answer in time, so nothing was done. Say so plainly; it's worth trying again in a few minutes, not over and over now.",
    person: "The CalDAV server didn't answer in time, so nothing was done. Try again in a few minutes."
  });
  // What fetch said stays in the log, with the server's name.
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments.join(" ")), [
    "The CalDAV server dav.example failed: ECONNREFUSED connect ECONNREFUSED 203.0.113.9:443",
    "The CalDAV server dav.example failed: The operation was aborted due to timeout"
  ]);
});

test("a CalDAV change the server refused says why; one it may have made says to look before trying it again", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { key, server } = account();
  const event = { calendarId: FAMILY, title: "Lunch", start: "2030-03-04T12:00:00Z", end: "2030-03-04T13:00:00Z" };
  const unsure = (what) => ({
    message: `${what}, so it isn't known whether this was done. Read it again, or look in the calendar app, before trying it again: ` +
      "trying again could do it twice.",
    unsure: true
  });
  server.state.fail = { method: "PUT", error: timedOut() };
  await assert.rejects(caldav.addCalendarEvent(key, event), unsure("The CalDAV server didn't answer in time"));
  server.state.fail = null;
  const added = await caldav.addCalendarEvent(key, event);
  server.state.fail = { method: "PUT", status: 503 };
  await assert.rejects(caldav.changeCalendarEvent(key, { eventId: added.id, title: "Lunch moved" }), { ...unsure("The CalDAV server had a problem just now"), status: 503 });
  server.state.fail = { method: "DELETE", status: 403 };
  await assert.rejects(caldav.deleteCalendarEvent(key, { eventId: added.id }), {
    message: "The CalDAV server doesn't let this account change that (it may be shared with it to read only), so nothing was changed."
  });
  server.state.fail = { method: "PUT", error: refusedConnection() };
  await assert.rejects(caldav.addCalendarEvent(key, event), {
    message: "The CalDAV server couldn't be reached just now, so nothing was done. Say so plainly; it's worth trying again in a few minutes, not over and over now."
  });
  server.state.fail = { method: "PUT", status: 404 };
  await assert.rejects(caldav.addCalendarEvent(key, event), { message: "That calendar isn't on the CalDAV server any more: list them again, and use the ids they give." });
});

test("a page of changes whose events the server fails to hand over is a failure, never an empty page that moves the place on", async (context) => {
  hold(context);
  const { key, server } = account();
  server.put("/cal/pat/family/a.ics", ics("a", [`DTSTART:${at(2, 9)}`, `DTEND:${at(2, 10)}`, "SUMMARY:Dentist"]));
  server.state.fail = { report: "calendar-multiget", status: 500 };
  await assert.rejects(caldav.calendarChanges(key, { calendarId: FAMILY }), { message: TROUBLE, status: 500 });
});

test("a calendar that can't be read is named among the others, but a busy server is the answer, saying when to try again", async (context) => {
  hold(context);
  const { key, server } = account({ calendars: [{ path: "family/", name: "Family" }] });
  server.put("/cal/pat/family/a.ics", ics("a", [`DTSTART:${at(2, 9)}`, `DTEND:${at(2, 10)}`, "SUMMARY:Dentist"]));
  server.state.fail = { report: "calendar-query", status: 500 };
  assert.deepEqual(await caldav.calendarEvents(key, WEEK), { timeZone: "UTC", events: [], incomplete: true, unreadCalendars: ["Family"] });
  const busy = Object.assign(new Error("CalDAV is busy: try again in 30 seconds. Nothing was done."), { code: "integrations_app_busy" });
  server.state.fail = { report: "calendar-query", error: busy };
  await assert.rejects(caldav.calendarEvents(key, WEEK), busy);
});

// An all-day event is its days wherever the person is (as Google's are), and a time with no zone of its own ("9am",
// floating) is the person's own: never read as UTC days or the server's clock (quality pass, 2026-12-06).
test("the bots' read of a day takes that day's all-day events in the person's zone, and a floating time as theirs", async () => {
  const { key, server } = account();
  server.put("/cal/pat/family/d4.ics", ics("d4", ["DTSTART;VALUE=DATE:20301204", "DTEND;VALUE=DATE:20301205", "SUMMARY:Fourth"]));
  server.put("/cal/pat/family/d5.ics", ics("d5", ["DTSTART;VALUE=DATE:20301205", "SUMMARY:Fifth, no end"]));
  server.put("/cal/pat/family/d6.ics", ics("d6", ["DTSTART;VALUE=DATE:20301206", "DTEND;VALUE=DATE:20301207", "SUMMARY:Sixth"]));
  server.put("/cal/pat/family/f.ics", ics("f", ["DTSTART:20301205T090000", "DTEND:20301205T100000", "SUMMARY:Floating"]));
  // A repeating all-day event: one date a day, that day's.
  server.put("/cal/pat/family/r.ics", ics("r", ["DTSTART;VALUE=DATE:20301201", "DTEND;VALUE=DATE:20301202", "RRULE:FREQ=DAILY;COUNT=10", "SUMMARY:Daily"]));
  for (const timeZone of ["Australia/Perth", "America/New_York"]) {
    const { events } = await caldav.calendarEvents(key, { from: "2030-12-05T00:00", to: "2030-12-06T00:00", timeZone });
    const offset = timeZone === "Australia/Perth" ? "+08:00" : "-05:00";
    assert.deepEqual(events.map((event) => [event.title, event.start, event.end]), [
      ["Fifth, no end", "2030-12-05", "2030-12-06"],
      ["Daily", "2030-12-05", "2030-12-06"],
      ["Floating", `2030-12-05T09:00${offset}`, `2030-12-05T10:00${offset}`]
    ], timeZone);
    const dates = await caldav.eventOccurrences(key, { calendarId: FAMILY, eventId: `${FAMILY}r.ics`, from: "2030-12-05T00:00", to: "2030-12-07T00:00", timeZone });
    assert.deepEqual(dates.events.map((event) => event.start), ["2030-12-05", "2030-12-06"], `${timeZone}: its dates over two days`);
  }
});

// An event with no start, or one written wrongly, is left out of every read, never handed on (the layer places each
// event by its start) and never stopping the rest (quality pass, 2026-12-06).
test("an event with no start, or a start written wrongly, is left out of the layer's and the bots' reads; by its id it's said", async (context) => {
  hold(context);
  const { key, server } = account();
  server.put("/cal/pat/family/a.ics", ics("a", [`DTSTART:${at(2, 9)}`, `DTEND:${at(2, 10)}`, "SUMMARY:Dentist"]));
  server.put("/cal/pat/family/n.ics", ics("n", ["SUMMARY:No start"]));
  server.put("/cal/pat/family/w.ics", ics("w", ["DTSTART:2026-12-07 nine", "SUMMARY:Wrong start"]));
  const changes = await caldav.calendarChanges(key, { calendarId: FAMILY });
  assert.deepEqual(changes.events.map((event) => [event.title, event.start]), [["Dentist", "2026-12-07T09:00:00.000Z"]]);
  const { events } = await caldav.calendarEvents(key, WEEK);
  assert.deepEqual(events.map((event) => event.title), ["Dentist"]);
  const unreadable = { message: "That event is written in a way Mercbot can't read (its start is missing or wrong): see it in the calendar app." };
  await assert.rejects(caldav.getCalendarEvent(key, { calendarId: FAMILY, eventId: `${FAMILY}w.ics` }), unreadable);
  await assert.rejects(caldav.eventOccurrences(key, { calendarId: FAMILY, eventId: `${FAMILY}w.ics`, ...WEEK }), unreadable);
  assert.deepEqual(await caldav.eventOccurrences(key, { calendarId: FAMILY, eventId: `${FAMILY}n.ics`, ...WEEK }), { timeZone: "UTC", events: [] });
});

// A search (calendar_info's) reads only the events whose title, notes or place hold the words, in any case, and says so
// (`searched`), so calendarTools.js doesn't match them again by title alone.
test("the bots' search of a CalDAV calendar keeps the events whose title, notes or place hold the words, and says it searched", async () => {
  const { key, server } = account();
  server.put("/cal/pat/family/a.ics", ics("a", ["DTSTART:20300304T090000Z", "DTEND:20300304T100000Z", "SUMMARY:Dentist"]));
  server.put("/cal/pat/family/b.ics", ics("b", ["DTSTART:20300305T120000Z", "DTEND:20300305T130000Z", "SUMMARY:Lunch", "DESCRIPTION:Bring the dentist's form"]));
  server.put("/cal/pat/family/c.ics", ics("c", ["DTSTART:20300306T080000Z", "DTEND:20300306T090000Z", "SUMMARY:Walk", "LOCATION:Dentist Lane park"]));
  server.put("/cal/pat/family/d.ics", ics("d", ["DTSTART:20300307T080000Z", "DTEND:20300307T090000Z", "SUMMARY:Swim"]));
  const span = { from: "2030-03-01T00:00", to: "2030-03-15T00:00", timeZone: "UTC" };
  const found = await caldav.calendarEvents(key, { ...span, q: "DENTIST" });
  assert.deepEqual([found.events.map((event) => event.title), found.searched], [["Dentist", "Lunch", "Walk"], true]);
});

test("a CalDAV calendar's invitations are answered in the calendar app", async () => {
  await assert.rejects(caldav.answerInvitation(), { message: "Invitations in a CalDAV calendar are answered in the calendar app." });
});

// The bots' read shows a calendar's first 250 events in a stretch, and says the list ends early past them.
test("the bots' read of a CalDAV calendar shows 250 events at most, then says the list ends early", async () => {
  const shown = async (count) => {
    const { key, server } = account();
    for (let index = 0; index < count; index += 1) {
      const minute = String(index % 60).padStart(2, "0");
      const hour = String(Math.floor(index / 60)).padStart(2, "0");
      server.put(`/cal/pat/family/e${index}.ics`, ics(`e${index}`, [`DTSTART:20300304T${hour}${minute}00Z`, `SUMMARY:Event ${index}`]));
    }
    const read = await caldav.calendarEvents(key, { from: "2030-03-04T00:00", to: "2030-03-05T00:00", timeZone: "UTC" });
    return [read.events.length, read.incomplete ?? false];
  };
  assert.deepEqual(await shown(250), [250, false]);
  assert.deepEqual(await shown(251), [250, true]);
});

test("removing a CalDAV event the server no longer has answers removed", async () => {
  const { key } = account();
  assert.deepEqual(await caldav.deleteCalendarEvent(key, { eventId: `${FAMILY}gone.ics` }), { removed: true });
});
