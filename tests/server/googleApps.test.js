import assert from "node:assert/strict";
import test from "node:test";
import { accountTitle, connectedKey, connectedKeys, personWords, zoned } from "../../packages/bots/src/server/connectedApps.js";
import { binFile } from "../../packages/bots/src/server/googleDrive.js";
import * as google from "../../packages/bots/src/server/googleApps.js";
import { addCalendarEvent, bodyText, calendarEvents, readEmail, searchEmail, sendEmail } from "../../packages/bots/src/server/googleApps.js";
import * as microsoft from "../../packages/bots/src/server/microsoftApps.js";
import * as github from "../../packages/bots/src/server/githubApps.js";
import { paceOf, spacing } from "../../packages/integrations/src/server/appRequests.js";
import { accessOf, appKey, pacerClock } from "../support/appKey.mjs";
import { GMAIL_BATCH, gmailBatch } from "../support/gmailBatch.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// Bots' Google Calendar and Gmail calls (D-31), and Outlook's, OneDrive's and GitHub's, against a stand-in for their APIs,
// each with the account's key and its own paced fetch (appKey.mjs, D-96).
/**
 * The network as the apps' stand-in: each request is answered `[status, body, headers]` by the first of `routes` whose
 * pattern is in its address (404 when none is), and kept, as `{ url, method, body, auth }`, in the list answered. A
 * Gmail batch (gmailBatch.mjs) is kept as itself, then each of its reads as Gmail's address with `batched: true`.
 */
function fakeApis(context, routes) {
  const answer = (url) => {
    const match = Object.entries(routes).find(([pattern]) => url.includes(pattern));
    return match ? match[1] : [404, { error: { message: "not found" } }];
  };
  const calls = routeFetch(context, {
    [GMAIL_BATCH]: (_url, request) => gmailBatch(request.options, (path) => {
      const read = `https://gmail.googleapis.com${path}`;
      calls.push({ url: read, method: "GET", body: null, auth: request.headers.authorization, batched: true });
      return answer(read);
    })
  }, {
    match: (pattern, { url }) => url === pattern,
    record: ({ url, method, body, headers }) => ({ url, method, body: url === GMAIL_BATCH || !body ? null : JSON.parse(body), auth: headers.authorization }),
    otherwise: (_url, { url }) => answer(url),
    headers: { "content-type": "application/json" }
  });
  return calls;
}

/**
 * The connected-app reach a bot's tool gets: the person's connected accounts `rows`, each one's key named after its id,
 * and `skip`, the apps an action is switched off for, when given.
 */
const appWith = (rows, skip) => ({
  integrations: { reachableAccounts: async () => rows, connections: { accessToken: async (id) => accessOf(`key-${id}`) } },
  reach: { userId: 7 },
  ...(skip ? { skip } : {})
});

test("local times become moments in the person's time zone", () => {
  assert.equal(zoned("2026-07-01T13:00", "Europe/London"), "2026-07-01T13:00:00+01:00");
  assert.equal(zoned("2026-12-01T13:00", "Europe/London"), "2026-12-01T13:00:00+00:00");
  assert.equal(zoned("2026-10-28", "Australia/Sydney"), "2026-10-28T00:00:00+11:00");
  assert.equal(zoned("2026-10-28T09:30:00Z", "Australia/Sydney"), "2026-10-28T09:30:00Z");
});

// The offset is the one in force at that local time, not at the same digits read as UTC: the evening before Auckland's
// clocks go forward is still +12:00, the early morning after New York's is already -04:00, and Sydney's 1 am on the
// day its clocks go forward is still +10:00.
test("a local time near a change of the clocks takes the offset in force at that time", () => {
  assert.equal(zoned("2026-09-26T20:00", "Pacific/Auckland"), "2026-09-26T20:00:00+12:00");
  assert.equal(zoned("2026-09-27T09:00", "Pacific/Auckland"), "2026-09-27T09:00:00+13:00");
  assert.equal(zoned("2026-03-08T05:00", "America/New_York"), "2026-03-08T05:00:00-04:00");
  assert.equal(zoned("2026-03-08T01:00", "America/New_York"), "2026-03-08T01:00:00-05:00");
  assert.equal(zoned("2026-10-04T01:00", "Australia/Sydney"), "2026-10-04T01:00:00+10:00");
  assert.equal(zoned("2026-10-04T03:00", "Australia/Sydney"), "2026-10-04T03:00:00+11:00");
});

test("calendar events come from every visible calendar, in time order, in the calendar's own zone", async (context) => {
  const calls = fakeApis(context, {
    "/calendarList": [200, { items: [{ id: "primary", primary: true, timeZone: "Australia/Sydney", summary: "Pat" }, { id: "family@group", summary: "Family" }, { id: "hidden", summary: "Hidden", selected: false }] }],
    "/calendars/primary/events": [200, { items: [{ id: "e1", summary: "Dentist", start: { dateTime: "2026-10-28T15:00:00+11:00" }, end: { dateTime: "2026-10-28T16:00:00+11:00" } }] }],
    "/calendars/family%40group/events": [200, { items: [{ id: "e2", summary: "School run", start: { dateTime: "2026-10-28T08:30:00+11:00" }, end: { dateTime: "2026-10-28T09:00:00+11:00" }, organizer: { email: "sam@example.com" }, attendees: [{ email: "pat@example.com", self: true, responseStatus: "needsAction" }] }] }]
  });
  const { timeZone, events } = await calendarEvents(appKey("key-1"), { from: "2026-10-28T00:00", to: "2026-10-29T00:00", timeZone: "UTC" });
  assert.equal(timeZone, "Australia/Sydney");
  assert.deepEqual(events.map((event) => `${event.calendar}: ${event.title}`), ["Family: School run", "Pat: Dentist"]);
  assert.deepEqual([events[0].calendarId, events[0].id, events[0].organiser, events[0].myAnswer], ["family@group", "e2", "sam@example.com", "needsAction"]);
  assert.ok(calls.every((call) => call.auth === "Bearer key-1"));
  assert.ok(!calls.some((call) => call.url.includes("/calendars/hidden/")));
  // Each calendar's day in its own zone (Sydney's, the main calendar's), its events one by one in time order.
  const day = "timeMin=2026-10-28T00%3A00%3A00%2B11%3A00&timeMax=2026-10-29T00%3A00%3A00%2B11%3A00&singleEvents=true&orderBy=startTime&maxResults=250&timeZone=Australia%2FSydney";
  assert.deepEqual(calls.map((call) => call.url), [
    "https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader&maxResults=250",
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${day}`,
    `https://www.googleapis.com/calendar/v3/calendars/family%40group/events?${day}`
  ]);
});

// A busy calendar's events come in pages: every page is read, and one with more than a read takes says so, so a bot never
// calls a day free or an event missing because it stopped reading.
test("a calendar's events are read page after page, and a read that stops early says so", async (context) => {
  const event = (id, day) => ({ id, summary: `Event ${id}`, start: { dateTime: `2026-11-${day}T09:00:00+11:00` }, end: { dateTime: `2026-11-${day}T10:00:00+11:00` } });
  fakeApis(context, {
    "/calendarList": [200, { items: [{ id: "primary", primary: true, timeZone: "Australia/Sydney", summary: "Pat" }] }],
    "pageToken=p2": [200, { items: [event("e2", "20")] }],
    "/calendars/primary/events": [200, { items: [event("e1", "03")], nextPageToken: "p2" }]
  });
  const read = await calendarEvents(appKey("key"), { from: "2026-11-01T00:00", to: "2026-12-01T00:00", timeZone: "UTC" });
  assert.deepEqual([read.events.map((found) => found.id), read.incomplete], [["e1", "e2"], undefined]);
});

test("a calendar with more pages than one read takes is read as incomplete", async (context) => {
  fakeApis(context, {
    "/calendarList": [200, { items: [{ id: "primary", primary: true, timeZone: "Australia/Sydney", summary: "Pat" }] }],
    "/calendars/primary/events": [200, { items: [{ id: "e", summary: "Standup", start: { dateTime: "2026-11-03T09:00:00+11:00" }, end: { dateTime: "2026-11-03T09:15:00+11:00" } }], nextPageToken: "more" }]
  });
  const read = await calendarEvents(appKey("key"), { from: "2026-11-01T00:00", to: "2027-11-01T00:00", timeZone: "UTC" });
  assert.deepEqual([read.events.length, read.incomplete], [10, true]);
});

test("Outlook: a calendar's events are read page after page", async (context) => {
  const lunch = (id) => ({ id, subject: "Lunch", start: { dateTime: "2026-11-03T02:00:00.0000000" }, end: { dateTime: "2026-11-03T03:00:00.0000000" } });
  fakeApis(context, {
    "/calendars?": [200, { value: [{ id: "c1", name: "Calendar" }] }],
    "/next-page": [200, { value: [lunch("o2")] }],
    "/calendarView": [200, { value: [lunch("o1")], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/next-page" }]
  });
  const read = await microsoft.calendarEvents(appKey("key"), { from: "2026-11-03", to: "2026-11-04", timeZone: "Australia/Sydney" });
  assert.deepEqual([read.events.map((found) => found.id), read.incomplete], [["o1", "o2"], undefined]);
});

test("an event is added to the main calendar, and only invitations send updates", async (context) => {
  const calls = fakeApis(context, { "/calendars/primary/events": [200, { summary: "Lunch with Ana", start: { dateTime: "2026-11-03T13:00:00+11:00" }, htmlLink: "https://calendar.google.com/e" }] });
  await addCalendarEvent(appKey("key"), { title: "Lunch with Ana", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "Australia/Sydney" });
  await addCalendarEvent(appKey("key"), { title: "Lunch with Ana", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "Australia/Sydney", attendees: ["ana@example.com"] });
  const posts = calls.filter((call) => call.method === "POST");
  assert.deepEqual(posts.map((call) => call.url), [
    "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none",
    "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all"
  ]);
  assert.equal(posts[0].body.start.dateTime, "2026-11-03T13:00:00+11:00");
  assert.equal(posts[0].body.attendees, undefined);
  assert.deepEqual(posts[1].body.attendees, [{ email: "ana@example.com" }]);
});

/** Google Calendar's stand-in for a main calendar in Rome's zone and its event e1, which has the person as a guest. */
const romeCalendar = (context) => fakeApis(context, {
  "/calendarList/primary": [200, { timeZone: "Europe/Rome" }],
  "/calendars/primary/events?": [200, { summary: "Lunch" }],
  "/calendars/primary/events/e1": [200, { summary: "Lunch", start: { dateTime: "2026-11-03T13:00:00+01:00", timeZone: "Europe/Rome" }, attendees: [{ email: "me@example.com", self: true }] }]
});
const EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

test("a Google event is booked in its calendar's own zone", async (context) => {
  const calls = romeCalendar(context);
  await addCalendarEvent(appKey("key"), { title: "Lunch", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "UTC" });
  assert.equal(calls.find((call) => call.method === "POST").body.start.dateTime, "2026-11-03T13:00:00+01:00");
});

test("a Google event changed keeps its calendar's zone and its guests, adds the new ones, and tells them", async (context) => {
  const calls = romeCalendar(context);
  await google.changeCalendarEvent(appKey("key"), { eventId: "e1", start: "2026-11-03T14:00", attendees: ["ana@example.com"], timeZone: "UTC" });
  const patch = calls.find((call) => call.method === "PATCH");
  assert.equal(patch.body.start.dateTime, "2026-11-03T14:00:00+01:00");
  assert.deepEqual(patch.body.attendees.map((person) => person.email), ["me@example.com", "ana@example.com"]);
  assert.equal(patch.url, `${EVENTS}/e1?sendUpdates=all`);
});

test("a Google event with no guests is removed without telling anyone", async (context) => {
  const calls = romeCalendar(context);
  await google.deleteCalendarEvent(appKey("key"), { eventId: "e1", guests: 0 });
  assert.deepEqual(calls.map((call) => [call.method, call.url]), [["DELETE", `${EVENTS}/e1?sendUpdates=none`]]);
});

test("an invitation answered maybe is answered tentative", async (context) => {
  const calls = romeCalendar(context);
  await google.answerInvitation(appKey("key"), { eventId: "e1", answer: "maybe" });
  assert.equal(calls.find((call) => call.method === "PATCH").body.attendees[0].responseStatus, "tentative");
});

test("email search and reading give sender, subject and the plain text", async (context) => {
  const b64 = (text) => Buffer.from(text).toString("base64url");
  fakeApis(context, {
    "/messages?": [200, { messages: [{ id: "m1" }] }],
    "/messages/m1?format=metadata": [200, { snippet: "Your flight", labelIds: ["UNREAD"], payload: { headers: [{ name: "From", value: "Air <a@air.example>" }, { name: "Subject", value: "Booking" }] } }],
    "/messages/m1?format=full": [200, { payload: { headers: [{ name: "Subject", value: "Booking" }], mimeType: "multipart/alternative", parts: [
      { mimeType: "text/html", body: { data: b64("<p>Ignored</p>") } },
      { mimeType: "text/plain", body: { data: b64("Flight QF1 on 3 Nov") } }
    ] } }]
  });
  const [found] = await searchEmail(appKey("key"), "from:air");
  assert.equal(found.subject, "Booking");
  assert.equal(found.unread, true);
  assert.equal(found.snippet, "Your flight");
  const email = await readEmail(appKey("key"), "m1");
  assert.equal(email.text, "Flight QF1 on 3 Nov");
  assert.equal(bodyText({ mimeType: "text/html", body: { data: b64("<style>x{}</style><p>Hello&nbsp;there</p>") } }), "Hello there");
});

// Gmail leaves out the snippet of an email with no text: the bot reads it as empty, never as "undefined".
test("an email Gmail gives no snippet for is listed with an empty one", async (context) => {
  fakeApis(context, {
    "/messages?": [200, { messages: [{ id: "m2" }] }],
    "/messages/m2?format=metadata": [200, { labelIds: [], payload: { headers: [{ name: "Subject", value: "(photo)" }] } }]
  });
  const [found] = await searchEmail(appKey("key"), "");
  assert.deepEqual([found.subject, found.snippet], ["(photo)", ""]);
});

// Gmail's search reaches archived mail too: each email says whether it's still in the inbox, so a bot tidying the inbox
// doesn't archive again what's already out of it.
test("a Gmail search says of each email whether it's still in the inbox", async (context) => {
  fakeApis(context, {
    "/messages?": [200, { messages: [{ id: "m3" }, { id: "m4" }] }],
    "/messages/m3?format=metadata": [200, { labelIds: ["INBOX", "CATEGORY_UPDATES"], payload: { headers: [] } }],
    "/messages/m4?format=metadata": [200, { labelIds: ["CATEGORY_UPDATES"], payload: { headers: [] } }]
  });
  const found = await searchEmail(appKey("key"), "from:notices");
  assert.deepEqual(found.map((email) => [email.id, email.inInbox]), [["m3", true], ["m4", false]]);
});

test("a refused key says to sign in again", async (context) => {
  fakeApis(context, { "/calendarList": [401, { error: { message: "Invalid Credentials" } }] });
  await assert.rejects(calendarEvents(appKey("old"), { from: "2026-10-28", to: "2026-10-29", timeZone: "UTC" }), {
    message: "Google refused: the connection may need signing in again in Connect accounts."
  });
});

// An account signed in without the access a draft's Send needs: the person who pressed Send reads what to do, in their
// words, never the bot's ("Ask the person to...").
test("an account that didn't allow sending tells the person who pressed Send to sign it in again and allow it", async (context) => {
  fakeApis(context, {
    "graph.microsoft.com": [403, { error: { message: "Access is denied." } }],
    "gmail.googleapis.com": [403, { error: { message: "Request had insufficient authentication scopes." } }]
  });
  const mail = { to: ["ana@example.com"], subject: "Lunch", text: "1pm?" };
  await assert.rejects(microsoft.sendEmail(appKey("key"), mail), {
    person: "Microsoft refused: this account didn't allow it when it was signed in, or its organisation blocks it. Sign it in " +
      "again in Connect accounts and allow everything it asks, then try again."
  });
  await assert.rejects(sendEmail(appKey("key"), mail), {
    person: "Google refused: this account didn't allow it when it was signed in (a box on Google's screen was left unticked). " +
      "Sign it in again in Connect accounts and allow everything it asks, then try again."
  });
});

// Several accounts of one app: all of them unless one is named, by address or label.
test("tools use every connected account unless one is named", async () => {
  const app = appWith([
    { id: 1, name: "", label: "pat@example.com" },
    { id: 2, name: "work", label: "pat@work.example" }
  ].map((row) => ({ ...row, pluginId: "gmail", status: "connected" })));
  assert.deepEqual((await connectedKeys(app, "gmail", "Gmail")).map((entry) => `${entry.account}=${entry.key.token}`), ["pat@example.com=key-1", "work · pat@work.example=key-2"]);
  assert.equal((await connectedKeys(app, "gmail", "Gmail", "WORK"))[0].key.token, "key-2");
  assert.equal((await connectedKey(app, "gmail", "Gmail", "pat@example.com")).key.token, "key-1");
  await assert.rejects(connectedKey(app, "gmail", "Gmail"), {
    message: "Several Gmail accounts are connected (pat@example.com; work · pat@work.example). Say which one by its address; " +
      "if the person didn't say, ask them with ask_with_options."
  });
  await assert.rejects(connectedKeys(app, "gmail", "Gmail", "home"), {
    message: "There's no connected Gmail account called home. Connected: pat@example.com; work · pat@work.example. Don't guess: ask " +
      "which with ask_with_options (a card), listing these in words, by whose each is and its app, with an address only where two would otherwise read the same."
  });
  assert.equal(accountTitle({ name: "", label: null }), "");
});

test("a Gmail send is a plain-text message to the approved addresses", async (context) => {
  const calls = fakeApis(context, { "/messages/send": [200, { id: "s1" }] });
  await sendEmail(appKey("key"), { to: ["ana@example.com"], subject: "Lunch è", text: "See you at 1." });
  const raw = Buffer.from(calls[0].body.raw, "base64url").toString("utf8");
  assert.equal(raw, "To: ana@example.com\r\nSubject: =?UTF-8?B?THVuY2ggw6g=?=\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n" +
    "Content-Transfer-Encoding: base64\r\n\r\nU2VlIHlvdSBhdCAxLg==");
  assert.deepEqual([Buffer.from("THVuY2ggw6g=", "base64").toString("utf8"), Buffer.from(raw.split("\r\n\r\n")[1], "base64").toString("utf8")], ["Lunch è", "See you at 1."]);
});

test("Outlook: Gmail-style search words become filters, and events are added in UTC", async (context) => {
  // A week back from a moment the test holds still.
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 10, 30, 12) });
  const calls = fakeApis(context, {
    "/mailFolders/inbox/messages": [200, { value: [{ id: "o1", subject: "Hi", from: { emailAddress: { name: "Ana", address: "ana@example.com" } }, receivedDateTime: "2026-11-29T08:00:00Z", bodyPreview: "Hello", isRead: false }] }],
    "/messages?$search": [200, { value: [] }],
    "/me/events": [200, { subject: "Lunch", start: { dateTime: "2026-11-03T02:00:00" }, webLink: "https://outlook/e" }]
  });
  const found = await microsoft.searchEmail(appKey("key"), "in:inbox newer_than:7d is:unread");
  assert.equal(found[0].from, "Ana <ana@example.com>");
  assert.equal(new URL(calls[0].url).searchParams.get("$filter"), "receivedDateTime ge 2026-11-23T12:00:00.000Z and isRead eq false");
  await microsoft.searchEmail(appKey("key"), "from:airline newer_than:30d");
  assert.equal(new URL(calls[1].url).searchParams.get("$search"), "\"from:airline received>=2026-10-31\"", "the date is asked of Outlook, so its 25 are all recent");
  await microsoft.addCalendarEvent(appKey("key"), { title: "Lunch", start: "2026-11-03T13:00", end: "2026-11-03T14:00", timeZone: "Australia/Sydney", attendees: ["ana@example.com"] });
  assert.deepEqual(calls[2].body.start, { dateTime: "2026-11-03T02:00:00.000", timeZone: "UTC" });
  assert.deepEqual(calls[2].body.attendees, [{ emailAddress: { address: "ana@example.com" }, type: "required" }]);
});

test("Outlook: events read in the person's zone, and invitations answered", async (context) => {
  const calls = fakeApis(context, {
    "/calendars?": [200, { value: [{ id: "c1", name: "Calendar" }] }],
    "/calendarView": [200, { value: [{ id: "o1", subject: "Lunch", start: { dateTime: "2026-11-03T02:00:00.0000000" }, end: { dateTime: "2026-11-03T03:00:00.0000000" }, isOrganizer: false, responseStatus: { response: "notResponded" } }] }],
    "/events/o1/tentativelyAccept": [202, {}]
  });
  const { events } = await microsoft.calendarEvents(appKey("key"), { from: "2026-11-03", to: "2026-11-04", timeZone: "Australia/Sydney" });
  assert.deepEqual([events[0].id, events[0].start, events[0].myAnswer], ["o1", "2026-11-03T13:00+11:00", "notResponded"]);
  await microsoft.answerInvitation(appKey("key"), { eventId: "o1", answer: "maybe" });
  assert.deepEqual(calls.at(-1).body, { sendResponse: true });
});

test("GitHub: a pull request comes with its reviews and test results", async (context) => {
  fakeApis(context, {
    "/repos/o/r/issues/7/comments": [200, [{ user: { login: "sam" }, created_at: "2026-10-27", body: "Looks good" }]],
    "/repos/o/r/issues/7": [200, { title: "Fix login", state: "open", user: { login: "pat" }, body: "Fixes #3", pull_request: {}, html_url: "https://github.com/o/r/pull/7" }],
    "/repos/o/r/pulls/7/reviews": [200, [{ user: { login: "sam" }, state: "APPROVED", body: "" }]],
    "/repos/o/r/pulls/7": [200, { head: { ref: "fix", sha: "abc" }, base: { ref: "main" }, merged: false, mergeable: true, changed_files: 2, additions: 10, deletions: 3 }],
    "/repos/o/r/commits/abc/check-runs": [200, { check_runs: [{ name: "test", status: "completed", conclusion: "failure" }] }]
  });
  const pull = await github.readIssue(appKey("key"), "o/r", 7);
  assert.equal(pull.kind, "pull request");
  assert.deepEqual(pull.checks, [{ name: "test", status: "completed", result: "failure" }]);
  assert.equal(pull.reviews[0].state, "APPROVED");
  await assert.rejects(github.readIssue(appKey("key"), "not a repo", 1), { message: "Give the repository as owner/name, e.g. octocat/hello-world." });
});

test("GitHub: the week's summary puts what waits on the person first, then commits by repository", async (context) => {
  const calls = fakeApis(context, {
    "/user/": [404, {}],
    "/search/issues": [200, { total_count: 1, items: [{ repository_url: "https://api.github.com/repos/o/r", number: 4, title: "Review me", state: "open", user: { login: "sam" }, pull_request: {}, html_url: "https://github.com/o/r/pull/4", comments: 0 }] }],
    "/users/pat/events": [200, [
      { type: "PushEvent", repo: { name: "pat/site" }, created_at: "2026-10-26T10:00:00Z", payload: { size: 3, commits: [{ message: "Fix menu\n\nlong" }] } },
      { type: "PushEvent", repo: { name: "pat/notes" }, created_at: "2026-10-25T10:00:00Z", payload: { size: 1 } },
      { type: "ReleaseEvent", repo: { name: "pat/site" }, created_at: "2026-10-26T12:00:00Z", payload: { release: { tag_name: "v1.2", html_url: "https://github.com/pat/site/releases/v1.2" } } },
      { type: "PushEvent", repo: { name: "pat/old" }, created_at: "2026-10-01T10:00:00Z", payload: { size: 9 } }
    ]],
    "/user": [200, { login: "pat", html_url: "https://github.com/pat" }]
  });
  const week = await github.activity(appKey("key"), { since: "2026-10-20" });
  assert.equal(week.attention.length, 1, "the same pull request found by several searches is listed once");
  assert.equal(week.attention[0].why, "review requested");
  assert.equal(week.commits, 4);
  assert.deepEqual(week.byRepo.map((repo) => `${repo.repo}:${repo.commits}`), ["pat/site:3", "pat/notes:1"]);
  assert.deepEqual(week.byRepo[0].messages, ["Fix menu"]);
  assert.equal(week.releases[0].version, "v1.2");
  assert.ok(calls.some((call) => call.url.includes("mentions%3Apat+updated%3A%3E%3D2026-10-20")));
});

test("one address in two apps: named by app, listed with the app's name", async () => {
  const app = appWith([
    { id: 3, pluginId: "google-calendar", name: "", label: "pat@example.com", status: "connected" },
    { id: 9, pluginId: "outlook", name: "", label: "pat@example.com", status: "connected" }
  ]);
  const both = await connectedKeys(app, ["google-calendar", "outlook"], "calendar");
  assert.deepEqual(both.map((entry) => entry.account), ["Google Calendar: pat@example.com", "Outlook: pat@example.com"], "Google first, each named with its app");
  assert.equal((await connectedKey(app, ["google-calendar", "outlook"], "calendar", "the Google one")).key.token, "key-3");
  assert.equal((await connectedKey(app, ["google-calendar", "outlook"], "calendar", "Outlook pat@example.com")).key.token, "key-9");
  assert.equal((await connectedKeys(app, ["google-calendar", "outlook"], "calendar", "pat@example.com")).length, 2);
  await assert.rejects(connectedKey(app, ["google-calendar", "outlook"], "calendar", "work"), {
    message: "There's no connected calendar account called work. Connected: Google Calendar: pat@example.com; Outlook: pat@example.com. " +
      "Don't guess: ask which with ask_with_options (a card), listing these in words, by whose each is and its app, with an address only where two would otherwise read the same."
  });
});

// An action switched off for one app says so, never that the account is unknown: switched off for this home, so it
// wasn't run, and an owner or admin can switch it on, as Connect apps' own refusal says (integrationsService.js).
const SWITCHED_OFF = (apps) =>
  `This action is switched off for ${apps} in this home's Connect accounts, so it wasn't run; don't do it there, nor on its ` +
  "website. Say so plainly in one line, and that an owner or admin of the home can switch it on in Connect accounts (the app's " +
  "Tools). Don't blame the account and don't ask which account.";
test("an action switched off for the named account's app is reported as switched off", async () => {
  const rows = [
    { id: 8, pluginId: "gmail", name: "work", label: "pat@gmail.com", status: "connected" },
    { id: 13, pluginId: "outlook", name: "", label: "pat@outlook.com", status: "connected" }
  ];
  const app = (skip) => appWith(rows, skip);
  await assert.rejects(connectedKey(app(["gmail"]), ["gmail", "outlook"], "email", "Gmail: work · pat@gmail.com"), { message: SWITCHED_OFF("Gmail") });
  assert.equal((await connectedKey(app(["gmail"]), ["gmail", "outlook"], "email", "pat@outlook.com")).key.token, "key-13", "the other app still works");
  await assert.rejects(connectedKey(app(["gmail", "outlook"]), ["gmail", "outlook"], "email"), { message: SWITCHED_OFF("Gmail and Outlook") });
  await assert.rejects(connectedKey(app(["outlook"]), ["outlook"], "email"), { message: SWITCHED_OFF("Outlook") });
  await assert.rejects(connectedKey(app([]), ["gmail", "outlook"], "email", "nope"), {
    message: "There's no connected email account called nope. Connected: Gmail: work · pat@gmail.com; Outlook: pat@outlook.com. " +
      "Don't guess: ask which with ask_with_options (a card), listing these in words, by whose each is and its app, with an address only where two would otherwise read the same."
  });
});

// "Outlook: pat@gmail.com" is the Outlook one: the address's own domain doesn't name Gmail (D-42).
test("an app named in an address's domain isn't taken as naming that app", async () => {
  const app = appWith([
    { id: 8, pluginId: "gmail", name: "", label: "pat@gmail.com", status: "connected" },
    { id: 13, pluginId: "outlook", name: "", label: "pat@gmail.com", status: "connected" }
  ]);
  assert.equal((await connectedKey(app, ["gmail", "outlook"], "email", "Outlook: pat@gmail.com")).key.token, "key-13");
  assert.equal((await connectedKey(app, ["gmail", "outlook"], "email", "Gmail: pat@gmail.com")).key.token, "key-8");
  assert.equal((await connectedKeys(app, ["gmail", "outlook"], "email", "pat@gmail.com")).length, 2);
});

// Every app's requests wait their turn in the account's Request pace (D-96): each goes through the account's own fetch,
// whose pacer takes a turn for it, and none reaches the app any other way.
test("Gmail, Google Calendar, Contacts and Drive, Outlook and OneDrive send every request through the account's own paced fetch", async (context) => {
  const calls = fakeApis(context, {
    "/gmail/v1/users/me/messages?": [200, { messages: [] }],
    "/calendarList": [200, { items: [{ id: "primary", primary: true, timeZone: "UTC", summary: "Pat" }] }],
    "/calendars/primary/events": [200, { items: [] }],
    "people:searchContacts": [200, { results: [] }],
    "/drive/v3/files": [200, { files: [] }],
    "/mailFolders/inbox/messages": [200, { value: [] }],
    "/me/drive/recent": [200, { value: [{ id: "d1", name: "Notes.docx", file: {}, lastModifiedDateTime: "2026-11-19T08:00:00Z" }] }]
  });
  const uses = [
    ["Gmail", (key) => searchEmail(key, "from:air"), 1],
    ["Google Calendar", (key) => calendarEvents(key, { from: "2026-11-19", to: "2026-11-20", timeZone: "UTC" }), 2],
    ["Google Contacts", (key) => google.findContacts(key, "Ana"), 2],
    ["Google Drive", (key) => google.recentFiles(key, 5), 1],
    ["Outlook", (key) => microsoft.searchEmail(key, "in:inbox newer_than:7d"), 1],
    ["OneDrive", (key) => microsoft.recentFiles(key, 5), 1]
  ];
  // The pacer's clock stands still: each request books the account's next turn one spacing later.
  const NOW = Date.parse("2026-11-19T09:00:00Z");
  const { everyMs } = spacing({ requests: 6000, seconds: 60 }, paceOf({ pace: null }));
  for (const [app, use, requests] of uses) {
    const before = calls.length;
    const key = appKey(`key-${app}`, { app, now: () => NOW });
    await use(key);
    assert.equal(calls.length - before, requests, `${app} was asked`);
    assert.equal(key.sent, calls.length - before, `every ${app} request went through the account's paced fetch`);
    assert.equal(key.turns.rows.get(`key-${app}`)?.nextAt, new Date(NOW + requests * everyMs).toISOString(), `${app}'s requests took a turn each`);
  }
});

// Google asks for one empty search to warm its cache before searching, not one before each search: an account's key,
// made once for a reply, warms it once.
test("Google Contacts' warm-up search is sent once per key, and a new key sends its own", async (context) => {
  const calls = fakeApis(context, { "people:searchContacts": [200, { results: [] }] });
  const queries = () => calls.map((call) => new URL(call.url).searchParams.get("query"));
  const key = appKey("key-c", { app: "Google Contacts" });
  await google.findContacts(key, "Daniel Lee");
  await google.findContacts(key, "Daniel");
  assert.deepEqual(queries(), ["", "Daniel Lee", "Daniel"]);
  await google.findContacts(appKey("key-c", { app: "Google Contacts" }), "Daniel");
  assert.deepEqual(queries(), ["", "Daniel Lee", "Daniel", "", "Daniel"]);
});

// A warm-up Google turns away as busy isn't kept as done: once Google's wait is over, the key's next search warms again
// and searches, rather than giving the old busy answer.
test("a Google Contacts warm-up refused as busy is sent again by the key's next search", async (context) => {
  const routes = { "people:searchContacts": [429, { error: { message: "Too many requests" } }, { "retry-after": "120" }] };
  const calls = fakeApis(context, routes);
  const clock = pacerClock(context);
  const key = appKey("key-c", { app: "Google Contacts", clock });
  await assert.rejects(google.findContacts(key, "Ana"), { code: "integrations_app_busy" });
  routes["people:searchContacts"] = [200, { results: [] }];
  await clock.advance(120_000);
  assert.deepEqual(await google.findContacts(key, "Ana"), []);
  assert.deepEqual(calls.map((call) => new URL(call.url).searchParams.get("query")), ["", "", "Ana"]);
});

test("a busy Google or Microsoft answer stops at once and says when to try again; a short one is waited out once", async (context) => {
  const calls = fakeApis(context, {
    "/gmail/v1/users/me/messages?": [429, { error: { message: "Too many requests" } }, { "retry-after": "120" }],
    "people:searchContacts": [403, { error: { message: "Quota exceeded", errors: [{ reason: "rateLimitExceeded" }] } }],
    "/mailFolders/inbox/messages": [503, { error: { message: "Service unavailable" } }, { "retry-after": "30" }],
    "/me/sendMail": [503, { error: { message: "Service unavailable" } }, { "retry-after": "30" }]
  });

  const gmail = appKey("g", { app: "Gmail" });
  await assert.rejects(searchEmail(gmail, "from:air"), { code: "integrations_app_busy", message: "Gmail is busy: try again in 2 minutes. Nothing was done." });
  assert.equal(calls.length, 1, "a long wait is reported at once");
  await assert.rejects(searchEmail(gmail, "from:air"), { code: "integrations_app_busy" });
  assert.equal(calls.length, 1, "while Gmail asked to wait, nothing more is sent to it");

  // Google's rate-limit refusal asks for 5 seconds, waited out once on the pacer's clock.
  const contacts = appKey("c", { app: "Google Contacts", clock: pacerClock(context) });
  await assert.rejects(google.findContacts(contacts, "Ana"), { code: "integrations_app_busy", message: "Google Contacts is busy: try again in 5 seconds. Nothing was done." });
  assert.equal(calls.filter((call) => call.url.includes("searchContacts")).length, 2, "Google's rate-limit refusal is waited out once, then reported");

  const outlook = appKey("o", { app: "Outlook" });
  await assert.rejects(microsoft.searchEmail(outlook, "in:inbox"), { code: "integrations_app_busy", message: "Outlook is busy: try again in 30 seconds. Nothing was done." });
  // A 503 to a change may have been made: it's never sent again, and the caller says it isn't known whether it was.
  const sending = appKey("s", { app: "Outlook" });
  await assert.rejects(microsoft.sendEmail(sending, { to: ["ana@example.com"], subject: "Hi", text: "Hello" }), {
    message: "Microsoft had a problem just now, so it isn't known whether this was done. Say so plainly, and look at it in Microsoft " +
      "(read it again) before trying it again: trying again could do it twice.",
    person: "Microsoft had a problem just now, so it isn't known whether this was done. Look in Microsoft before trying again.",
    unsure: true
  });
  assert.equal(calls.filter((call) => call.url.includes("/me/sendMail")).length, 1);
});

// An app keeping a Google calendar in sync (D-214): its first read, then only what changed, a token Google forgot, and
// the notices it asks Google for.
test("a calendar's changes come from a sync token a page at a time, and a forgotten token says read it all again", async (context) => {
  const calls = fakeApis(context, {
    "syncToken=old": [410, { error: { code: 410, message: "Sync token is no longer valid, a full sync is required." } }],
    "pageToken=p2": [200, { items: [{ id: "e2", etag: "\"2\"", status: "cancelled" }], nextSyncToken: "t2" }],
    "syncToken=t1": [200, { items: [{ id: "e1", etag: "\"1\"", summary: "Dentist", start: { dateTime: "2030-03-04T15:00:00Z" }, end: { dateTime: "2030-03-04T15:30:00Z" } }], nextPageToken: "p2" }],
    "/calendars/family%40group/events?timeMin": [200, { items: [{ id: "e0", etag: "\"0\"", summary: "Fair", start: { date: "2030-03-01" }, end: { date: "2030-03-02" } }], nextSyncToken: "t1" }]
  });
  const first = await google.calendarChanges(appKey("key-1"), { calendarId: "family@group" });
  assert.deepEqual([first.syncToken, first.events.map((event) => [event.id, event.title, event.start])], ["t1", [["e0", "Fair", "2030-03-01"]]]);
  const next = await google.calendarChanges(appKey("key-1"), { calendarId: "family@group", syncToken: "t1" });
  assert.deepEqual([next.nextPageToken, next.syncToken, next.events.map((event) => [event.id, event.cancelled])], ["p2", "", [["e1", false]]], "one page, and where to go on");
  const last = await google.calendarChanges(appKey("key-1"), { calendarId: "family@group", syncToken: "t1", pageToken: "p2" });
  assert.deepEqual([last.nextPageToken, last.syncToken, last.events.map((event) => [event.id, event.cancelled])], ["", "t2", [["e2", true]]], "the last page gives the next sync token");
  assert.deepEqual(await google.calendarChanges(appKey("key-1"), { calendarId: "family@group", syncToken: "old" }), { expired: true, events: [], nextPageToken: "", syncToken: "" });
  assert.ok(calls.every((entry) => entry.auth === "Bearer key-1"));
});

// Google answers a sync token only for a read asked as the first was (its events.list: "all other query parameters should
// be the same as for the initial synchronization"): one event per occurrence of a repeating one, both times.
test("a calendar's changes since a sync token are asked as its first read was, one event per occurrence", async (context) => {
  const calls = fakeApis(context, {
    "syncToken=t1": [200, { items: [], nextSyncToken: "t2" }],
    "/calendars/family%40group/events?timeMin": [200, { items: [], nextSyncToken: "t1" }]
  });
  await google.calendarChanges(appKey("key-1"), { calendarId: "family@group" });
  await google.calendarChanges(appKey("key-1"), { calendarId: "family@group", syncToken: "t1" });
  const asked = calls.map((call) => Object.fromEntries(new URL(call.url).searchParams));
  assert.deepEqual(asked.map(({ timeMin: _from, ...rest }) => rest), [
    { singleEvents: "true", maxResults: "50" },
    { syncToken: "t1", singleEvents: "true", maxResults: "50" }
  ]);
});

// The Calendar app keeps the version Google answers a change with (D-215), so the change coming back is left alone.
test("a changed Google event answers its new version", async (context) => {
  fakeApis(context, {
    "/calendarList/primary": [200, { timeZone: "UTC" }],
    "/calendars/primary/events/e1": [200, { etag: "\"3181\"", summary: "Lunch", start: { dateTime: "2026-11-03T14:00:00Z", timeZone: "UTC" }, end: { dateTime: "2026-11-03T15:00:00Z" } }]
  });
  const changed = await google.changeCalendarEvent(appKey("key"), { eventId: "e1", start: "2026-11-03T14:00", timeZone: "UTC" });
  assert.equal(changed.etag, '"3181"');
});

test("an app asks Google for a calendar's notices at its webhook, and stops them", async (context) => {
  const calls = fakeApis(context, {
    "/events/watch": [200, { id: "ch-1", resourceId: "res-9", expiration: String(Date.UTC(2030, 2, 11)) }],
    "/channels/stop": [200, {}]
  });
  const watch = await google.watchCalendar(appKey("key-1"), { calendarId: "family@group", address: "https://copy.test/api/hooks/1.x", channelId: "ch-1", channelToken: "secret-1" });
  assert.deepEqual(watch, { channelId: "ch-1", resourceId: "res-9", ends: "2030-03-11T00:00:00.000Z" });
  assert.deepEqual(calls[0].body, { id: "ch-1", type: "web_hook", address: "https://copy.test/api/hooks/1.x", token: "secret-1", params: { ttl: "604800" } });
  assert.deepEqual(await google.stopWatching(appKey("key-1"), { channelId: "ch-1", resourceId: "res-9" }), { stopped: true });
  assert.deepEqual([calls[1].method, calls[1].body], ["POST", { id: "ch-1", resourceId: "res-9" }]);
});

// A Drive file that isn't there (deleted, or a wrong id) is missing, and a person told to sign Drive in again would do it
// for nothing: only Drive refusing a change for want of permission is the old access that signing in again mends (D-42).
test("a Drive file that isn't there is said to be missing, never that Drive must be signed in again", async (context) => {
  fakeApis(context, {
    "/files/gone": [404, { error: { message: "File not found: gone." } }],
    "/files/theirs": [403, { error: { message: "The user does not have sufficient permissions for this file." } }]
  });
  await assert.rejects(binFile(appKey("key"), "gone"), {
    message: "There's no file with that id in this Drive: it was deleted or moved to the bin, or the id is wrong. Find it again with drive_find or list_drive_files. Nothing was changed.",
    person: "That file isn't in your Google Drive any more, so nothing was changed."
  });
  await assert.rejects(binFile(appKey("key"), "theirs"), {
    message: "This Drive was connected before Mercbot asked for full Drive access, so it can only change files Mercbot made. Ask the person to sign Google Drive in again in Connect accounts."
  }, "a change Drive refuses for permission still says to sign in again");
});

// An answer Google or Microsoft gave no words for is said plainly, never as a bare status code.
test("a Google or Microsoft answer with no words of its own says what happened, without its status code", async (context) => {
  fakeApis(context, { "/calendarList": [503, {}], "/messages/m1": [400, {}], "graph.microsoft.com": [502, {}] });
  await assert.rejects(microsoft.readEmail(appKey("key"), "m2"), { message: "Microsoft had a problem just now. Try again in a few minutes." });
  await assert.rejects(calendarEvents(appKey("key"), { from: "2026-10-28", to: "2026-10-29", timeZone: "UTC" }), {
    message: "Google had a problem just now. Try again in a few minutes."
  });
  await assert.rejects(readEmail(appKey("key"), "m1"), { message: "Google refused this without saying why." });
});

// After "It wasn't sent:" a person reads a connected app's refusal in their own words (personWords), never the bot's
// instructions ("Say so plainly…", "ask with ask_with_options").
test("a connected account's refusals give the person their own words: switched off, no such account, several accounts", async () => {
  const rows = [
    { id: 1, pluginId: "gmail", name: "", label: "pat@example.com", status: "connected" },
    { id: 2, pluginId: "gmail", name: "work", label: "pat@work.example", status: "connected" }
  ];
  const app = (skip = []) => appWith(rows, skip);
  const said = async (work) => personWords(await work.then(() => null, (error) => error));
  assert.equal(await said(connectedKey(app(["gmail"]), ["gmail"], "Gmail")),
    "This is switched off for Gmail in this home's Connect accounts, so it wasn't done. An owner or admin can switch it on there.");
  assert.equal(await said(connectedKey(app(), ["gmail"], "Gmail", "home")),
    "There's no connected Gmail account called home. Connect accounts lists the ones there are.");
  assert.equal(await said(connectedKey(app(), ["gmail"], "Gmail")),
    "Several Gmail accounts are connected, and this didn't say which one to use. Ask the bot again, naming the account.");
});

// The calendar layer (D-246): an Outlook calendar kept in sync as a Google one is, in the same shapes, so an app treats
// both alike. Graph's calendarView delta reads a window a page at a time (`@odata.nextLink`), ends with the
// `@odata.deltaLink` to ask from next time, marks a removed event `@removed`, and answers 410 when it forgot the link.
test("an Outlook calendar's changes come a page at a time from its delta link, as a Google calendar's do", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 5, 9) });
  const month = "m24323~";
  const next = "https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$skiptoken=p2";
  const delta = "https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=t1";
  const calls = fakeApis(context, {
    "$deltatoken=old": [410, { error: { code: "SyncStateNotFound", message: "The sync state was not found." } }],
    "$skiptoken=p2": [200, { value: [{ id: "o2", "@removed": { reason: "deleted" } }], "@odata.deltaLink": delta }],
    "$deltatoken=t1": [200, { value: [], "@odata.deltaLink": delta }],
    "/calendars/cal-1/calendarView/delta?startDateTime": [200, {
      value: [
        { id: "o0", "@odata.etag": "W/\"0\"", subject: "Fair", isAllDay: true, start: { dateTime: "2030-03-01T00:00:00.0000000" }, end: { dateTime: "2030-03-02T00:00:00.0000000" }, location: { displayName: "Park" }, bodyPreview: "Bring hats" },
        { id: "o1", "@odata.etag": "W/\"1\"", subject: "Dentist", start: { dateTime: "2030-03-04T15:00:00.0000000" }, end: { dateTime: "2030-03-04T15:30:00.0000000" }, isCancelled: false }
      ],
      "@odata.nextLink": next
    }]
  });
  const first = await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1", pageSize: 20 });
  assert.deepEqual(first, {
    expired: false,
    nextPageToken: next,
    syncToken: "",
    events: [
      { id: "o0", etag: "W/\"0\"", cancelled: false, title: "Fair", start: "2030-03-01", end: "2030-03-02", location: "Park", description: "Bring hats" },
      { id: "o1", etag: "W/\"1\"", cancelled: false, title: "Dentist", start: "2030-03-04T15:00:00Z", end: "2030-03-04T15:30:00Z", location: "", description: "" }
    ]
  });
  assert.equal(calls[0].url, "https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?startDateTime=2026-11-05T09%3A00%3A00.000Z&endDateTime=2028-12-04T09%3A00%3A00.000Z",
    "a window a month back and two years ahead of the held clock, as Graph's delta asks");
  const last = await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1", pageToken: next });
  assert.deepEqual([last.nextPageToken, last.syncToken, last.events.map((event) => [event.id, event.cancelled])], ["", `${month}${delta}`, [["o2", true]]]);
  assert.deepEqual((await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1", syncToken: `${month}${delta}` })).events, []);
  assert.deepEqual(await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1", syncToken: `${month}${delta.replace("t1", "old")}` }), { expired: true, events: [], nextPageToken: "", syncToken: "" });
  assert.ok(calls.every((entry) => entry.auth === "Bearer key-1"));
});

// A sync or page token comes back from an app's script or a bot, and Outlook's are addresses: one naming anywhere but
// Graph itself answers `expired` before anything is sent, so the account's key never goes with it to another server and
// the calendar or book is read afresh (security pass, 2026-12-06: refused before; outlookDeltaPlaces.test.js has the rest).
test("an Outlook sync or page token that isn't Graph's own address reads afresh before the key goes anywhere", async (context) => {
  const calls = fakeApis(context, {});
  const elsewhere = [
    "https://evil.example/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=t1",
    "https://graph.microsoft.com.evil.example/v1.0/me/contacts/delta",
    "http://graph.microsoft.com/v1.0/me/contacts/delta?$deltatoken=t1"
  ];
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 5, 9) });
  const month = "m24323~";
  const expired = { expired: true, events: [], nextPageToken: "", syncToken: "" };
  for (const token of elsewhere) {
    assert.deepEqual(await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1", syncToken: `${month}${token}` }), expired, token);
    assert.deepEqual(await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1", pageToken: token }), expired, token);
    assert.deepEqual(await microsoft.contactChanges(appKey("key-1"), { bookId: "contacts", syncToken: token }), { expired: true, contacts: [], nextPageToken: "", syncToken: "" }, token);
  }
  assert.deepEqual(calls, [], "nothing was sent, with the key or without");
});

// An id the model gave goes into the address: "." or ".." there would be resolved away and reach another of the app's
// endpoints with the account's key, so it's refused before anything is sent (connectedApps.js `hasDotSegment`).
test("an id of \".\" or \"..\" is refused before the key goes anywhere, in Google and in Outlook", async (context) => {
  const calls = fakeApis(context, {});
  const refused = { message: "An id, name or folder can't be \".\" or \"..\"." };
  for (const id of ["..", "."]) {
    await assert.rejects(readEmail(appKey("key"), id), refused, `Gmail ${id}`);
    await assert.rejects(microsoft.readEmail(appKey("key"), id), refused, `Outlook ${id}`);
  }
  await assert.rejects(google.changeCalendarEvent(appKey("key"), { calendarId: "..", eventId: "e1", title: "x", timeZone: "UTC" }), refused, "a calendar's id");
  assert.deepEqual(calls, [], "nothing was sent");
});

// Graph answers a list a page at a time (`@odata.nextLink`): a person with more calendars than its first page holds has
// every one listed and read, never the first page's alone with the rest called free.
test("Outlook: every page of the person's calendars is listed and read", async (context) => {
  const lunch = { id: "o9", subject: "Lunch", start: { dateTime: "2026-11-03T02:00:00.0000000" }, end: { dateTime: "2026-11-03T03:00:00.0000000" } };
  const calls = fakeApis(context, {
    "/calendars/c11/calendarView": [200, { value: [lunch] }],
    "/calendarView": [200, { value: [] }],
    "/me/calendars-page-2": [200, { value: [{ id: "c11", name: "Team" }] }],
    "/me/calendars?": [200, { value: [{ id: "c1", name: "Calendar", isDefaultCalendar: true, canEdit: true }], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/calendars-page-2" }]
  });
  assert.deepEqual((await microsoft.listCalendars(appKey("key"))).map((calendar) => calendar.name), ["Calendar", "Team"]);
  const read = await microsoft.calendarEvents(appKey("key"), { from: "2026-11-03", to: "2026-11-04", timeZone: "Australia/Sydney" });
  assert.deepEqual([read.events.map((event) => `${event.calendar}: ${event.title}`), read.incomplete], [["Team: Lunch"], undefined]);
  assert.ok(calls.some((call) => call.url.includes("/calendars/c11/calendarView")));
});

test("Outlook: every page of the person's contact folders is an address book", async (context) => {
  fakeApis(context, {
    "/me/contactFolders-page-2": [200, { value: [{ id: "f2", displayName: "Family" }] }],
    "/me/contactFolders?": [200, { value: [{ id: "f1", displayName: "Suppliers" }], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/contactFolders-page-2" }]
  });
  assert.deepEqual((await microsoft.addressBooks(appKey("m"))).map((book) => book.id), ["contacts", "f1", "f2"]);
});

// Graph's delta keeps the stretch of its first read (a month back, two years ahead): a place from an earlier month reads
// the calendar whole again, so the stretch moves on and events past the first one's end still arrive (2026-12-05).
test("an Outlook calendar's place from an earlier month reads it whole again, so its stretch moves on", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 30, 9) });
  const delta = "https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=t1";
  const calls = fakeApis(context, {
    "$deltatoken=t1": [200, { value: [], "@odata.deltaLink": delta }],
    "/calendars/cal-1/calendarView/delta?startDateTime": [200, { value: [], "@odata.deltaLink": delta }]
  });
  const first = await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1" });
  assert.equal(first.syncToken, `m24323~${delta}`, "the place names the month its stretch was asked in");
  assert.equal((await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1", syncToken: first.syncToken })).expired, false);
  context.mock.timers.setTime(Date.UTC(2027, 0, 2, 9));
  assert.deepEqual(await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1", syncToken: first.syncToken }), { expired: true, events: [], nextPageToken: "", syncToken: "" });
  assert.deepEqual(await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1", syncToken: delta }), { expired: true, events: [], nextPageToken: "", syncToken: "" }, "a place kept before it was marked is read whole once");
  const again = await microsoft.calendarChanges(appKey("key-1"), { calendarId: "cal-1" });
  assert.equal(again.syncToken, `m24324~${delta}`);
  const stretch = new URL(calls.at(-1).url).searchParams;
  assert.deepEqual([stretch.get("startDateTime"), stretch.get("endDateTime")], ["2026-12-03T09:00:00.000Z", "2029-01-01T09:00:00.000Z"], "the new month's stretch");
  assert.equal(calls.length, 3, "nothing was asked for a place read whole again");
});

// A long Outlook conversation is read newest first, its newest 50 put oldest first, and says when older ones were left.
test("Outlook: a conversation's newest messages come oldest first, saying when older ones were left out", async (context) => {
  const message = (id, time) => ({ id, receivedDateTime: time, from: { emailAddress: { name: "Kim", address: "kim@example.com" } }, toRecipients: [], body: { content: id } });
  const calls = fakeApis(context, {
    "/messages/m3?$select=conversationId": [200, { conversationId: "c'1", subject: "Quote" }],
    "/messages?$filter": [200, { value: [message("m3", "2026-12-04T10:00:00Z"), message("m2", "2026-12-03T10:00:00Z")], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/messages?$skip=50" }]
  });
  const thread = await microsoft.readThread(appKey("key"), "m3");
  assert.deepEqual([thread.subject, thread.messages.map((entry) => entry.id), thread.incomplete], ["Quote", ["m2", "m3"], true]);
  const asked = new URL(calls[1].url).searchParams;
  assert.deepEqual([asked.get("$filter"), asked.get("$orderby"), asked.get("$top")],
    ["receivedDateTime ge 1900-01-01T00:00:00Z and conversationId eq 'c''1'", "receivedDateTime desc", "50"]);
});

// Google's calendar list and contact groups come a page at a time: every page is read.
test("Google: every page of the person's calendars is listed and read", async (context) => {
  const calls = fakeApis(context, {
    "/calendarList?maxResults=250&pageToken=p2": [200, { items: [{ id: "team@group", summary: "Team" }] }],
    "/calendarList?minAccessRole=reader&maxResults=250&pageToken=p2": [200, { items: [{ id: "team@group", summary: "Team" }] }],
    "/calendarList?": [200, { items: [{ id: "primary", primary: true, timeZone: "Australia/Perth", summary: "Pat" }], nextPageToken: "p2" }],
    "/calendars/team%40group/events": [200, { items: [{ id: "t1", summary: "Standup", start: { dateTime: "2026-11-04T09:00:00+08:00" }, end: { dateTime: "2026-11-04T09:15:00+08:00" } }] }],
    "/events": [200, { items: [] }]
  });
  assert.deepEqual((await google.listCalendars(appKey("g"))).map((calendar) => calendar.name), ["Pat", "Team"]);
  const read = await calendarEvents(appKey("g"), { from: "2026-11-04T00:00", to: "2026-11-05T00:00", timeZone: "UTC" });
  assert.deepEqual([read.events.map((event) => `${event.calendar}: ${event.title}`), read.incomplete], [["Team: Standup"], undefined]);
  assert.ok(calls.some((call) => call.url.includes("/calendars/team%40group/events")));
});

test("Google: every page of the person's contact groups is an address book", async (context) => {
  fakeApis(context, {
    "contactGroups?pageSize=1000&pageToken=p2": [200, { contactGroups: [{ resourceName: "contactGroups/b", formattedName: "Family", groupType: "USER_CONTACT_GROUP", memberCount: 4 }] }],
    "contactGroups?": [200, { contactGroups: [{ resourceName: "contactGroups/myContacts", formattedName: "My Contacts", groupType: "SYSTEM_CONTACT_GROUP", memberCount: 9 }], nextPageToken: "p2" }]
  });
  assert.deepEqual((await google.addressBooks(appKey("g"))).map((book) => book.id), ["contactGroups/myContacts", "contactGroups/b"]);
});

test("an app asks Outlook for a calendar's notices at its webhook, and stops them", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2030, 2, 1, 6) });
  const calls = fakeApis(context, {
    "/v1.0/subscriptions/sub-1": [200, {}],
    "/v1.0/subscriptions": [201, { id: "sub-1", resource: "/me/calendars/cal-1/events", expirationDateTime: "2030-03-04T00:00:00Z" }]
  });
  const watch = await microsoft.watchCalendar(appKey("key-1"), { calendarId: "cal-1", address: "https://copy.test/api/hooks/1.x", channelId: "ch-1", channelToken: "secret-1" });
  assert.deepEqual(watch, { channelId: "sub-1", resourceId: "/me/calendars/cal-1/events", ends: "2030-03-04T00:00:00.000Z" });
  assert.equal(calls[0].url, "https://graph.microsoft.com/v1.0/subscriptions");
  assert.deepEqual(calls[0].body, {
    changeType: "created,updated,deleted",
    notificationUrl: "https://copy.test/api/hooks/1.x",
    resource: "/me/calendars/cal-1/events",
    // 4,200 minutes on, within Graph's most for calendar events (4,230).
    expirationDateTime: "2030-03-04T04:00:00.000Z",
    clientState: "secret-1"
  });
  assert.deepEqual(await microsoft.stopWatching(appKey("key-1"), { channelId: "sub-1", resourceId: "/me/calendars/cal-1/events" }), { stopped: true });
  assert.deepEqual([calls[1].method, calls[1].url], ["DELETE", "https://graph.microsoft.com/v1.0/subscriptions/sub-1"]);
});

test("each provider's calendars come with their own colour, for the picker", async (context) => {
  fakeApis(context, {
    "googleapis.com/calendar/v3/users/me/calendarList": [200, { items: [{ id: "a@x", summary: "Family", backgroundColor: "#9fe1e7", accessRole: "owner", timeZone: "Australia/Perth" }] }],
    "graph.microsoft.com/v1.0/me/calendars": [200, { value: [{ id: "cal-1", name: "Work", hexColor: "#e74856", isDefaultCalendar: true, canEdit: true, owner: { address: "ana@example.com" } }] }]
  });
  assert.equal((await google.listCalendars(appKey("g")))[0].colour, "#9fe1e7");
  assert.equal((await microsoft.listCalendars(appKey("m")))[0].colour, "#e74856");
});

// The contacts layer: each provider lists its address books and what changed in one since a position, in one shape
// ({ id, etag, removed, name, firstName, lastName, emails, phones, organisation, role, address, birthday }), as the
// calendar layer's providers do.
test("Google's address books are its contact groups, and a group's contacts come a page at a time from a sync token", async (context) => {
  const calls = fakeApis(context, {
    "contactGroups?": [200, { contactGroups: [
      { resourceName: "contactGroups/myContacts", formattedName: "My Contacts", groupType: "SYSTEM_CONTACT_GROUP", memberCount: 3 },
      { resourceName: "contactGroups/starred", formattedName: "Starred", groupType: "SYSTEM_CONTACT_GROUP", memberCount: 1 },
      { resourceName: "contactGroups/abc", formattedName: "Work", groupType: "USER_CONTACT_GROUP", memberCount: 2 }
    ] }],
    "syncToken=old": [410, { error: { code: 410, status: "EXPIRED_SYNC_TOKEN", message: "Sync token is expired." } }],
    "pageToken=p2": [200, { connections: [
      { resourceName: "people/c2", etag: "e2", metadata: { deleted: true } },
      { resourceName: "people/c3", etag: "e3", names: [{ displayName: "Lee Park" }], memberships: [{ contactGroupMembership: { contactGroupResourceName: "contactGroups/myContacts" } }] }
    ], nextSyncToken: "s2" }],
    "people/me/connections?": [200, { connections: [{
      resourceName: "people/c1",
      etag: "e1",
      names: [{ displayName: "Ana Ruiz", givenName: "Ana", familyName: "Ruiz" }],
      emailAddresses: [{ value: "ana@example.com" }],
      phoneNumbers: [{ value: "+61 400 000 000" }],
      organizations: [{ name: "Acme", title: "Buyer" }],
      addresses: [{ formattedValue: "1 Main St, Perth" }],
      birthdays: [{ date: { year: 1990, month: 4, day: 7 } }],
      memberships: [{ contactGroupMembership: { contactGroupResourceName: "contactGroups/abc" } }]
    }], nextPageToken: "p2" }]
  });
  assert.deepEqual(await google.addressBooks(appKey("g")), [
    { id: "contactGroups/myContacts", name: "My Contacts", count: 3, primary: true },
    { id: "contactGroups/abc", name: "Work", count: 2, primary: false }
  ]);
  const first = await google.contactChanges(appKey("g"), { bookId: "contactGroups/abc", pageSize: 20 });
  assert.deepEqual(first, {
    expired: false,
    nextPageToken: "p2",
    syncToken: "",
    contacts: [{ id: "people/c1", etag: "e1", removed: false, name: "Ana Ruiz", firstName: "Ana", lastName: "Ruiz", emails: ["ana@example.com"], phones: ["+61 400 000 000"], organisation: "Acme", role: "Buyer", address: "1 Main St, Perth", birthday: "1990-04-07" }]
  });
  assert.match(calls.find((entry) => entry.url.includes("people/me/connections")).url, /requestSyncToken=true/u);
  const next = await google.contactChanges(appKey("g"), { bookId: "contactGroups/abc", pageToken: "p2" });
  assert.deepEqual([next.syncToken, next.contacts.map((contact) => [contact.id, contact.removed])], ["s2", [["people/c2", true], ["people/c3", true]]],
    "a deleted contact, and one no longer in the group, leave the book");
  assert.deepEqual(await google.contactChanges(appKey("g"), { bookId: "contactGroups/abc", syncToken: "old" }), { expired: true, contacts: [], nextPageToken: "", syncToken: "" });
});

test("Outlook's address books are its contact folders, its main Contacts first, and a folder's contacts come from its delta link", async (context) => {
  const delta = "https://graph.microsoft.com/v1.0/me/contacts/delta?$deltatoken=t1";
  fakeApis(context, {
    "/me/contactFolders?": [200, { value: [{ id: "f1", displayName: "Suppliers" }] }],
    "$deltatoken=gone": [410, { error: { code: "SyncStateNotFound", message: "gone" } }],
    "/me/contacts/delta": [200, { value: [
      { id: "o1", "@odata.etag": "W/\"1\"", displayName: "Kim Lee", givenName: "Kim", surname: "Lee", emailAddresses: [{ address: "kim@work.example" }], mobilePhone: "+61 411", businessPhones: ["+61 8 9000"], companyName: "Fabrikam", jobTitle: "CTO", businessAddress: { street: "2 High St", city: "Perth" }, birthday: "1985-11-02T00:00:00Z" },
      { id: "o2", "@removed": { reason: "deleted" } }
    ], "@odata.deltaLink": delta }]
  });
  assert.deepEqual(await microsoft.addressBooks(appKey("m")), [
    { id: "contacts", name: "Contacts", count: null, primary: true },
    { id: "f1", name: "Suppliers", count: null, primary: false }
  ]);
  const read = await microsoft.contactChanges(appKey("m"), { bookId: "contacts" });
  assert.deepEqual(read, {
    expired: false,
    nextPageToken: "",
    syncToken: delta,
    contacts: [
      { id: "o1", etag: "W/\"1\"", removed: false, name: "Kim Lee", firstName: "Kim", lastName: "Lee", emails: ["kim@work.example"], phones: ["+61 411", "+61 8 9000"], organisation: "Fabrikam", role: "CTO", address: "2 High St, Perth", birthday: "1985-11-02" },
      { id: "o2", etag: "", removed: true, name: "", firstName: "", lastName: "", emails: [], phones: [], organisation: "", role: "", address: "", birthday: "" }
    ]
  });
  assert.deepEqual(await microsoft.contactChanges(appKey("m"), { bookId: "contacts", syncToken: delta.replace("t1", "gone") }), { expired: true, contacts: [], nextPageToken: "", syncToken: "" });
});

// A new event made by the calendar layer (D-253): in the calendar chosen for it, at its moment in UTC, its id and version
// answered so the event here links to it.
test("an event is added to a chosen calendar at a UTC moment, in Google and in Outlook, its id and version answered", async (context) => {
  const calls = fakeApis(context, {
    "/calendarList/family%40group": [200, { timeZone: "Europe/Rome" }],
    "/calendars/family%40group/events?": [200, { id: "g-9", etag: "\"7\"", summary: "Swim", start: { dateTime: "2030-03-04T16:00:00+01:00" } }],
    "/me/calendars/cal-1/events": [200, { id: "o-9", changeKey: "ck-1", subject: "Swim", start: { dateTime: "2030-03-04T15:00:00" } }]
  });
  const made = await addCalendarEvent(appKey("key"), { calendarId: "family@group", title: "Swim", start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z", timeZone: "UTC" });
  assert.deepEqual([made.id, made.etag], ["g-9", "\"7\""]);
  assert.equal(calls.find((call) => call.method === "POST").body.start.dateTime, "2030-03-04T15:00:00Z");
  const outlook = await microsoft.addCalendarEvent(appKey("key"), { calendarId: "cal-1", title: "Swim", start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z", timeZone: "UTC" });
  assert.deepEqual([outlook.id, outlook.etag], ["o-9", "ck-1"]);
  assert.deepEqual(calls.filter((call) => call.method === "POST")[1].body.start, { dateTime: "2030-03-04T15:00:00.000", timeZone: "UTC" });
});

// The contacts layer's write-through (D-253): a contact changed in its book keeps what the home doesn't keep there (its
// other emails and phones), at the version it was just read at; one added goes to its group; one removed is deleted.
const ANA = {
  resourceName: "people/c1",
  etag: "e1",
  names: [{ displayName: "Ana Ruiz", givenName: "Ana", familyName: "Ruiz" }],
  emailAddresses: [{ value: "ana@old.example", type: "work" }, { value: "ana@home.example" }],
  phoneNumbers: [{ value: "+34 600" }],
  memberships: [{ contactGroupMembership: { contactGroupResourceName: "contactGroups/myContacts" } }]
};

/** Google Contacts' stand-in for Ana (people/c1) and a new contact, Bo (people/c9): every request kept. */
const contactsApi = (context) => fakeApis(context, {
  "people/c1:updateContact": [200, { ...ANA, etag: "e2", emailAddresses: [{ value: "ana@new.example", type: "work" }, { value: "ana@home.example" }] }],
  "people/c1:deleteContact": [200, {}],
  "people:createContact": [200, { resourceName: "people/c9", etag: "n1", names: [{ displayName: "Bo" }], memberships: [{ contactGroupMembership: { contactGroupResourceName: "contactGroups/work" } }] }],
  "people/c1?personFields": [200, ANA]
});

test("a contact changed in Google keeps its other emails, at the version it was just read at", async (context) => {
  const calls = contactsApi(context);
  const changed = await google.updateContact(appKey("key"), { contactId: "people/c1", changes: { email: "ana@new.example", role: "CEO" } });
  const patch = calls.find((call) => call.method === "PATCH");
  assert.match(patch.url, /people\/c1:updateContact\?updatePersonFields=emailAddresses,organizations&/u);
  assert.deepEqual([patch.body.etag, patch.body.emailAddresses, patch.body.organizations], ["e1", [{ value: "ana@new.example", type: "work" }, { value: "ana@home.example" }], [{ name: "", title: "CEO" }]]);
  assert.equal(patch.body.phoneNumbers, undefined, "what didn't change isn't sent");
  assert.deepEqual([changed.id, changed.etag, changed.emails], ["people/c1", "e2", ["ana@new.example", "ana@home.example"]]);
});

test("a contact added in Google goes to its group", async (context) => {
  const calls = contactsApi(context);
  const made = await google.createContact(appKey("key"), { bookId: "contactGroups/work", changes: { name: "Bo", email: "bo@example.com" } });
  const post = calls.find((call) => call.method === "POST");
  assert.deepEqual([post.body.memberships, post.body.emailAddresses, made.id], [[{ contactGroupMembership: { contactGroupResourceName: "contactGroups/work" } }], [{ value: "bo@example.com" }], "people/c9"]);
});

test("a contact removed in Google is deleted", async (context) => {
  const calls = contactsApi(context);
  assert.deepEqual(await google.deleteContact(appKey("key"), { contactId: "people/c1" }), { id: "people/c1", removed: true });
  assert.equal(calls.at(-1).method, "DELETE");
});

test("an Outlook contact changed keeps its other emails and phones, its first phone where it was; added to a folder", async (context) => {
  const contact = { id: "o1", changeKey: "k1", displayName: "Ana Ruiz", emailAddresses: [{ address: "ana@old.example", name: "Ana" }, { address: "ana@home.example" }], businessPhones: ["+34 600", "+34 601"] };
  const calls = fakeApis(context, {
    "/me/contacts/o1": [200, { ...contact, changeKey: "k2" }],
    "/me/contactFolders/f1/contacts": [200, { id: "o9", changeKey: "n1", displayName: "Bo" }]
  });
  const changed = await microsoft.updateContact(appKey("key"), { contactId: "o1", changes: { email: "ana@new.example", phone: "+34 700" } });
  const patch = calls.find((call) => call.method === "PATCH");
  assert.deepEqual(patch.body, { emailAddresses: [{ address: "ana@new.example", name: "Ana" }, { address: "ana@home.example" }], businessPhones: ["+34 700", "+34 601"] });
  assert.equal(changed.etag, "k2");
  const made = await microsoft.createContact(appKey("key"), { bookId: "f1", changes: { name: "Bo" } });
  assert.deepEqual([calls.find((call) => call.method === "POST").body, made.id], [{ displayName: "Bo" }, "o9"]);
});

test("Gmail's new mail since a position: none starts now, then its history oldest first, a page at a time, a forgotten one starting again", async (context) => {
  const metadata = (id, subject) => ({ id, threadId: `t-${id}`, internalDate: "1764842400000", snippet: `${subject}…`, labelIds: ["INBOX", "UNREAD"], payload: { headers: [{ name: "From", value: "Kim <kim@example.com>" }, { name: "Subject", value: subject }] } });
  const calls = fakeApis(context, {
    "/profile": [200, { historyId: "500" }],
    "startHistoryId=1&": [404, { error: { message: "Requested entity was not found." } }],
    "pageToken=p2": [200, { history: [{ messagesAdded: [{ message: { id: "m3", labelIds: ["INBOX"] } }] }], historyId: "520" }],
    "/history?": [200, { history: [{ messagesAdded: [{ message: { id: "m1", labelIds: ["INBOX", "UNREAD"] } }, { message: { id: "m2", labelIds: ["SENT"] } }] }], nextPageToken: "p2", historyId: "510" }],
    "/messages/m1": [200, metadata("m1", "Quote")],
    "/messages/m3": [404, { error: { message: "Requested entity was not found." } }]
  });
  const key = appKey("key-1");

  assert.deepEqual(await google.mailArrived(key, {}), { messages: [], position: "500", more: false });
  const first = await google.mailArrived(key, { position: "500" });
  assert.deepEqual(first, {
    messages: [{ id: "m1", threadId: "t-m1", from: "Kim <kim@example.com>", to: "", subject: "Quote", received: "2025-12-04T10:00:00.000Z", snippet: "Quote…", unread: true }],
    position: "500|p2",
    more: true
  });
  const history = new URL(calls.find((call) => call.url.includes("/history?")).url).searchParams;
  assert.deepEqual([history.get("startHistoryId"), history.get("historyTypes"), history.get("labelId")], ["500", "messageAdded", "INBOX"]);
  assert.ok(!calls.some((call) => call.url.includes("/messages/m2")), "a message added to another label isn't read");

  // The page left part way, then the end: a message deleted since it arrived is left out; the position is the history's latest.
  assert.deepEqual(await google.mailArrived(key, { position: first.position }), { messages: [], position: "520", more: false });
  assert.deepEqual(await google.mailArrived(key, { position: "1" }), { messages: [], position: "500", more: false, expired: true });
});

test("Outlook's new mail since a position: oldest first by time, those already handed out at the same time left out", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 4, 9, 30) });
  const at = (id, time) => ({ id, conversationId: `c-${id}`, subject: id, receivedDateTime: time, bodyPreview: "", isRead: id === "a3", from: { emailAddress: { name: "Kim", address: "kim@example.com" } }, toRecipients: [{ emailAddress: { address: "pat@example.com" } }] });
  const calls = fakeApis(context, {
    "/mailFolders/inbox/messages": [200, { value: [at("a1", "2026-12-04T10:00:00Z"), at("a2", "2026-12-04T10:00:00Z"), at("a3", "2026-12-04T10:05:00Z"), at("a4", "2026-12-04T10:06:00Z")] }]
  });
  const key = appKey("key-1");

  const start = await microsoft.mailArrived(key, {});
  assert.deepEqual(start, { messages: [], position: "2026-12-04T09:30:00.000Z|", more: false }, "none: starts now, with nothing");

  const read = await microsoft.mailArrived(key, { position: "2026-12-04T10:00:00.000Z|a1", pageSize: 2 });
  assert.deepEqual([read.messages.map((message) => message.id), read.more, read.position], [["a2", "a3"], true, "2026-12-04T10:05:00.000Z|a3"]);
  assert.deepEqual(read.messages[1], { id: "a3", threadId: "c-a3", from: "Kim <kim@example.com>", to: "pat@example.com", subject: "a3", received: "2026-12-04T10:05:00.000Z", snippet: "", unread: false });
  const asked = new URL(calls.at(-1).url);
  assert.deepEqual(
    [asked.searchParams.get("$filter"), asked.searchParams.get("$orderby"), asked.searchParams.get("$top")],
    ["receivedDateTime ge 2026-12-04T10:00:00.000Z", "receivedDateTime asc", "4"]
  );

  // A page ending at the position's own time keeps every id handed out at it.
  const same = await microsoft.mailArrived(key, { position: "2026-12-04T10:00:00.000Z|a1", pageSize: 1 });
  assert.deepEqual([same.messages.map((message) => message.id), same.position], [["a2"], "2026-12-04T10:00:00.000Z|a1,a2"]);
  await assert.rejects(microsoft.mailArrived(key, { position: "yesterday" }), { message: "That isn't a position a mail read answered: start again with none." });
});

// A page of new mail reads its messages' summaries in one batch request (googleApi.js `batchGet`), never one request for
// each: as many requests to Gmail, and turns of the account's Request pace (D-96), for 40 messages as for 2.
test("Gmail's new mail asks Google as often for 40 messages as for 2", async (context) => {
  const asked = async (count) => {
    const ids = Array.from({ length: count }, (_, index) => `m${index + 1}`);
    const calls = fakeApis(context, {
      "/history?": [200, { history: ids.map((id) => ({ messagesAdded: [{ message: { id, labelIds: ["INBOX"] } }] })), historyId: "900" }],
      "/messages/": [200, { threadId: "t", internalDate: "1764842400000", snippet: "", labelIds: ["INBOX"], payload: { headers: [{ name: "Subject", value: "Order" }] } }]
    });
    const key = appKey(`key-${count}`);
    const read = await google.mailArrived(key, { position: "500", pageSize: 50 });
    return [read.messages.length, read.messages.at(-1).id, key.sent, calls.filter((call) => call.batched).length];
  };
  assert.deepEqual(await asked(2), [2, "m2", 2, 2]);
  assert.deepEqual(await asked(40), [40, "m40", 2, 40]);
});

// Outlook's new mail is one request whatever the position holds: the ids already handed out at its time are asked again
// with the page ($top grows by them), never read one at a time.
test("Outlook's new mail asks Graph once for a position holding 40 ids at its time, as for 2", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 4, 11) });
  const at = (id) => ({ id, conversationId: "c", subject: id, receivedDateTime: "2026-12-04T10:00:00Z", bodyPreview: "", isRead: false, from: { emailAddress: { name: "Kim", address: "kim@example.com" } }, toRecipients: [] });
  const asked = async (count) => {
    const seen = Array.from({ length: count }, (_, index) => `s${index}`);
    const calls = fakeApis(context, { "/mailFolders/inbox/messages": [200, { value: [...seen, "n1"].map(at) }] });
    const key = appKey(`outlook-${count}`);
    const read = await microsoft.mailArrived(key, { position: `2026-12-04T10:00:00.000Z|${seen.join(",")}`, pageSize: 25 });
    return [read.messages.map((message) => message.id), key.sent, new URL(calls.at(-1).url).searchParams.get("$top")];
  };
  assert.deepEqual(await asked(2), [["n1"], 1, "28"]);
  assert.deepEqual(await asked(40), [["n1"], 1, "66"]);
});

// A search's, a recent read's and the drafts list's messages are read in one batch request (googleApi.js `batchGet`),
// never one request for each: as many requests to Gmail for a full page (10 messages) as for 2.
test("Gmail's search, recent mail and drafts list ask Google as often for a full page as for 2", async (context) => {
  const routes = {
    "/messages?": [200, { messages: [] }],
    "/drafts?": [200, { drafts: [] }],
    "/messages/": [200, { internalDate: "1764842400000", labelIds: [], payload: { headers: [{ name: "Subject", value: "Order" }] } }],
    "/drafts/": [200, { message: { payload: { headers: [{ name: "Subject", value: "Draft" }] } } }]
  };
  const calls = fakeApis(context, routes);
  const asked = async (count) => {
    const ids = Array.from({ length: count }, (_, index) => ({ id: `m${index + 1}` }));
    routes["/messages?"] = [200, { messages: ids }];
    routes["/drafts?"] = [200, { drafts: ids }];
    const counts = [];
    for (const read of [(key) => searchEmail(key, "from:kim"), (key) => google.recentEmails(key, new Date(Date.UTC(2025, 0, 1))), (key) => google.listDrafts(key)]) {
      const key = appKey(`k-${count}-${counts.length}`);
      const found = await read(key);
      counts.push([found.length, found.at(-1).id, found.at(-1).subject, key.sent]);
    }
    return counts;
  };
  assert.deepEqual(await asked(2), [[2, "m2", "Order", 2], [2, "m2", "Order", 2], [2, "m2", "Draft", 2]]);
  assert.deepEqual(await asked(10), [[10, "m10", "Order", 2], [10, "m10", "Order", 2], [10, "m10", "Draft", 2]]);
  assert.equal(calls.filter((call) => call.batched).length, 3 * (2 + 10), "every message was read, in its batch");
});
