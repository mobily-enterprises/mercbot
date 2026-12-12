import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf } from "../support/appKey.mjs";
import { installFetch, routeFetch } from "../support/routeFetch.mjs";

// The calendar tools' own checks (calendarTools.js), made before any calendar is asked or anything is done: the person's
// time zone, the parts each calendar_info action needs, and an invitation the person sent themselves; and a sync call's
// time zone handed on to the provider, which reads a feed's floating times in it. Google's API is a stand-in.

// Bot 3's turn for person 7 in its private chat 5 of home 1, its seat there 11.
const SEAT = Object.freeze({ id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } });

/**
 * Google's stand-in: each request answered by the first "METHOD part" or "part" route it matches, every one kept as
 * "METHOD address".
 */
const fakeApps = (context, routes) => routeFetch(context, routes, { record: ({ method, url }) => `${method} ${url}` });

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

// The person's time zone for every calendar (2026-12-12): their own Google calendar's (the account at their sign-in's
// address, or one they connected), else the home's first connected Google calendar's, each only when its primary
// calendar has a real zone; otherwise the one the bot gives. Another person's calendar further down the list never
// sets it, and the lookup reads at most those two accounts however many the home connected.

/** Google accounts by token: [token, label, who connected it, its primary calendar's zone (none: no zone set)]. */
function googleAccounts(context, accounts) {
  const calls = [];
  const answer = async (url, init = {}) => {
    const token = String(init.headers?.authorization || "").replace("Bearer ", "");
    const address = String(url);
    calls.push([token, address.includes("/calendarList") ? "calendarList" : "events", address]);
    if (address.includes("/calendarList")) {
      const zone = accounts.find(([id]) => id === token)?.[3];
      return Response.json({ items: [{ id: "primary", summary: token, primary: true, ...(zone ? { timeZone: zone } : {}) }] });
    }
    return Response.json({ items: [] });
  };
  // A second home's accounts in the same test answer through the one stand-in, which node:test takes away at its end.
  installFetch(context, answer);
  const keysAsked = [];
  const integrations = {
    reachableAccounts: async (_options, { pluginIds = [] } = {}) => (pluginIds.includes("google-calendar")
      ? accounts.map(([id, label, userId]) => ({ id, pluginId: "google-calendar", name: "", label, status: "connected", userId }))
      : []),
    connections: { accessToken: async (id) => (keysAsked.push(id), accessOf(id)) }
  };
  // Person 7 signed in as pat@example.com; the call is theirs.
  const tools = buildTools(turnDoubles({
    approvals: { decide: async () => "allow" },
    computer: null,
    integrations,
    profiles: { findById: async (id) => (String(id) === "7" ? { email: "pat@example.com" } : null) },
    call: { context: { actor: { id: "7" } } },
    seat: SEAT
  })).tools;
  return { tools, calls, keysAsked };
}

const WEEK = Object.freeze({ from: "2026-11-02T00:00", to: "2026-11-09T00:00" });
/** The zone a calendar_events read of `account` (one whose own calendar is on UTC) was read and said in. */
const zoneOfRead = async (tools, account, timezone) => {
  const read = await tools.calendarEvents.execute({ ...WEEK, account, ...(timezone ? { timezone } : {}) });
  return read.error ?? read.calendars.map((calendar) => [calendar.timeZone, calendar.sayTimesAs]);
};

test("the person's own Google calendar, at their sign-in's address, sets the zone, though another's was connected first", async (context) => {
  const { tools } = googleAccounts(context, [
    ["k1", "kim@example.com", "8", "Europe/London"],
    ["k2", "pat@example.com", "8", "Australia/Perth"],
    ["k3", "team@example.com", "8", "UTC"]
  ]);
  assert.deepEqual(await zoneOfRead(tools, "team@example.com", "Asia/Tokyo"), [["Australia/Perth", "Perth time"]]);
});

test("a Google calendar the person connected themselves is their own too, and sets the zone", async (context) => {
  const { tools } = googleAccounts(context, [
    ["k1", "kim@example.com", "8", "Europe/London"],
    ["k2", "pat.home@example.com", "7", "Australia/Perth"],
    ["k3", "team@example.com", "8", "UTC"]
  ]);
  assert.deepEqual(await zoneOfRead(tools, "team@example.com", "Asia/Tokyo"), [["Australia/Perth", "Perth time"]]);
});

test("with no Google calendar of their own, the home's first connected one sets the zone, never a later one", async (context) => {
  const { tools } = googleAccounts(context, [
    ["k1", "kim@example.com", "8", "Europe/London"],
    ["k2", "team@example.com", "8", "UTC"],
    ["k3", "sam@example.com", "9", "Asia/Tokyo"]
  ]);
  assert.deepEqual(await zoneOfRead(tools, "team@example.com", "Australia/Perth"), [["Europe/London", "London time"]]);
});

test("their own calendar on UTC gives way to the home's first connected one", async (context) => {
  const { tools } = googleAccounts(context, [
    ["k1", "kim@example.com", "8", "Europe/London"],
    ["k2", "pat@example.com", "8", "UTC"],
    ["k3", "sam@example.com", "9", "Asia/Tokyo"]
  ]);
  assert.deepEqual(await zoneOfRead(tools, "pat@example.com", "Australia/Perth"), [["Europe/London", "London time"]]);
});

test("the home's first calendar on UTC, and none of their own, gives way to the zone the bot gives, not a later account's", async (context) => {
  const { tools } = googleAccounts(context, [
    ["k1", "kim@example.com", "8", "UTC"],
    ["k2", "sam@example.com", "9", "Asia/Tokyo"]
  ]);
  assert.deepEqual(await zoneOfRead(tools, "kim@example.com", "Australia/Perth"), [["Australia/Perth", "Perth time"]]);
  assert.deepEqual(await zoneOfRead(tools, "kim@example.com"), "Give the person's time zone in timezone: its IANA name from the Current state note, e.g. Australia/Perth.");
});

test("finding the zone reads two accounts' calendars and asks for two keys, with 3 Google accounts connected or 8", async (context) => {
  const counts = [];
  for (const size of [3, 8]) {
    // The home's first on London time, the rest on UTC; the person's own, connected last, too.
    const accounts = Array.from({ length: size }, (_, index) => [`k${index + 1}`, `person${index + 1}@example.com`, "8", index ? "UTC" : "Europe/London"]);
    accounts[size - 1] = [`k${size}`, "pat@example.com", "7", "UTC"];
    const { tools, calls, keysAsked } = googleAccounts(context, accounts);
    assert.deepEqual(await zoneOfRead(tools, "person2@example.com"), [["Europe/London", "London time"]]);
    counts.push([calls.filter(([, kind]) => kind === "calendarList").map(([token]) => token), keysAsked]);
  }
  // The person's own (connected last), the home's first, then the account read.
  assert.deepEqual(counts, [[["k3", "k1", "k2"], ["k3", "k1", "k2"]], [["k8", "k1", "k2"], ["k8", "k1", "k2"]]]);
});
