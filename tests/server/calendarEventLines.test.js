import assert from "node:assert/strict";
import test from "node:test";
import { ACTIONS } from "../../packages/bots/src/server/botActions.js";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// The chat's event line after a calendar change (botActions.js, D-311) names the calendar as its card did, in words
// (the owner, 20 Dec 2026: fewer addresses on screen): "your calendar, which the home shares" for the person's own (bug
// 106: every connected account is the home's), and "the home's Google Calendar Sam connected" for one someone else
// connected, with what tells it apart only when Sam connected two. Google's API is a stand-in; the args are what the card kept (calendarTools.js whoseCalendar).

const EVENT = {
  id: "e1",
  summary: "Lunch",
  start: { dateTime: "2026-11-03T13:00:00Z", timeZone: "UTC" },
  end: { dateTime: "2026-11-03T14:00:00Z" },
  htmlLink: "https://calendar.google.com/e1"
};

/** An action's context with Sam's Google Calendar connected, as an approval card gives it. */
function samsCalendar(context) {
  routeFetch(context, { "": () => [200, EVENT] });
  return {
    integrations: {
      reachableAccounts: async () => [{ id: "4", pluginId: "google-calendar", name: "", label: "sam@example.com", status: "connected" }],
      connections: { accessToken: async () => accessOf("sam") },
      app: () => null
    },
    reach: { userId: 7 },
    call: null,
    env: { APP_ENV: "production" }
  };
}

const SAMS = { account: "Google Calendar: sam@example.com", app: "Google Calendar", mine: false, connectedBy: "Sam" };

test("adding to a calendar someone else connected says whose calendar it went in", async (context) => {
  const line = await ACTIONS.add_calendar_event.run(samsCalendar(context), {
    ...SAMS, title: "Lunch", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "UTC"
  });
  assert.equal(line.body.text, "Added \"Lunch\" to the home's Google Calendar Sam connected");
});

test("changing an event in a calendar someone else connected says whose calendar it's in", async (context) => {
  const line = await ACTIONS.change_calendar_event.run(samsCalendar(context), {
    ...SAMS, eventId: "e1", title: "Lunch", start: "2026-11-03T15:00", timeZone: "UTC", guests: 0, attendees: []
  });
  assert.equal(line.body.text, "Changed \"Lunch\" in the home's Google Calendar Sam connected");
});

test("removing an event from a calendar someone else connected says whose calendar it left", async (context) => {
  const line = await ACTIONS.delete_calendar_event.run(samsCalendar(context), { ...SAMS, eventId: "e1", title: "Lunch", guests: 0 });
  assert.equal(line.body.text, "Removed \"Lunch\" from the home's Google Calendar Sam connected");
});

test("a calendar Sam connected two of says what tells this one apart, and a card kept before by its account's app", async (context) => {
  const apart = await ACTIONS.add_calendar_event.run(samsCalendar(context), {
    ...SAMS, tellApart: "work", title: "Lunch", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "UTC"
  });
  const kept = await ACTIONS.add_calendar_event.run(samsCalendar(context), {
    account: "Google Calendar: sam@example.com", mine: false, connectedBy: "Sam", title: "Lunch", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "UTC"
  });
  assert.deepEqual([apart.body.text, kept.body.text],
    ["Added \"Lunch\" to the home's Google Calendar Sam connected (work)", "Added \"Lunch\" to the home's Google Calendar Sam connected"]);
});

test("a change in the person's own calendar says your calendar, which the home shares", async (context) => {
  const line = await ACTIONS.add_calendar_event.run(samsCalendar(context), {
    account: "Google Calendar: sam@example.com", mine: true, title: "Lunch", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "UTC"
  });
  assert.equal(line.body.text, "Added \"Lunch\" to your calendar, which the home shares");
});
