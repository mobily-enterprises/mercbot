import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf } from "../support/appKey.mjs";

// The calendar tools' own checks (calendarTools.js), made before any calendar is asked or anything is done: the person's
// time zone, the parts each calendar_info action needs, and an invitation the person sent themselves; and a sync call's
// time zone handed on to the provider, which reads a feed's floating times in it. Google's API is a stand-in.

// Bot 3's turn for person 7 in its private chat 5 of home 1, its seat there 11.
const SEAT = Object.freeze({ id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } });

/** Google's stand-in: each request answered by the first route whose part its "METHOD address" holds, every one kept. */
function fakeApps(context, routes) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const asked = `${init.method || "GET"} ${url}`;
    calls.push(asked);
    const match = Object.entries(routes).find(([part]) => asked.includes(part));
    const [status, body] = match ? match[1] : [404, { error: { message: "not found" } }];
    return new Response(JSON.stringify(body), { status });
  };
  context.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

/** A turn's tools with one `plugin` account, pat@example.com, connected, whose key `accessToken` hands over. */
function toolsWith(plugin, accessToken = async () => accessOf("k")) {
  const integrations = {
    reachableAccounts: async (_options, { pluginIds = [] } = {}) =>
      (pluginIds.includes(plugin) ? [{ id: "1", pluginId: plugin, name: "", label: "pat@example.com", status: "connected", userId: "7" }] : []),
    connections: { accessToken }
  };
  return buildTools(turnDoubles({ approvals: { decide: async () => "allow" }, computer: null, integrations, seat: SEAT })).tools;
}

const PERTH_CALENDAR = [200, { items: [{ id: "primary", summary: "Pat", primary: true, timeZone: "Australia/Perth" }] }];
/** The requests that read events or change them: anything but the list of calendars. */
const eventCalls = (calls) => calls.filter((call) => !call.includes("/calendarList"));

test("a read with no time zone given, and none on the person's calendar, asks for theirs and reads nothing", async (context) => {
  const calls = fakeApps(context, { "/calendarList": [200, { items: [{ id: "primary", summary: "Pat", primary: true }] }] });
  const tools = toolsWith("google-calendar");
  assert.deepEqual(await tools.calendarEvents.execute({ from: "2026-11-04T00:00", to: "2026-11-05T00:00" }), {
    error: "Give the person's time zone in timezone: its IANA name from the Current state note, e.g. Australia/Perth."
  });
  assert.deepEqual(eventCalls(calls), []);
});

test("an action that needs no time zone, given one that isn't, is refused in words before any calendar is asked", async (context) => {
  const calls = fakeApps(context, { "/calendarList": PERTH_CALENDAR });
  const tools = toolsWith("google-calendar");
  assert.deepEqual(await tools.calendarInfo.execute({ action: "calendars", timezone: "Perth" }), {
    error: "\"Perth\" isn't a time zone: give its IANA name, e.g. Australia/Perth."
  });
  assert.deepEqual(calls, []);
});

test("calendar_info refuses an action missing what it needs, in words, and reads no event", async (context) => {
  const calls = fakeApps(context, { "/calendarList": PERTH_CALENDAR });
  const tools = toolsWith("google-calendar");
  const info = (input) => tools.calendarInfo.execute({ timezone: "Australia/Perth", ...input });
  for (const action of ["occurrences", "availability", "search"]) {
    assert.deepEqual(await info({ action, from: "2026-11-04T00:00", eventId: "e1", words: "dentist" }), { error: "Give from and to." }, action);
  }
  assert.deepEqual(await info({ action: "event" }), { error: "Give the eventId." });
  assert.deepEqual(await info({ action: "occurrences", from: "2026-11-04T00:00", to: "2026-11-05T00:00" }), { error: "Give the eventId." });
  assert.deepEqual(await info({ action: "search", from: "2026-11-04T00:00", to: "2026-11-05T00:00", words: "   " }), { error: "Give the words to look for." });
  assert.deepEqual(eventCalls(calls), []);
});

test("an event the person organised themselves has no invitation to answer, and nothing is sent", async (context) => {
  const calls = fakeApps(context, {
    "GET https://www.googleapis.com/calendar/v3/calendars/primary/events/e1": [200, {
      id: "e1", summary: "Team lunch", start: { dateTime: "2026-11-04T13:00:00+08:00" }, end: { dateTime: "2026-11-04T14:00:00+08:00" },
      organizer: { email: "pat@example.com", self: true }, attendees: [{ email: "pat@example.com", self: true, responseStatus: "accepted" }, { email: "kim@example.com" }]
    }],
    "/calendarList": PERTH_CALENDAR
  });
  const tools = toolsWith("google-calendar");
  assert.deepEqual(await tools.answerInvitation.execute({ eventId: "e1", answer: "decline", timezone: "Australia/Perth" }), {
    error: "The person organised this event themselves, so there's no invitation to answer."
  });
  assert.deepEqual(calls.filter((call) => !call.startsWith("GET")), []);
});

// A sync call needs no time zone, but one given is the provider's: a feed's floating time ("9am", no zone of its own)
// is read in it (2026-12-06).
test("calendar_info's changes hand the time zone given to the provider, which reads a feed's floating times in it", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 5, 9) });
  const LINK = "https://club.example/fixtures.ics";
  const text = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:a", "DTSTART:20261210T090000", "DTEND:20261210T100000", "SUMMARY:Match", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const fetch = async (url) => (String(url) === LINK ? new Response(text, { status: 200 }) : new Response("", { status: 404 }));
  const tools = toolsWith("ics-feed", async () => ({ accessToken: "feed", fetch, api: LINK }));
  const read = await tools.calendarInfo.execute({ action: "changes", calendarId: LINK, timezone: "Australia/Perth" });
  assert.deepEqual(read.events.map((event) => [event.start, event.end]), [["2026-12-10T01:00:00.000Z", "2026-12-10T02:00:00.000Z"]], "9am Perth time");
});
