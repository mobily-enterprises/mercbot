import assert from "node:assert/strict";
import test from "node:test";
import { withGmailBatches } from "../support/gmailBatch.mjs";
import * as google from "../../packages/bots/src/server/googleApps.js";
import * as microsoft from "../../packages/bots/src/server/microsoftApps.js";

// An id put into a provider's address is one part of its path, never more: a "?", "#" or "/" in it would reshape the
// request the person's key goes with (another of the account's resources, another query), so each is encoded, and
// one that can't be an id of that kind is refused before anything is sent. "." and ".." stay refused
// (connectedApps.js `hasDotSegment`; security pass, 2026-12-06).

/** A key whose fetch records each "METHOD address" (each of a Gmail batch's at Gmail's own) and answers `answer`. */
function recordingKey(answer = {}) {
  const sent = [];
  const fetch = withGmailBatches(async (url, init = {}) => {
    sent.push(`${init.method || "GET"} ${String(url)}`);
    return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
  });
  return { key: { token: "t", fetch }, sent };
}

const PEOPLE = "https://people.googleapis.com/v1";
const NOT_A_CONTACT = { message: "That isn't a Google contact's id (people/…): read the address book again for it." };

test("a Google contact's id is one part of the People address, and one that isn't a person's is refused before anything is sent", async () => {
  const { key, sent } = recordingKey({ resourceName: "people/c1", etag: "e1" });
  for (const contactId of ["contactGroups/family", "otherContacts/c1", "people/c1/x", "people/", "c1", ""]) {
    await assert.rejects(google.deleteContact(key, { contactId }), NOT_A_CONTACT, contactId);
    await assert.rejects(google.updateContact(key, { contactId, changes: { phone: "+34 600" } }), NOT_A_CONTACT, contactId);
  }
  for (const contactId of ["people/..", "people/."]) {
    await assert.rejects(google.deleteContact(key, { contactId }), { message: "An id, name or folder can't be \".\" or \"..\"." }, contactId);
  }
  assert.deepEqual(sent, [], "nothing was sent");
  await google.deleteContact(key, { contactId: "people/c1:updateContact?updatePersonFields=names#" });
  await google.updateContact(key, { contactId: "people/c1", changes: { phone: "+34 600" } });
  assert.deepEqual(sent.map((line) => line.split("?")[0]), [
    `DELETE ${PEOPLE}/people/c1%3AupdateContact%3FupdatePersonFields%3Dnames%23:deleteContact`,
    `GET ${PEOPLE}/people/c1`,
    `PATCH ${PEOPLE}/people/c1:updateContact`
  ]);
});

test("a Gmail message or draft id Gmail answered is one part of the address it's read at", async () => {
  const { key, sent } = recordingKey({ messages: [{ id: "m1?format=raw#" }], drafts: [{ id: "d1/../x" }], message: {}, internalDate: String(Date.UTC(2026, 11, 2)) });
  await google.searchEmail(key, "from:kim");
  await google.recentEmails(key, new Date("2026-12-01T00:00:00Z"));
  await google.listDrafts(key);
  assert.deepEqual(sent.filter((line) => /\/(messages|drafts)\/./u.test(line)).map((line) => line.split("?")[0]), [
    "GET https://gmail.googleapis.com/gmail/v1/users/me/messages/m1%3Fformat%3Draw%23",
    "GET https://gmail.googleapis.com/gmail/v1/users/me/messages/m1%3Fformat%3Draw%23",
    "GET https://gmail.googleapis.com/gmail/v1/users/me/drafts/d1%2F..%2Fx"
  ]);
});

test("an Outlook calendar watched is named in its subscription as one calendar, never a path out of it", async () => {
  const { key, sent } = recordingKey({ id: "sub-1", resource: "me/calendars/cal-1/events" });
  const watch = (calendarId) => microsoft.watchCalendar(key, { calendarId, address: "https://copy.test/api/hooks/1", channelToken: "secret" });
  for (const calendarId of ["cal-1/../../messages", "cal-1/../../../users/boss@example.com/messages", "cal-1?$expand=x", "cal-1#", "..", "cal 1", "cal-1\\..\\.."]) {
    await assert.rejects(watch(calendarId), { message: "That isn't one of this account's calendars." }, calendarId);
  }
  assert.deepEqual(sent, [], "nothing was sent");
  await watch("AAMkAGI2TG93AAA=");
  assert.deepEqual(sent, ["POST https://graph.microsoft.com/v1.0/subscriptions"]);
});
