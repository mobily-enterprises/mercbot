import assert from "node:assert/strict";
import test from "node:test";
import * as microsoft from "../../packages/bots/src/server/microsoftApps.js";
import { appKey } from "../support/appKey.mjs";

// An Outlook calendar's or address book's page and sync tokens are Graph's own addresses (microsoftApps.js
// calendarChanges, contactChanges), handed back by an app's script or a bot. One that names anything but that calendar's
// or that book's own delta under /me would read something else with the account's key (its mail, another calendar, the
// person's whole Contacts, another user's mailbox in their organisation) as if it were the calendar's events: so it
// answers `expired`, which reads the calendar or book afresh, and nothing is asked of Graph (security pass, 2026-12-06).

const EXPIRED_EVENTS = { expired: true, events: [], nextPageToken: "", syncToken: "" };
const EXPIRED_CONTACTS = { expired: true, contacts: [], nextPageToken: "", syncToken: "" };
const MONTH = "m24323~";

/** Graph as a table of address parts to [status, body]; every request kept in the list answered. */
function fakeGraph(context, routes) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const match = Object.entries(routes).find(([part]) => String(url).includes(part));
    const [status, body] = match ? match[1] : [404, { error: { message: "not found" } }];
    return new Response(JSON.stringify(body), { status });
  };
  context.after(() => { globalThis.fetch = original; });
  return calls;
}

test("an Outlook calendar's page or sync token naming anything but its own delta reads it afresh, asking Graph for nothing else", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 5, 9) });
  const calls = fakeGraph(context, { "/": [200, { value: [{ id: "m1", subject: "Your bank code is 482913", bodyPreview: "482913" }] }] });
  const elsewhere = [
    "/messages",
    "/events",
    "https://graph.microsoft.com/v1.0/me/messages?$select=subject,bodyPreview",
    "https://graph.microsoft.com/v1.0/me/calendars/cal-2/calendarView/delta?$deltatoken=t1",
    "https://graph.microsoft.com/v1.0/me/calendars('cal-2')/calendarView/delta?$deltatoken=t1",
    "https://graph.microsoft.com/v1.0/me/calendarView/delta?$deltatoken=t1",
    "https://graph.microsoft.com/v1.0/users/boss@example.com/calendars/cal-1/calendarView/delta?$deltatoken=t1",
    "https://graph.microsoft.com/beta/me/calendars/cal-1/calendarView/delta?$deltatoken=t1",
    "https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta/../../../messages",
    "https://graph.microsoft.com/v1.0/me/calendars/cal-1/events",
    "https://kim:pw@graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=t1",
    "https://evil.example/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=t1",
    "http://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=t1"
  ];
  for (const token of elsewhere) {
    assert.deepEqual(await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1", pageToken: token }), EXPIRED_EVENTS, `page ${token}`);
    assert.deepEqual(await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1", syncToken: `${MONTH}${token}` }), EXPIRED_EVENTS, `sync ${token}`);
  }
  assert.deepEqual(calls, [], "nothing was asked of Graph");
});

test("an Outlook calendar's own delta address is read, written plainly or in Graph's key form, in any case", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 5, 9) });
  const calls = fakeGraph(context, { "delta": [200, { value: [{ id: "o1", subject: "Swim", start: { dateTime: "2030-03-05T07:00:00.0000000" }, end: { dateTime: "2030-03-05T08:00:00.0000000" } }], "@odata.deltaLink": "https://graph.microsoft.com/v1.0/me/calendars/AAMk%2Bx%3D/calendarView/delta?$deltatoken=t2" }] });
  const own = [
    "https://graph.microsoft.com/v1.0/me/calendars/AAMk%2Bx%3D/calendarView/delta?$skiptoken=p2",
    "https://graph.microsoft.com/v1.0/me/calendars('AAMk+x=')/calendarview/delta?$skiptoken=p2",
    "https://graph.microsoft.com/v1.0/Me/Calendars/AAMk%2Bx%3D/CalendarView/Delta?$deltatoken=t1"
  ];
  for (const token of own) {
    const read = await microsoft.calendarChanges(appKey("key-1"), { calendarId: "AAMk+x=", pageToken: token });
    assert.deepEqual([read.expired, read.events.map((event) => event.id)], [false, ["o1"]], token);
  }
  const later = await microsoft.calendarChanges(appKey("key-1"), { calendarId: "AAMk+x=", syncToken: `${MONTH}${own[0]}` });
  assert.equal(later.syncToken, `${MONTH}https://graph.microsoft.com/v1.0/me/calendars/AAMk%2Bx%3D/calendarView/delta?$deltatoken=t2`);
  assert.deepEqual(calls, [...own, own[0]]);
});

test("an Outlook address book's page or sync token naming anything but its own delta reads it afresh, asking Graph for nothing else", async (context) => {
  const calls = fakeGraph(context, { "/": [200, { value: [{ id: "c1", displayName: "Ana" }] }] });
  const forBook = {
    contacts: [
      "/contacts",
      "https://graph.microsoft.com/v1.0/me/contactFolders/f1/contacts/delta?$deltatoken=t1",
      "https://graph.microsoft.com/v1.0/me/messages",
      "https://graph.microsoft.com/v1.0/users/boss@example.com/contacts/delta?$deltatoken=t1",
      "https://evil.example/v1.0/me/contacts/delta"
    ],
    f1: [
      "/contacts/delta",
      "https://graph.microsoft.com/v1.0/me/contacts/delta?$deltatoken=t1",
      "https://graph.microsoft.com/v1.0/me/contactFolders/f2/contacts/delta?$deltatoken=t1",
      "https://graph.microsoft.com/v1.0/me/contactfolders('f2')/contacts/delta?$deltatoken=t1",
      "https://graph.microsoft.com/v1.0/me/contactFolders/f1/contacts"
    ]
  };
  for (const [bookId, tokens] of Object.entries(forBook)) {
    for (const token of tokens) {
      assert.deepEqual(await microsoft.contactChanges(appKey("key-1"), { bookId, pageToken: token }), EXPIRED_CONTACTS, `${bookId} page ${token}`);
      assert.deepEqual(await microsoft.contactChanges(appKey("key-1"), { bookId, syncToken: token }), EXPIRED_CONTACTS, `${bookId} sync ${token}`);
    }
  }
  assert.deepEqual(calls, [], "nothing was asked of Graph");
});

test("an Outlook address book's own delta address is read, written plainly or in Graph's key form", async (context) => {
  const calls = fakeGraph(context, { "delta": [200, { value: [{ id: "c1", displayName: "Ana" }], "@odata.deltaLink": "https://graph.microsoft.com/v1.0/me/contacts/delta?$deltatoken=t2" }] });
  const own = [
    ["contacts", "https://graph.microsoft.com/v1.0/me/contacts/delta?$deltatoken=t1"],
    ["f1", "https://graph.microsoft.com/v1.0/me/contactFolders/f1/contacts/delta?$skiptoken=p2"],
    ["f1", "https://graph.microsoft.com/v1.0/me/contactfolders('f1')/contacts/delta?$skiptoken=p2"]
  ];
  for (const [bookId, token] of own) {
    const read = await microsoft.contactChanges(appKey("key-1"), { bookId, syncToken: token });
    assert.deepEqual([read.expired, read.contacts.map((contact) => contact.id)], [false, ["c1"]], token);
  }
  assert.deepEqual(calls, own.map(([, token]) => token));
});
