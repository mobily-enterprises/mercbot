import assert from "node:assert/strict";
import test from "node:test";
import * as ics from "../../packages/bots/src/server/icsApps.js";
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
  assert.deepEqual(await ics.listCalendars(key), [{ id: LINK, name: "Club fixtures", access: "reader" }]);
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
