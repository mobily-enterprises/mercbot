import assert from "node:assert/strict";
import test from "node:test";
import * as google from "../../packages/bots/src/server/googleApps.js";
import { appKey } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// An app keeping a Google calendar in sync (D-215): its first read, with no sync token yet, asks for the events from 30
// days before now on.

test("a calendar's first changes read starts 30 days before now", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-12T09:30:00.000Z") });
  const asked = routeFetch(context, { "GET https://www.googleapis.com/calendar/v3/": () => Response.json({ items: [], nextSyncToken: "t1" }) }, {
    record: ({ url }) => new URL(url)
  });
  assert.deepEqual(await google.calendarChanges(appKey("k"), { calendarId: "family@group" }), {
    expired: false,
    events: [],
    nextPageToken: "",
    syncToken: "t1"
  });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].pathname, "/calendar/v3/calendars/family%40group/events");
  assert.deepEqual(Object.fromEntries(asked[0].searchParams), {
    timeMin: "2026-11-12T09:30:00.000Z",
    singleEvents: "true",
    maxResults: "50"
  });
});
