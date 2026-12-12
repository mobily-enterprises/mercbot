import assert from "node:assert/strict";
import test from "node:test";
import * as ics from "../../packages/bots/src/server/icsApps.js";
import { feedIdOf } from "../../packages/apps/src/server/calendarSync.js";
import { createIcsCredentials, feedLink } from "../../packages/integrations/src/server/icsCredentials.js";

// A calendar feed (ICS, plan item 12): its link (webcal: as https, http refused) checked by reading it; its events read
// whole, as one series to the layer, nothing when it hasn't changed, a feed left empty as its series removed; and
// nothing ever written to it. A stand-in serves the feed, every request kept.

const LINK = "https://club.example/fixtures.ics";
// Today, which the test holds (`hold`): a feed's repeating dates are worked out from it (a month back to a year ahead),
// and its place is marked with its week, 2970 counted from 1970.
const NOW = Date.UTC(2026, 11, 5, 9);
const SPAN = { from: "2026-11-05T09:00:00.000Z", to: "2027-12-05T09:00:00.000Z" };
const hold = (context) => context.mock.timers.enable({ apis: ["Date"], now: NOW });
const at = (offsetDays, hour) => {
  const day = new Date(Date.now() + offsetDays * 86400000);
  day.setUTCHours(hour, 0, 0, 0);
  return day.toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
};
const feed = (events) => ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Club fixtures",
  ...events.flatMap(([uid, lines]) => ["BEGIN:VEVENT", `UID:${uid}`, ...lines, "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");

function served(text) {
  const asked = [];
  const state = { text };
  const fetch = async (url) => {
    asked.push(String(url));
    return String(url) === LINK ? new Response(state.text, { status: 200 }) : new Response("", { status: 404 });
  };
  return { asked, state, key: { token: "feed", fetch, api: LINK }, fetch };
}

test("a feed's link is https, webcal taken as such; it's kept only once it reads as a calendar, named by it", async () => {
  assert.equal(feedLink(" webcal://club.example/fixtures.ics "), "https://club.example/fixtures.ics");
  for (const typed of ["http://club.example/f.ics", "https://u:p@club.example/f.ics", "fixtures"]) {
    assert.throws(() => feedLink(typed), { code: "integrations_feed_link_invalid" }, typed);
  }
  const { fetch, state } = served(feed([["a", [`DTSTART:${at(2, 9)}`, "SUMMARY:Match"]]]));
  const kind = createIcsCredentials({ fetch });
  const values = kind.normalize({ link: "webcal://club.example/fixtures.ics" });
  assert.deepEqual(await kind.check({ values, access: { token: "feed", fetch } }), { label: "Club fixtures", matched: [], unmatched: [], more: false });
  state.text = "<html>Not here</html>";
  await assert.rejects(kind.check({ values, access: { token: "feed", fetch } }), { code: "integrations_feed_not_calendar" });
  await assert.rejects(kind.check({ values: { link: "https://club.example/gone.ics" }, access: { token: "feed", fetch } }), { code: "integrations_feed_unreadable" });
});

test("a feed's events come whole as one series, nothing when unchanged, one gone cancelled by the layer, an empty feed as removed", async (context) => {
  hold(context);
  const { key, state } = served(feed([
    ["home", [`DTSTART:${at(3, 15)}`, `DTEND:${at(3, 17)}`, "SUMMARY:Home match"]],
    ["training", [`DTSTART:${at(-1, 18)}`, `DTEND:${at(-1, 19)}`, "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Training"]]
  ]));
  // Listed by the id made from its link, never the link (its secret); the link itself still reads a feed linked by it before.
  assert.deepEqual(await ics.listCalendars(key), [{ id: feedIdOf(LINK), name: "Club fixtures", access: "reader" }]);
  const first = await ics.calendarChanges(key, { calendarId: LINK });
  assert.deepEqual(first.events.map((event) => [event.id, event.title, event.start, event.series, event.span]), [
    [`${LINK}#training#2026-12-04T18:00:00Z`, "Training", "2026-12-04T18:00:00.000Z", LINK, SPAN],
    [`${LINK}#home`, "Home match", "2026-12-08T15:00:00.000Z", LINK, SPAN],
    [`${LINK}#training#2026-12-11T18:00:00Z`, "Training", "2026-12-11T18:00:00.000Z", LINK, SPAN],
    [`${LINK}#training#2026-12-18T18:00:00Z`, "Training", "2026-12-18T18:00:00.000Z", LINK, SPAN]
  ]);

  // Unchanged: nothing read in. Changed: every event again, the unchanged ones with the same version.
  assert.deepEqual((await ics.calendarChanges(key, { calendarId: LINK, syncToken: first.syncToken })).events, []);
  state.text = state.text.replace("SUMMARY:Home match", "SUMMARY:Home match (moved)");
  const changed = await ics.calendarChanges(key, { calendarId: LINK, syncToken: first.syncToken });
  const version = (events, title) => events.find((event) => event.title.startsWith(title)).etag;
  assert.notEqual(version(changed.events, "Home match"), version(first.events, "Home match"));
  assert.equal(version(changed.events, "Training"), version(first.events, "Training"));

  state.text = feed([]);
  assert.deepEqual((await ics.calendarChanges(key, { calendarId: LINK, syncToken: changed.syncToken })).events.map((event) => [event.id, event.cancelled, event.series]), [[LINK, true, LINK]]);
});

test("nothing is ever written to a feed, and an address that isn't the feed's is refused", async () => {
  const { key, asked } = served(feed([]));
  for (const write of [ics.addCalendarEvent, ics.changeCalendarEvent, ics.deleteCalendarEvent, ics.answerInvitation]) {
    await assert.rejects(write(key, { calendarId: LINK, eventId: `${LINK}#home`, title: "x", start: "2030-01-01T00:00:00Z" }), {
      message: "A calendar feed is read-only here: it changes where it's published."
    }, write.name);
  }
  await assert.rejects(ics.calendarChanges(key, { calendarId: "https://evil.example/x.ics" }), {
    message: "That isn't this calendar feed: list its calendars, and use the id they give."
  });
  assert.deepEqual(asked, []);
  assert.deepEqual(await ics.watchCalendar(), { none: true });
});

test("the bots read a feed's events between two times, in the person's zone", async () => {
  const { key } = served(feed([["final", ["DTSTART:20300706T140000Z", "DTEND:20300706T160000Z", "SUMMARY:Final", "LOCATION:Main pitch"]]]));
  const { events } = await ics.calendarEvents(key, { from: "2030-07-01T00:00", to: "2030-07-31T00:00", timeZone: "Europe/London" });
  assert.deepEqual(events.map((event) => [event.title, event.start, event.calendar, event.location, event.repeats]), [["Final", "2030-07-06T15:00+01:00", "Club fixtures", "Main pitch", undefined]],
    "an event that doesn't repeat doesn't say it does");
});

// A read cut at its cap says how far it really covers: the layer cancels only what's gone within the span an event
// came with (calendarSync.js `closeSeries`), so an event the cap left out must never look gone.
test("a feed of more events than a read takes says the span it covers ends before the first left out", async (context) => {
  hold(context);
  const events = Array.from({ length: 250 }, (_, index) => [`e${index}`, [`DTSTART:${at(1 + index, 9)}`, `SUMMARY:Match ${index}`]]);
  const { key } = served(feed(events));
  const { events: read } = await ics.calendarChanges(key, { calendarId: LINK });
  assert.deepEqual([read.length, read[0].start, read.at(-1).start], [200, "2026-12-06T09:00:00.000Z", "2027-06-23T09:00:00.000Z"]);
  // The 201st, left out, starts 2027-06-24 at 09:00: the span every event read says it covers ends just before it.
  assert.deepEqual([...new Set(read.map((event) => JSON.stringify(event.span)))], [JSON.stringify({ from: SPAN.from, to: "2027-06-24T08:59:59.999Z" })]);
});

test("a repeating event cut at a read's most occurrences says the span it covers ends at the last one read", async (context) => {
  hold(context);
  const { key } = served(feed([["daily", [`DTSTART:${at(1, 9)}`, "RRULE:FREQ=DAILY", "SUMMARY:Standup"]]]));
  const { events: read } = await ics.calendarChanges(key, { calendarId: LINK });
  assert.deepEqual([read.length, read.at(-1).start], [100, "2027-03-15T09:00:00.000Z"], "a series' most occurrences");
  assert.deepEqual([...new Set(read.map((event) => JSON.stringify(event.span)))], [JSON.stringify({ from: SPAN.from, to: "2027-03-15T09:00:00.000Z" })],
    "no day past the last one read is claimed");
});

test("a feed read in an earlier week comes again, unchanged or not, so its repeating events' dates move on", async (context) => {
  hold(context);
  const { key } = served(feed([["daily", ["DTSTART:20260101T090000Z", "RRULE:FREQ=DAILY", "SUMMARY:Standup"]]]));
  const first = await ics.calendarChanges(key, { calendarId: LINK });
  assert.equal(first.events[0].start, "2026-11-05T09:00:00.000Z", "from a month back");
  assert.match(first.syncToken, /^w2970~[\w-]{22}$/u, "this week's, with the feed's version");
  assert.deepEqual(await ics.calendarChanges(key, { calendarId: LINK, syncToken: first.syncToken }), { expired: false, events: [], nextPageToken: "", syncToken: first.syncToken }, "this week, nothing new");
  const lastWeek = first.syncToken.replace("w2970~", "w2969~");
  assert.equal((await ics.calendarChanges(key, { calendarId: LINK, syncToken: lastWeek })).events.length, 100, "the whole series again");
  // A week on, the same feed comes again whole, its dates from the new day on.
  context.mock.timers.setTime(NOW + 7 * 86400000);
  const later = await ics.calendarChanges(key, { calendarId: LINK, syncToken: first.syncToken });
  assert.deepEqual([later.events.length, later.events[0].start, later.syncToken], [100, "2026-11-12T09:00:00.000Z", first.syncToken.replace("w2970~", "w2971~")]);
});

// A feed's link is its secret (anyone holding it reads the feed): it never reaches the home's people, in the picker or in
// its events' ids (which the Data tab shows). The calendar's id is made from it instead; a feed linked by its link before
// keeps its ids, so nothing is brought in twice.
test("a feed's calendar and events are named by an id made from its link, never by the link itself", async (context) => {
  hold(context);
  const { key } = served(feed([["a", [`DTSTART:${at(2, 9)}`, "SUMMARY:Match"]]]));
  const [calendar] = await ics.listCalendars(key);
  assert.equal(calendar.id, "feed:bUbfU5QGz7sWoQ5nUjgzt_", "the first 22 characters of its link's SHA-256, in base64url");
  const changes = await ics.calendarChanges(key, { calendarId: calendar.id });
  const shown = JSON.stringify([calendar, changes.events]);
  assert.doesNotMatch(shown, /club\.example/u, "the link appears nowhere");
  assert.equal(changes.events[0].id, `${calendar.id}#a`);
  const before = await ics.calendarChanges(key, { calendarId: LINK });
  assert.equal(before.events[0].id, `${LINK}#a`, "a feed linked by its link before keeps its events' ids");
  await assert.rejects(ics.calendarChanges(key, { calendarId: "feed:somebodyElsesFeedxx" }), {
    message: "That isn't this calendar feed: list its calendars, and use the id they give."
  });
});

// The bots' read of a feed cut at its most events, or a series in it at its most dates, says the list ends early, so the
// bot never calls the days past where it stopped free.
test("the bots' read of a feed cut at its most says the list ends early", async () => {
  const { key } = served(feed([["daily", ["DTSTART:20300301T090000Z", "DTEND:20300301T091500Z", "RRULE:FREQ=DAILY", "SUMMARY:Standup"]]]));
  const long = await ics.calendarEvents(key, { from: "2030-03-01T00:00", to: "2030-09-01T00:00", timeZone: "UTC" });
  assert.deepEqual([long.events.length, long.incomplete], [100, true]);
  const week = await ics.calendarEvents(key, { from: "2030-03-01T00:00", to: "2030-03-08T00:00", timeZone: "UTC" });
  assert.deepEqual([week.events.length, week.incomplete], [7, undefined]);
});

test("an old repeating event in a feed still shows its dates now", async () => {
  const { key } = served(feed([["d", ["DTSTART:20050301T090000Z", "DTEND:20050301T091500Z", "RRULE:FREQ=DAILY", "SUMMARY:Pills"]]]));
  const { events } = await ics.calendarEvents(key, { from: "2030-03-01T00:00", to: "2030-03-04T00:00", timeZone: "UTC" });
  assert.deepEqual(events.map((event) => event.start), ["2030-03-01T09:00+00:00", "2030-03-02T09:00+00:00", "2030-03-03T09:00+00:00"]);
});

/** A feed whose link answers with redirects: `hops` maps an address to [status, location], the last to the feed. */
function redirecting(hops, text) {
  const asked = [];
  const fetch = async (url) => {
    asked.push(String(url));
    const hop = hops[String(url)];
    if (hop) return new Response("", { status: hop[0], headers: { location: hop[1] } });
    return String(url) === "https://cdn.example/club.ics" ? new Response(text, { status: 200 }) : new Response("", { status: 404 });
  };
  return { asked, key: { token: "feed", fetch, api: LINK } };
}

// A published feed often answers from another address (a 301 or 302): up to three are followed, each an https address
// asked through the account's own fetch (public addresses only), never a plain http one (2026-12-05).
test("a feed's link that redirects is followed up to three times, https only", async () => {
  const text = feed([["final", ["DTSTART:20300706T140000Z", "DTEND:20300706T160000Z", "SUMMARY:Final"]]]);
  const three = redirecting({ [LINK]: [301, "https://club.example/b.ics"], "https://club.example/b.ics": [302, "/c.ics"], "https://club.example/c.ics": [307, "https://cdn.example/club.ics"] }, text);
  const { events } = await ics.calendarEvents(three.key, { from: "2030-07-01T00:00", to: "2030-07-31T00:00", timeZone: "UTC" });
  assert.deepEqual(events.map((event) => event.title), ["Final"]);
  assert.deepEqual(three.asked, [LINK, "https://club.example/b.ics", "https://club.example/c.ics", "https://cdn.example/club.ics"]);

  const four = redirecting({ [LINK]: [301, "https://club.example/b.ics"], "https://club.example/b.ics": [302, "https://club.example/c.ics"],
    "https://club.example/c.ics": [302, "https://club.example/d.ics"], "https://club.example/d.ics": [302, "https://cdn.example/club.ics"] }, text);
  await assert.rejects(ics.listCalendars(four.key), { message: "The calendar feed's link sends Mercbot on more than 3 times: check the link where it's published." });
  assert.equal(four.asked.length, 4, "the fourth address isn't asked");

  const plain = redirecting({ [LINK]: [302, "http://cdn.example/club.ics"] }, text);
  await assert.rejects(ics.listCalendars(plain.key), { message: "The calendar feed's link sends Mercbot to an address that isn't https, so it isn't followed: check the link where it's published." });
  assert.deepEqual(plain.asked, [LINK]);
});

test("the bots read one of a feed's events, and a repeating one's dates between two times, by the ids the feed's read gave", async (context) => {
  hold(context);
  const { key } = served(feed([["training", ["DTSTART:20261207T180000Z", "DTEND:20261207T190000Z", "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Training"]]]));
  const [calendar] = await ics.listCalendars(key);
  const series = `${calendar.id}#training`;
  const { events } = await ics.eventOccurrences(key, { eventId: series, from: "2026-12-10T00:00", to: "2026-12-31T00:00", timeZone: "Europe/London" });
  assert.deepEqual(events.map((event) => [event.id, event.start, event.repeats]), [
    [`${series}#2026-12-14T18:00:00Z`, "2026-12-14T18:00+00:00", series],
    [`${series}#2026-12-21T18:00:00Z`, "2026-12-21T18:00+00:00", series]
  ]);
  const one = await ics.getCalendarEvent(key, { eventId: `${series}#2026-12-14T18:00:00Z`, timeZone: "Europe/London" });
  assert.deepEqual([one.title, one.start, one.end, one.calendar], ["Training", "2026-12-14T18:00+00:00", "2026-12-14T19:00+00:00", "Club fixtures"]);
  await assert.rejects(ics.getCalendarEvent(key, { eventId: `${calendar.id}#gone` }), { message: "That event isn't in the calendar feed any more." });
});

test("a repeating event's dates are read from its own series, never cut by the rest of a feed of more events than a read takes", async () => {
  // 250 one-off matches in March 2030's first fortnight, then two Mondays of training after them.
  const matches = Array.from({ length: 250 }, (_, index) => [`m${index}`, [`DTSTART:${new Date(Date.UTC(2030, 2, 1, 0) + index * 3600000).toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z")}`, `SUMMARY:Match ${index}`]]);
  const { key } = served(feed([...matches, ["training", ["DTSTART:20300318T180000Z", "DTEND:20300318T190000Z", "RRULE:FREQ=WEEKLY;COUNT=2", "SUMMARY:Training"]]]));
  const [calendar] = await ics.listCalendars(key);
  const series = `${calendar.id}#training`;
  const read = await ics.eventOccurrences(key, { eventId: series, from: "2030-03-01T00:00", to: "2030-03-31T00:00", timeZone: "UTC" });
  assert.deepEqual([read.events.map((event) => event.id), read.incomplete], [[`${series}#2030-03-18T18:00:00Z`, `${series}#2030-03-25T18:00:00Z`], undefined]);
});

test("a feed whose link fails, or no longer gives a calendar, says so in words", async () => {
  const { key, state } = served("<html>Moved</html>");
  await assert.rejects(ics.listCalendars(key), { message: "The calendar feed's link no longer gives a calendar." });
  await assert.rejects(ics.listCalendars({ ...key, api: "https://club.example/gone.ics" }), {
    message: "The calendar feed's link gives nothing any more (it answered 404): it may have changed where it's published."
  });
  state.text = feed([]);
  assert.deepEqual(await ics.listCalendars(key), [{ id: feedIdOf(LINK), name: "Club fixtures", access: "reader" }]);
});

// What a feed that fails says (quality pass, 2026-12-06): in words a bot passes on and a person acts on (the calendar
// layer shows them as the calendar's problem), never fetch's own, and never "its link may have changed" for a publisher
// whose server is having trouble.
test("a feed that's down, refused, too big or unreachable says which, in words", async (context) => {
  context.mock.method(console, "warn", () => {});
  const answering = (answer) => ({ token: "feed", api: LINK, fetch: async () => (answer instanceof Error ? Promise.reject(answer) : answer()) });
  await assert.rejects(ics.listCalendars(answering(() => new Response("", { status: 503 }))), {
    message: "The calendar feed had a problem just now. Try again in a few minutes.", status: 503
  });
  await assert.rejects(ics.listCalendars(answering(() => new Response("", { status: 403 }))), {
    message: "The calendar feed's link is no longer open to Mercbot (it answered 403): its publisher may have made it private, or changed it."
  });
  await assert.rejects(ics.listCalendars(answering(Object.assign(new Error("getaddrinfo ENOTFOUND club.example"), { code: "ENOTFOUND" }))), {
    message: "The calendar feed couldn't be reached just now, so nothing was done. Say so plainly; it's worth trying again in a few minutes, not over and over now."
  });
  const tooBig = () => new Response(new ReadableStream({ start: (stream) => stream.error(new Error("club.example sent more than 8 MB in one answer")) }), { status: 200 });
  await assert.rejects(ics.listCalendars(answering(tooBig)), { message: "The calendar feed is over 8 MB, more than Mercbot reads of one: it can't be read here." });
});

test("the bots' read of a feed's day takes that day's all-day events in the person's zone, and a floating time as theirs", async () => {
  const { key } = served(feed([
    ["d4", ["DTSTART;VALUE=DATE:20301204", "DTEND;VALUE=DATE:20301205", "SUMMARY:Fourth"]],
    ["d5", ["DTSTART;VALUE=DATE:20301205", "DTEND;VALUE=DATE:20301206", "SUMMARY:Fifth"]],
    ["d6", ["DTSTART;VALUE=DATE:20301206", "DTEND;VALUE=DATE:20301207", "SUMMARY:Sixth"]],
    ["f", ["DTSTART:20301205T090000", "DTEND:20301205T100000", "SUMMARY:Floating"]]
  ]));
  for (const [timeZone, offset] of [["Australia/Perth", "+08:00"], ["America/New_York", "-05:00"]]) {
    const { events } = await ics.calendarEvents(key, { from: "2030-12-05T00:00", to: "2030-12-06T00:00", timeZone });
    assert.deepEqual(events.map((event) => [event.title, event.start, event.end]), [
      ["Fifth", "2030-12-05", "2030-12-06"],
      ["Floating", `2030-12-05T09:00${offset}`, `2030-12-05T10:00${offset}`]
    ], timeZone);
  }
});

test("one of a feed's events is read by its id wherever it falls; a date of a repeating one far off says so", async (context) => {
  hold(context);
  const { key } = served(feed([
    ["fair", ["DTSTART:20260601T090000Z", "DTEND:20260601T170000Z", "SUMMARY:Summer fair"]],
    ["fete 2026@club.example", ["DTSTART:20261210T090000Z", "DTEND:20261210T120000Z", "SUMMARY:Fete"]],
    ["old", ["DTSTART:20250105T180000Z", "DTEND:20250105T190000Z", "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Old class"]]
  ]));
  const [calendar] = await ics.listCalendars(key);
  const fair = await ics.getCalendarEvent(key, { eventId: `${calendar.id}#fair`, timeZone: "Europe/London" });
  assert.deepEqual([fair.id, fair.title, fair.start, fair.end], [`${calendar.id}#fair`, "Summer fair", "2026-06-01T10:00+01:00", "2026-06-01T18:00+01:00"]);
  // A UID that isn't a plain word comes in its id encoded, as the feed's read gave it, and reads back by it.
  const { events } = await ics.calendarEvents(key, { from: "2026-12-10T00:00", to: "2026-12-11T00:00", timeZone: "UTC" });
  assert.deepEqual(events.map((event) => event.id), [`${calendar.id}#fete%202026%40club.example`]);
  assert.equal((await ics.getCalendarEvent(key, { eventId: events[0].id })).title, "Fete");
  await assert.rejects(ics.getCalendarEvent(key, { eventId: `${calendar.id}#old` }), {
    message: "That repeating event has no dates between a month ago and a year ahead: see it where the feed is published."
  });
  await assert.rejects(ics.getCalendarEvent(key, { eventId: `${calendar.id}#old#2025-01-12T18:00:00Z` }), {
    message: "That isn't one of its dates between a month ago and a year ahead: list the event's dates, and use the ids they give."
  });
});

test("a feed event with no start, or a start written wrongly, is left out, never the feed with it", async (context) => {
  hold(context);
  const { key } = served(feed([
    ["final", ["DTSTART:20261207T140000Z", "DTEND:20261207T160000Z", "SUMMARY:Final"]],
    ["nostart", ["SUMMARY:No start"]],
    ["wrong", ["DTSTART:2026-12-08 two pm", "SUMMARY:Wrong start"]]
  ]));
  const [calendar] = await ics.listCalendars(key);
  const changes = await ics.calendarChanges(key, { calendarId: calendar.id });
  assert.deepEqual(changes.events.map((event) => [event.title, event.start]), [["Final", "2026-12-07T14:00:00.000Z"]]);
  const { events } = await ics.calendarEvents(key, { from: "2026-12-05T00:00", to: "2026-12-12T00:00", timeZone: "UTC" });
  assert.deepEqual(events.map((event) => event.title), ["Final"]);
  await assert.rejects(ics.listCalendars(served("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nthis is not a line\r\nEND:VCALENDAR\r\n").key), {
    message: "The calendar feed is written in a way Mercbot can't read: its publisher would fix it where it's published."
  });
});

test("the bots' search of a feed keeps the events whose title, notes or place hold the words, and says it searched", async () => {
  const { key } = served(feed([
    ["final", ["DTSTART:20300706T140000Z", "DTEND:20300706T160000Z", "SUMMARY:Cup final"]],
    ["social", ["DTSTART:20300707T180000Z", "DTEND:20300707T200000Z", "SUMMARY:Social", "DESCRIPTION:After the CUP presentation"]],
    ["away", ["DTSTART:20300708T140000Z", "DTEND:20300708T160000Z", "SUMMARY:Away match", "LOCATION:Cupar Road"]],
    ["training", ["DTSTART:20300709T180000Z", "DTEND:20300709T190000Z", "SUMMARY:Training"]]
  ]));
  const found = await ics.calendarEvents(key, { from: "2030-07-01T00:00", to: "2030-07-31T00:00", timeZone: "UTC", q: "cup" });
  assert.deepEqual([found.events.map((event) => event.title), found.searched], [["Cup final", "Social", "Away match"], true]);
});

const answering = (answer) => ({ token: "feed", api: LINK, fetch: async () => (answer instanceof Error ? Promise.reject(answer) : answer()) });

test("a feed that answers with another refusal names the status it answered", async () => {
  await assert.rejects(ics.listCalendars(answering(() => new Response("", { status: 400 }))), {
    message: "The calendar feed didn't give its calendar (it answered 400): check the link where it's published.", status: 400
  });
});

test("a feed whose link now leads into a private network says so in words", async (context) => {
  context.mock.method(console, "warn", () => {});
  await assert.rejects(ics.listCalendars(answering(Object.assign(new Error("club.example is a private network address"), { code: "PRIVATE_ADDRESS" }))), {
    message: "The calendar feed's link now leads into a private network, so Mercbot doesn't reach it."
  });
});

test("a feed refused in Mercbot's own words (a plain http address) passes those words on", async (context) => {
  context.mock.method(console, "warn", () => {});
  const words = "club.example named a plain http address, so Mercbot sends it nothing: the server must use https.";
  const refused = await ics.listCalendars(answering(Object.assign(new Error(words), { code: "integrations_dav_not_https" }))).catch((error) => error);
  assert.deepEqual([refused.constructor.name, refused.message], ["ConnectedAppError", words]);
});
