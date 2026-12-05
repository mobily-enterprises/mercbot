import assert from "node:assert/strict";
import test from "node:test";
import * as ics from "../../packages/bots/src/server/icsApps.js";
import { feedIdOf } from "../../packages/apps/src/server/calendarSync.js";
import { createIcsCredentials, feedLink } from "../../packages/integrations/src/server/icsCredentials.js";

// A calendar feed (ICS, plan item 12): its link (webcal: as https, http refused) checked by reading it; its events read
// whole, as one series to the layer, nothing when it hasn't changed, a feed left empty as its series removed; and
// nothing ever written to it. A stand-in serves the feed, every request kept.

const LINK = "https://club.example/fixtures.ics";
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

test("a feed's events come whole as one series, nothing when unchanged, one gone cancelled by the layer, an empty feed as removed", async () => {
  const { key, state } = served(feed([
    ["home", [`DTSTART:${at(3, 15)}`, `DTEND:${at(3, 17)}`, "SUMMARY:Home match"]],
    ["training", [`DTSTART:${at(-1, 18)}`, `DTEND:${at(-1, 19)}`, "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Training"]]
  ]));
  // Listed by the id made from its link, never the link (its secret); the link itself still reads a feed linked by it before.
  assert.deepEqual(await ics.listCalendars(key), [{ id: feedIdOf(LINK), name: "Club fixtures", access: "reader" }]);
  const first = await ics.calendarChanges(key, { calendarId: LINK });
  assert.deepEqual(first.events.map((event) => event.title), ["Training", "Home match", "Training", "Training"]);
  assert.ok(first.events.every((event) => event.series === LINK && event.id.startsWith(`${LINK}#`) && event.span));
  assert.equal(new Set(first.events.map((event) => event.id)).size, 4);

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
    await assert.rejects(write(key, { calendarId: LINK, eventId: `${LINK}#home`, title: "x", start: "2030-01-01T00:00:00Z" }), /read-only here/u);
  }
  await assert.rejects(ics.calendarChanges(key, { calendarId: "https://evil.example/x.ics" }), /isn't this calendar feed/u);
  assert.deepEqual(asked, []);
  assert.deepEqual(await ics.watchCalendar(), { none: true });
});

test("the bots read a feed's events between two times, in the person's zone", async () => {
  const { key } = served(feed([["final", ["DTSTART:20300706T140000Z", "DTEND:20300706T160000Z", "SUMMARY:Final", "LOCATION:Main pitch"]]]));
  const { events } = await ics.calendarEvents(key, { from: "2030-07-01T00:00", to: "2030-07-31T00:00", timeZone: "Europe/London" });
  assert.deepEqual(events.map((event) => [event.title, event.start, event.calendar, event.location]), [["Final", "2030-07-06T15:00+01:00", "Club fixtures", "Main pitch"]]);
});

// A read cut at its cap says how far it really covers: the layer cancels only what's gone within the span an event
// came with (calendarSync.js `closeSeries`), so an event the cap left out must never look gone.
test("a feed of more events than a read takes says the span it covers ends before the first left out", async () => {
  const events = Array.from({ length: 250 }, (_, index) => [`e${index}`, [`DTSTART:${at(1 + index, 9)}`, `SUMMARY:Match ${index}`]]);
  const { key } = served(feed(events));
  const { events: read } = await ics.calendarChanges(key, { calendarId: LINK });
  assert.equal(read.length, 200);
  const firstLeftOut = Date.parse(`${at(201, 9).replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/u, "$1-$2-$3T$4:$5:$6Z")}`);
  assert.ok(read.every((event) => Date.parse(event.span.to) < firstLeftOut), "the span ends before the 201st event");
  assert.ok(read.every((event) => Date.parse(event.span.to) >= Date.parse(read.at(-1).start)), "and takes in the last one read");
});

test("a repeating event cut at a read's most occurrences says the span it covers ends at the last one read", async () => {
  const { key } = served(feed([["daily", [`DTSTART:${at(1, 9)}`, "RRULE:FREQ=DAILY", "SUMMARY:Standup"]]]));
  const { events: read } = await ics.calendarChanges(key, { calendarId: LINK });
  assert.equal(read.length, 100, "a series' most occurrences");
  const last = Math.max(...read.map((event) => Date.parse(event.start)));
  assert.ok(read.every((event) => Date.parse(event.span.to) <= last + 1), "no day past the last one read is claimed");
});

test("a feed read in an earlier week comes again, unchanged or not, so its repeating events' dates move on", async () => {
  const { key } = served(feed([["daily", [`DTSTART:${at(1, 9)}`, "RRULE:FREQ=DAILY", "SUMMARY:Standup"]]]));
  const first = await ics.calendarChanges(key, { calendarId: LINK });
  assert.equal((await ics.calendarChanges(key, { calendarId: LINK, syncToken: first.syncToken })).events.length, 0, "this week, nothing new");
  const lastWeek = first.syncToken.replace(/^w(\d+)~/u, (_all, week) => `w${Number(week) - 1}~`);
  assert.equal((await ics.calendarChanges(key, { calendarId: LINK, syncToken: lastWeek })).events.length, 100, "the whole series again");
});

// A feed's link is its secret (anyone holding it reads the feed): it never reaches the home's people, in the picker or in
// its events' ids (which the Data tab shows). The calendar's id is made from it instead; a feed linked by its link before
// keeps its ids, so nothing is brought in twice.
test("a feed's calendar and events are named by an id made from its link, never by the link itself", async () => {
  const { key } = served(feed([["a", [`DTSTART:${at(2, 9)}`, "SUMMARY:Match"]]]));
  const [calendar] = await ics.listCalendars(key);
  assert.match(calendar.id, /^feed:[\w-]{22}$/u);
  const changes = await ics.calendarChanges(key, { calendarId: calendar.id });
  const shown = JSON.stringify([calendar, changes.events]);
  assert.doesNotMatch(shown, /club\.example/u, "the link appears nowhere");
  assert.equal(changes.events[0].id, `${calendar.id}#a`);
  const before = await ics.calendarChanges(key, { calendarId: LINK });
  assert.equal(before.events[0].id, `${LINK}#a`, "a feed linked by its link before keeps its events' ids");
  await assert.rejects(ics.calendarChanges(key, { calendarId: "feed:somebodyElsesFeedxx" }), /isn't this calendar feed/u);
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
