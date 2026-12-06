import assert from "node:assert/strict";
import test from "node:test";
import * as google from "../../packages/bots/src/server/googleApps.js";
import { appKey } from "../support/appKey.mjs";
import { GMAIL_BATCH, gmailBatch } from "../support/gmailBatch.mjs";

// Gmail's and Google Calendar's edges (googleApps.js), against a stand-in for Google's APIs: a message of a batch read
// Gmail refused for another reason than its being gone, sorting more emails than one batchModify takes, the refusals
// in words (no such action, label or invitation), and a calendar's own name for the person and an event marked free.

/**
 * Google's stand-in: each request answered `[status, body]` by the first of `routes` whose part is in its address (404
 * when none is), a Gmail batch part by part; every request kept as `{ method, url, body }`.
 */
function fakeApis(context, routes) {
  const calls = [];
  const original = globalThis.fetch;
  const answer = (url) => {
    const match = Object.entries(routes).find(([part]) => String(url).includes(part));
    return match ? match[1] : [404, { error: { message: "not found" } }];
  };
  globalThis.fetch = async (url, options = {}) => {
    if (String(url) === GMAIL_BATCH) return gmailBatch(options, (path) => answer(`https://gmail.googleapis.com${path}`));
    calls.push({ method: options.method || "GET", url: String(url), body: options.body ? JSON.parse(options.body) : null });
    const [status, body] = answer(url);
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  };
  context.after(() => {
    globalThis.fetch = original;
  });
  return calls;
}

const metadata = (id, subject) => ({ id, threadId: `t-${id}`, internalDate: "1764842400000", snippet: "", labelIds: ["INBOX"], payload: { headers: [{ name: "Subject", value: subject }] } });

test("a message of a batch read Gmail refused, other than as gone, is the read's failure, never left out", async (context) => {
  fakeApis(context, {
    "/history?": [200, { history: [{ messagesAdded: [{ message: { id: "m1", labelIds: ["INBOX"] } }, { message: { id: "m2", labelIds: ["INBOX"] } }] }], historyId: "510" }],
    "/messages?": [200, { messages: [{ id: "m1" }, { id: "m2" }] }],
    "/messages/m1": [200, metadata("m1", "Quote")],
    "/messages/m2": [500, { error: { message: "Backend Error" } }]
  });
  const key = appKey("key-1");
  const trouble = { message: "Google had a problem just now. Try again in a few minutes.", status: 500 };
  await assert.rejects(google.mailArrived(key, { position: "500" }), trouble);
  await assert.rejects(google.searchEmail(key, "from:kim"), trouble);
});

test("sorting more than 1,000 emails asks Gmail once for each 1,000, in order", async (context) => {
  const calls = fakeApis(context, { "/messages/batchModify": [204, null] });
  const ids = Array.from({ length: 2500 }, (_, index) => `m${index}`);
  assert.deepEqual(await google.organiseEmails(appKey("key-1"), ids, { action: "archive" }), { ids });
  const posts = calls.filter((entry) => entry.method === "POST");
  assert.deepEqual(posts.map((entry) => [entry.body.ids.length, entry.body.ids[0], entry.body.removeLabelIds]), [
    [1000, "m0", ["INBOX"]],
    [1000, "m1000", ["INBOX"]],
    [500, "m2000", ["INBOX"]]
  ]);
});

test("Gmail is asked nothing for an action it hasn't, or a label the mailbox doesn't have, and says so in words", async (context) => {
  const calls = fakeApis(context, { "/labels": [200, { labels: [{ id: "Label_7", name: "Quotes" }, { id: "INBOX", name: "INBOX", type: "system" }] }] });
  const key = appKey("key-1");
  await assert.rejects(google.organiseEmails(key, ["m1"], { action: "shred" }), { message: "Gmail can't shred." });
  await assert.rejects(google.organiseEmails(key, ["m1"], { action: "label", label: "Invoices" }), {
    message: "There's no label called Invoices in this mailbox; mail_account's labels lists them."
  });
  assert.deepEqual(calls.filter((entry) => entry.method !== "GET"), []);
});

test("answering an event that isn't an invitation to the account is refused, and the organiser is told nothing", async (context) => {
  const calls = fakeApis(context, {
    "/events/e1": [200, { id: "e1", summary: "Board", organizer: { email: "kim@example.com" }, attendees: [{ email: "ana@example.com" }] }]
  });
  await assert.rejects(google.answerInvitation(appKey("key-1"), { eventId: "e1", answer: "accept" }), {
    message: "That event isn't an invitation to this account, so there's nothing to answer."
  });
  assert.deepEqual(calls.map((entry) => entry.method), ["GET"]);
});

test("a calendar is named as the person renamed it, and an event marked free doesn't take up their time", async (context) => {
  fakeApis(context, {
    "/calendarList": [200, { items: [{ id: "fam@group", summary: "Family", summaryOverride: "Home", accessRole: "reader", timeZone: "Europe/London", primary: true }] }],
    "/events?": [200, { items: [
      { id: "e1", summary: "Holiday", transparency: "transparent", start: { dateTime: "2030-07-01T09:00:00+01:00" }, end: { dateTime: "2030-07-01T10:00:00+01:00" } },
      { id: "e2", summary: "Dentist", transparency: "opaque", start: { dateTime: "2030-07-01T11:00:00+01:00" }, end: { dateTime: "2030-07-01T12:00:00+01:00" } }
    ] }]
  });
  const key = appKey("key-1");
  const { events } = await google.calendarEvents(key, { from: "2030-07-01T00:00", to: "2030-07-02T00:00", timeZone: "Europe/London" });
  assert.deepEqual(events.map((event) => [event.title, event.calendar, event.blocksTime]), [["Holiday", "Home", false], ["Dentist", "Home", undefined]]);
  assert.deepEqual((await google.listCalendars(key)).map((calendar) => calendar.name), ["Home"]);
});
