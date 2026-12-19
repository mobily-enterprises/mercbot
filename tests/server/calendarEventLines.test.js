import assert from "node:assert/strict";
import test from "node:test";
import { ACTIONS } from "../../packages/bots/src/server/botActions.js";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// The chat's event line after a calendar change (botActions.js, D-311) names the calendar as its card did: "your
// calendar" for the person's own, and a calendar someone else in the home connected by its account and who connected
// it. Google's API is a stand-in; the args are what the card kept (calendarTools.js whoseCalendar).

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

const SAMS = { account: "Google Calendar: sam@example.com", mine: false, connectedBy: "Sam" };

test("adding to a calendar someone else connected says whose calendar it went in", async (context) => {
  const line = await ACTIONS.add_calendar_event.run(samsCalendar(context), {
    ...SAMS, title: "Lunch", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "UTC"
  });
  assert.equal(line.body.text, "Added \"Lunch\" to Google Calendar: sam@example.com (connected by Sam)");
});

test("changing an event in a calendar someone else connected says whose calendar it's in", async (context) => {
  const line = await ACTIONS.change_calendar_event.run(samsCalendar(context), {
    ...SAMS, eventId: "e1", title: "Lunch", start: "2026-11-03T15:00", timeZone: "UTC", guests: 0, attendees: []
  });
  assert.equal(line.body.text, "Changed \"Lunch\" in Google Calendar: sam@example.com (connected by Sam)");
});

test("removing an event from a calendar someone else connected says whose calendar it left", async (context) => {
  const line = await ACTIONS.delete_calendar_event.run(samsCalendar(context), { ...SAMS, eventId: "e1", title: "Lunch", guests: 0 });
  assert.equal(line.body.text, "Removed \"Lunch\" from Google Calendar: sam@example.com (connected by Sam)");
});

test("a change in the person's own calendar still says your calendar", async (context) => {
  const line = await ACTIONS.add_calendar_event.run(samsCalendar(context), {
    account: "Google Calendar: sam@example.com", mine: true, title: "Lunch", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "UTC"
  });
  assert.equal(line.body.text, "Added to your calendar: Lunch");
});
