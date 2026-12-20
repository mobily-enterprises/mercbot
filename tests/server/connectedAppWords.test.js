import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { createAppConnected } from "../../packages/bots/src/server/appConnected.js";
import { ConnectedAppError } from "../../packages/bots/src/server/connectedApps.js";
import { MAIL_ACTIONS } from "../../packages/bots/src/server/mailTools.js";
import * as google from "../../packages/bots/src/server/googleApps.js";
import * as microsoft from "../../packages/bots/src/server/microsoftApps.js";
import { ranOut } from "../../packages/integrations/src/server/tokenRenewal.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf, appKey } from "../support/appKey.mjs";
import { installFetch, routeFetch } from "../support/routeFetch.mjs";
import gmailPlugin from "../../plugins/gmail/plugin.json" with { type: "json" };
import googleCalendarPlugin from "../../plugins/google-calendar/plugin.json" with { type: "json" };

// What a bot and a person read when Google or Microsoft doesn't answer, answers with its own trouble, or a sign-in ran
// out: Mercbot's words, which say what happened and what to do, never fetch's ("fetch failed") or the app's own ("Backend
// Error"); and a change that may have been made all the same is never said not to have been.

const unreachedFor = (app) => `${app} couldn't be reached just now, so nothing was done. Say so plainly; it's worth trying again in a few minutes, not over and over now.`;
const lateFor = (app) => `${app} didn't answer in time, so nothing was done. Say so plainly; it's worth trying again in a few minutes, not over and over now.`;
const unsureFor = (what, app) => ({
  message: `${what}, so it isn't known whether this was done. Say so plainly, and look at it in ${app} (read it again) before trying it again: trying again could do it twice.`,
  person: `${what}, so it isn't known whether this was done. Look in ${app} before trying again.`,
  unsure: true
});
const troubleFor = (app) => `${app} had a problem just now. Try again in a few minutes.`;

// What fetch throws when the app's address isn't found, when the request's own wait runs out, and when the connection drops.
const notFound = () => new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo ENOTFOUND gmail.googleapis.com"), { code: "ENOTFOUND" }) });
const timedOut = () => new DOMException("The operation was aborted due to timeout", "TimeoutError");
const dropped = () => new TypeError("fetch failed", { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) });

/**
 * Google's and Graph's stand-in: each request answered by the first "METHOD part" or "part" route it matches, kept as
 * "METHOD address".
 */
const fakeApps = (context, routes) => routeFetch(context, routes, { record: ({ method, url }) => `${method} ${url}` });

const MAIL = { to: ["ana@example.com"], subject: "Lunch", text: "1pm?" };

test("a Google or Microsoft request that got no answer says so in words, never fetch's own", async (context) => {
  let thrown = notFound;
  fakeApps(context, { "": () => Promise.reject(thrown()) });
  await assert.rejects(google.readEmail(appKey("k"), "m1"), {
    message: unreachedFor("Google"),
    person: "Google couldn't be reached just now, so nothing was done. Try again in a few minutes."
  });
  await assert.rejects(microsoft.readEmail(appKey("k"), "m1"), { message: unreachedFor("Microsoft") });
  await assert.rejects(google.sendEmail(appKey("k"), MAIL), { message: unreachedFor("Google") }, "a send that never got there wasn't made");

  thrown = timedOut;
  await assert.rejects(google.searchEmail(appKey("k"), "from:air"), { message: lateFor("Google") });
  await assert.rejects(microsoft.searchEmail(appKey("k"), "in:inbox"), { message: lateFor("Microsoft") });
  await assert.rejects(google.sendEmail(appKey("k"), MAIL), unsureFor("Google didn't answer in time", "Google"));
  await assert.rejects(microsoft.sendEmail(appKey("k"), MAIL), unsureFor("Microsoft didn't answer in time", "Microsoft"));

  thrown = dropped;
  await assert.rejects(google.createDraft(appKey("k"), MAIL), unsureFor("Google didn't answer in time", "Google"), "a dropped connection may have made it");
  await assert.rejects(google.listDrafts(appKey("k")), { message: lateFor("Google") });
});

test("an answer cut off part way is never read as an empty one", async (context) => {
  const cut = () => new Response(new ReadableStream({
    start(stream) {
      stream.enqueue(new TextEncoder().encode("{\"messages\":["));
      stream.error(timedOut());
    }
  }), { status: 200 });
  fakeApps(context, { "": cut });
  await assert.rejects(google.searchEmail(appKey("k"), "from:air"), { message: lateFor("Google") });
  await assert.rejects(microsoft.searchEmail(appKey("k"), "in:inbox"), { message: lateFor("Microsoft") });
});

test("Google's and Microsoft's own trouble is said in Mercbot's words, and a change it hit may have been made", async (context) => {
  fakeApps(context, {
    "GET https://gmail.googleapis.com": [500, { error: { message: "Backend Error" } }],
    "POST https://gmail.googleapis.com": [500, { error: { message: "Backend Error" } }],
    "POST https://graph.microsoft.com/v1.0/me/sendMail": [500, { error: { code: "UnknownError", message: "" } }],
    "POST https://graph.microsoft.com/v1.0/$batch": [500, { error: { code: "UnknownError", message: "Internal error" } }]
  });
  await assert.rejects(google.readEmail(appKey("k"), "m1"), { message: troubleFor("Google"), status: 500 });
  await assert.rejects(google.sendEmail(appKey("k"), MAIL), { ...unsureFor("Google had a problem just now", "Google"), status: 500 });
  await assert.rejects(microsoft.sendEmail(appKey("k"), MAIL), unsureFor("Microsoft had a problem just now", "Microsoft"));
  // A label's first step reads the messages' categories in one $batch: a read, so nothing was done.
  await assert.rejects(microsoft.organiseEmails(appKey("k"), ["m1", "m2"], { action: "label", label: "Trips" }), { message: troubleFor("Microsoft") });
});

test("a OneDrive upload or download that got no answer says so in words", async (context) => {
  let upload = () => Promise.reject(timedOut());
  fakeApps(context, {
    "createUploadSession": [200, { uploadUrl: "https://upload.onedrive.example/session-1" }],
    "upload.onedrive.example": () => upload(),
    "/content": () => Promise.reject(notFound()),
    "/drive/items/D4648F06C91D9D3D!54927": [200, { id: "D4648F06C91D9D3D!54927", name: "notes.txt" }]
  });
  const file = { name: "notes.txt", data: Buffer.from("hello") };
  await assert.rejects(microsoft.saveFile(appKey("k"), file), unsureFor("Microsoft didn't answer in time", "Microsoft"));
  upload = async () => new Response(JSON.stringify({ error: { code: "serviceNotAvailable", message: "Service Unavailable" } }), { status: 503 });
  await assert.rejects(microsoft.saveFile(appKey("k"), file), unsureFor("Microsoft had a problem just now", "Microsoft"));
  await assert.rejects(microsoft.downloadFile(appKey("k"), "D4648F06C91D9D3D!54927"), { message: unreachedFor("Microsoft") });
});

test("a label or folder that isn't there names the tool that lists them", async (context) => {
  fakeApps(context, {
    "/gmail/v1/users/me/labels": [200, { labels: [{ id: "INBOX", name: "INBOX", type: "system" }] }],
    "/mailFolders?": [200, { value: [{ id: "f1", displayName: "Inbox" }] }]
  });
  const said = (name) => `There's no ${name} called Nope in this mailbox; mail_account's labels lists them.`;
  await assert.rejects(google.organiseEmails(appKey("k"), ["m1"], { action: "label", label: "Nope" }), { message: said("label") });
  await assert.rejects(microsoft.organiseEmails(appKey("k"), ["m1"], { action: "move", label: "Nope" }), { message: said("folder") });
});

// Bot 3's turn for person 7 in its private chat 5 of home 1, its seat there 11.
const SEAT = Object.freeze({ id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } });

/**
 * The turn's tools, Pat's (user 7), with Pat's accounts of `plugin` connected, whose key `accessToken` hands over: the
 * turn is Pat's, so the accounts are their own (D-311 asks first only on one someone else connected).
 */
function toolsWith(plugin, accessToken = async () => accessOf("k")) {
  const integrations = {
    reachableAccounts: async (_options, { pluginIds = [] } = {}) =>
      (pluginIds.includes(plugin) ? [{ id: "1", pluginId: plugin, name: "", label: "pat@example.com", status: "connected", userId: "7" }] : []),
    connections: { accessToken }
  };
  const call = { context: { actor: { id: "7" } } };
  return buildTools(turnDoubles({ approvals: { decide: async () => "allow" }, computer: null, integrations, seat: SEAT, call })).tools;
}

test("a bot is told in words when an account's sign-in ran out, never handed the error", async () => {
  const tools = toolsWith("gmail", async () => {
    throw ranOut({ name: "Google" });
  });
  assert.deepEqual(await tools.searchEmail.execute({ query: "from:air" }), {
    error: "The Google sign-in has run out; sign in again from Connect apps."
  });
});

test("a mailbox that doesn't answer for two minutes is the bot's answer in words, never a thrown error", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  fakeApps(context, { "": () => new Promise(() => {}) });
  const tools = toolsWith("gmail");
  const answer = tools.searchEmail.execute({ query: "from:air" });
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  context.mock.timers.tick(2 * 60 * 1000);
  assert.deepEqual(await answer, {
    error: "Searching email is still going after two minutes and may yet finish. Look at what it was changing before you try it again."
  });
});

// Calendar reads and adds (calendarTools.js) against Google's stand-in.
const CALENDAR_LIST = [200, { items: [{ id: "primary", summary: "Pat", primary: true, timeZone: "Australia/Perth" }, { id: "fam", summary: "Family" }] }];
const STANDUP = { id: "a", summary: "Standup", start: { dateTime: "2026-11-04T09:00:00+08:00" }, end: { dateTime: "2026-11-04T09:15:00+08:00" } };
const ONE_ZONE =
  "Times are in the person's own zone, named in sayTimesAs; never ask which time zone they mean, even when their browser or an account says UTC.";
const UNREAD =
  "Some calendars couldn't be read just now (unreadCalendars names them), so the list may be missing their events: name them plainly, never call a time free or say an event isn't there because of them, and offer to look again in a few minutes.";

test("a calendar that couldn't be read is named to the bot as unread, never put down to too many events", async (context) => {
  fakeApps(context, {
    "/calendarList": CALENDAR_LIST,
    "/calendars/primary/events": [200, { items: [STANDUP] }],
    "/calendars/fam/events": [500, { error: { message: "Backend Error" } }]
  });
  const tools = toolsWith("google-calendar");
  const listed = await tools.calendarEvents.execute({ from: "2026-11-04T00:00", to: "2026-11-05T00:00", timezone: "Australia/Perth" });
  assert.equal(listed.howToAnswer, `${ONE_ZONE} ${UNREAD}`);
  const free = await tools.calendarInfo.execute({ action: "availability", from: "2026-11-04T08:00", to: "2026-11-04T10:00", timezone: "Australia/Perth" });
  assert.equal(free.howToAnswer, `${ONE_ZONE} ${UNREAD}`);
  const found = await tools.calendarInfo.execute({ action: "search", words: "standup", from: "2026-11-04T00:00", to: "2026-11-05T00:00", timezone: "Australia/Perth" });
  assert.equal(found.howToAnswer, UNREAD);
});

test("an event's start or end that isn't a local time is refused in words before any calendar is asked", () => {
  const tools = toolsWith("google-calendar");
  const said = (tool, input) => tool.inputSchema.safeParse(input).error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  const words = "a local time, e.g. 2026-10-28T09:00";
  assert.deepEqual(said(tools.addCalendarEvent, { title: "Lunch", start: "next Tuesday 1pm", timezone: "Australia/Perth" }), [`start: ${words}`]);
  assert.deepEqual(said(tools.addCalendarEvent, { title: "Lunch", start: "2026-11-04T13:00", end: "2026-11-04 2pm local", timezone: "Australia/Perth" }), [`end: ${words}`]);
  // A moment with its offset, or in UTC, is a time itself, as the calendar layer gives its events' (D-253).
  assert.equal(said(tools.changeCalendarEvent, { eventId: "a", start: "2026-11-04T13:00+08:00", timezone: "Australia/Perth" }), undefined);
  assert.equal(said(tools.addCalendarEvent, { title: "Lunch", start: "2026-11-04T13:00", end: "2026-11-04T14:00:00", timezone: "Australia/Perth" }), undefined);
});

test("an event that would end before it starts is refused in words, and nothing is added", async (context) => {
  const calls = fakeApps(context, { "/calendarList": CALENDAR_LIST });
  const tools = toolsWith("google-calendar");
  const answer = await tools.addCalendarEvent.execute({ title: "Lunch", start: "2026-11-04T13:00", end: "2026-11-04T12:00", timezone: "Australia/Perth" });
  assert.deepEqual(answer, { error: "The end, 2026-11-04T12:00, isn't after the start, 2026-11-04T13:00, so nothing was added: give an end after the start." });
  assert.deepEqual(calls.filter((line) => line.startsWith("POST")), []);
});

test("an add the calendar refused can be tried again in the same reply", async (context) => {
  let refuse = true;
  fakeApps(context, {
    "/calendarList": CALENDAR_LIST,
    "POST https://www.googleapis.com/calendar/v3/calendars/primary/events": () =>
      (refuse ? Promise.reject(notFound()) : Promise.resolve(new Response(JSON.stringify({ id: "e1", summary: "Lunch", start: { dateTime: "2026-11-04T13:00:00+08:00" }, end: { dateTime: "2026-11-04T14:00:00+08:00" } }), { status: 200 })))
  });
  const tools = toolsWith("google-calendar");
  const lunch = { title: "Lunch", start: "2026-11-04T13:00", end: "2026-11-04T14:00", timezone: "Australia/Perth", personAsked: true };
  assert.deepEqual(await tools.addCalendarEvent.execute(lunch), { error: unreachedFor("Google") });
  refuse = false;
  assert.equal((await tools.addCalendarEvent.execute(lunch)).status, "done");
});

test("a time zone that isn't one is refused in words, never as the server's own error", async (context) => {
  const calls = fakeApps(context, { "/me/calendars?": [200, { value: [{ id: "c1", name: "Calendar" }] }] });
  const tools = toolsWith("outlook");
  assert.deepEqual(await tools.calendarEvents.execute({ from: "2026-11-04T00:00", to: "2026-11-05T00:00", timezone: "Perth" }), {
    error: "\"Perth\" isn't a time zone: give the person's own from the Current state note, as its IANA name, e.g. Australia/Perth."
  });
  assert.deepEqual(calls, [], "Outlook was never asked");
});

test("a change an app's script waited to have confirmed, refused by Google, gives the person Google's refusal in their words", async (context) => {
  fakeApps(context, { "POST https://gmail.googleapis.com": [403, { error: { message: "Request had insufficient authentication scopes." } }] });
  const connected = createAppConnected({
    integrations: {
      app: (id) => (id === "gmail" ? gmailPlugin : null),
      appName: () => "Gmail",
      toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [], connected: ["gmail"] }),
      reachableAccounts: async () => [{ id: "1", pluginId: "gmail", name: "", label: "pat@example.com", status: "connected", userId: "7" }],
      connections: { accessToken: async () => accessOf("k") },
      connectors: { apps: () => [] }
    },
    profiles: { findById: async () => ({ email: "pat@example.com" }) },
    env: { APP_ENV: "test" },
    records: { work: null, bots: null, turns: null },
    apps: null,
    approvals: { decide: async () => "allow" }
  });
  const waiting = { actionId: "mail_drafts.create", args: { to: ["ana@example.com"], subject: "Lunch", text: "1pm?", personAsked: true } };
  await assert.rejects(connected.runConfirmed({ context: { actor: { id: "7" } } }, "gmail", waiting), {
    code: "apps_connected_refused",
    message: "Google refused: this account didn't allow it when it was signed in (a box on Google's screen was left unticked). " +
      "Sign it in again in Connect apps and allow everything it asks, then try again."
  });
});

test("a record's file too big for an email draft is refused as the app's refusal, in words", async () => {
  const context = {
    call: {},
    integrations: {
      reachableAccounts: async () => [{ id: "1", pluginId: "gmail", name: "", label: "pat@example.com", status: "connected", userId: "7" }],
      connections: { accessToken: async () => accessOf("k") }
    },
    apps: { gate: { recordFile: async () => ({ name: "plan.pdf", type: "application/pdf", size: 4 * 1024 * 1024, real: "/nowhere" }) } },
    userId: "7"
  };
  const args = { to: ["ana@example.com"], subject: "Plan", text: "Here", attach: [{ table: "plans", id: "1", field: "file" }] };
  await assert.rejects(MAIL_ACTIONS["mail_drafts.create"].run(context, args), (error) => {
    assert.ok(error instanceof ConnectedAppError);
    assert.equal(error.message, "plan.pdf is over 3 MB, too big to attach to an email draft.");
    return true;
  });
});

test("a person with no calendar connected is offered to connect one, never shown an empty list unexplained", async () => {
  const { buildLayerTools } = await import("../../packages/bots/src/server/layerTools.js");
  const { calendarsLink } = buildLayerTools({
    apps: { layers: { calendarChoices: async () => ({ calendars: [], problems: [] }) } },
    call: {},
    userId: "3",
    actor: async () => ({ type: "bot", id: "7", name: "Planner" }),
    failed: (error) => ({ error: error.message }),
    attempt: async () => ({ status: "waiting_for_approval" })
  });
  assert.deepEqual(await calendarsLink.execute({ action: "list" }, {}), {
    calendars: [],
    problems: [],
    note: "The person has no calendar connected yet, so there's none to link: offer to connect one (Google Calendar, Outlook, a CalDAV calendar or a calendar feed) with suggest_connect."
  });
});

// Bug 106: a bot called the connected Google Contacts "your own Google account". Every connected account is the home's
// (D-111), connected by someone: the tools that use them say the home's, never the person's.
test("find_contact says it looks in every kind of address book it reads, the home's", () => {
  assert.equal(toolsWith("carddav").findContact.description,
    "Look someone up in the home's connected contacts (Google Contacts, Outlook or a CardDAV address book) by name, for their email address or phone number.");
});

test("a contact's birthday that isn't a day is refused in words, never taken as one to remove", () => {
  const schema = toolsWith("google-contacts").contactChange.inputSchema;
  const said = (birthday) => schema.safeParse({ action: "change", contactId: "people/c1", changes: { birthday } }).error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  assert.deepEqual(said("7 April"), ["changes.birthday: a day as YYYY-MM-DD, e.g. 1990-04-07, or empty to take it away"]);
  assert.equal(said("1990-04-07"), undefined);
  assert.equal(said(""), undefined, "empty takes it away");
});

// A provider can send an event that isn't cancelled and has no start: it can't be placed on any day, so a calendar's
// changes leave it out, and a bot's read shows the rest, never failing the sync or the read (coordinator, 2026-12-06).
test("a Google event with no start is left out of a calendar's changes and of a bot's read", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 5, 9) });
  const timeless = { id: "e9", etag: "\"9\"", status: "confirmed", summary: "Someday" };
  const dentist = { id: "e1", etag: "\"1\"", status: "confirmed", summary: "Dentist", start: { dateTime: "2026-12-07T09:00:00Z" }, end: { dateTime: "2026-12-07T09:30:00Z" } };
  fakeApps(context, {
    "/calendarList": [200, { items: [{ id: "primary", primary: true, timeZone: "UTC", summary: "Pat" }] }],
    "/calendars/primary/events?": [200, { items: [timeless, dentist, { id: "e2", status: "cancelled" }], nextSyncToken: "t1" }]
  });
  const changes = await google.calendarChanges(appKey("k"), { calendarId: "primary" });
  assert.deepEqual(changes.events.map((event) => [event.id, event.cancelled]), [["e1", false], ["e2", true]]);
  const read = await google.calendarEvents(appKey("k"), { from: "2026-12-07T00:00", to: "2026-12-08T00:00", timeZone: "UTC" });
  assert.deepEqual(read.events.map((event) => event.id), ["e1"]);
});

test("an Outlook event with no start is left out of a calendar's changes and of a bot's read", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 5, 9) });
  const timeless = { id: "o9", subject: "Someday" };
  const dentist = { id: "o1", subject: "Dentist", start: { dateTime: "2026-12-07T09:00:00.0000000" }, end: { dateTime: "2026-12-07T09:30:00.0000000" } };
  fakeApps(context, {
    "/calendars?": [200, { value: [{ id: "c1", name: "Calendar" }] }],
    "/calendarView/delta": [200, { value: [timeless, dentist, { id: "o2", "@removed": { reason: "deleted" } }], "@odata.deltaLink": "https://graph.microsoft.com/v1.0/me/calendars/c1/calendarView/delta?$deltatoken=t1" }],
    "/calendarView?": [200, { value: [timeless, dentist] }]
  });
  const changes = await microsoft.calendarChanges(appKey("k"), { calendarId: "c1" });
  assert.deepEqual(changes.events.map((event) => [event.id, event.cancelled]), [["o1", false], ["o2", true]]);
  const read = await microsoft.calendarEvents(appKey("k"), { from: "2026-12-07T00:00", to: "2026-12-08T00:00", timeZone: "UTC" });
  assert.deepEqual(read.events.map((event) => event.id), ["o1"]);
});

// A linked calendar's or address book's problem, and an app's script's refusal, come through appConnected: the person's
// words, never the bot's instructions ("Say so plainly…") nor a provider's or library's own error.
test("a script or a layer reads a connector's refusal in the person's words, and an unexpected error is logged, not shown", async (context) => {
  fakeApps(context, { "": () => Promise.reject(timedOut()) });
  const logged = [];
  context.mock.method(console, "error", (...args) => logged.push(args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(" ")));
  const scripts = (accessToken) => createAppConnected({
    integrations: {
      app: (id) => (id === "gmail" ? gmailPlugin : null),
      appName: () => "Gmail",
      toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [], connected: ["gmail"] }),
      reachableAccounts: async () => [{ id: "1", pluginId: "gmail", name: "", label: "pat@example.com", status: "connected", userId: "7" }],
      connections: { accessToken },
      connectors: { apps: () => [] }
    },
    profiles: { findById: async () => ({ email: "pat@example.com" }) },
    env: { APP_ENV: "test" },
    records: { work: null, bots: null, turns: null },
    apps: null,
    approvals: { decide: async () => "allow" }
  });
  const call = { context: { actor: { id: "7" } } };
  const search = { app: "gmail", action: "search_email", input: { query: "from:air" } };
  await assert.rejects(scripts(async () => accessOf("k")).run(call, search, "read"), {
    code: "apps_connected_refused",
    message: "Google didn't answer in time, so nothing was done. Try again in a few minutes."
  });
  // A bug of Mercbot's own (here, the key's read) is logged with its detail and said plainly.
  const broken = scripts(async () => {
    throw new TypeError("Cannot read properties of undefined (reading 'tokens')");
  });
  await assert.rejects(broken.run(call, search, "read"), {
    code: "apps_connected_failed",
    message: "Gmail couldn't be used just now: something went wrong on Mercbot's side, and it's in the server's log. Try again later."
  });
  assert.equal(logged.length, 1);
  assert.match(logged[0], /Cannot read properties of undefined \(reading 'tokens'\)/u);
});

test("a Google or Microsoft item that isn't there is said plainly, its status kept", async (context) => {
  fakeApps(context, {
    "gmail.googleapis.com": [404, { error: { message: "Requested entity was not found." } }],
    "graph.microsoft.com": [404, { error: { code: "ErrorItemNotFound", message: "The specified object was not found in the store." } }]
  });
  await assert.rejects(google.readEmail(appKey("k"), "m12345"), {
    message: "That was not found in Google: it may have been deleted or moved, or its id is wrong. Look it up again before trying again.",
    person: "That was not found in Google: it may have been deleted or moved.",
    status: 404
  });
  await assert.rejects(microsoft.readEmail(appKey("k"), "m12345"), {
    message: "That was not found in Microsoft: it may have been deleted or moved, or its id is wrong. Look it up again before trying again.",
    status: 404
  });
});

// ---- The coordinator's answers to the pass's questions (2026-12-06), built test-first. ----

// Q2: sorting several emails in one batch that partly fails says how many were done, with their ids now.
test("a Graph batch move that partly fails says how many were done and their new ids, never only the refusal", async (context) => {
  fakeApps(context, {
    "POST https://graph.microsoft.com/v1.0/$batch": [200, { responses: [
      { id: "0", status: 201, body: { id: "n1" } },
      { id: "1", status: 404, body: { error: { code: "ErrorItemNotFound", message: "The specified object was not found in the store." } } },
      { id: "2", status: 201, body: { id: "n3" } }
    ] }]
  });
  await assert.rejects(microsoft.organiseEmails(appKey("k"), ["m1", "m2", "m3"], { action: "archive" }), {
    message: "2 of 3 were done (their ids now: n1, n3); the rest weren't: That was not found in Microsoft: it may have been deleted " +
      "or moved, or its id is wrong. Look it up again before trying again.",
    person: "2 of 3 were done; the rest weren't: That was not found in Microsoft: it may have been deleted or moved."
  });
});

test("a Gmail bin batch that partly fails says how many were done, never only the refusal", async (context) => {
  const { GMAIL_BATCH, gmailBatch } = await import("../support/gmailBatch.mjs");
  installFetch(context, async (url, options = {}) => (String(url) === GMAIL_BATCH
    ? gmailBatch(options, (path) => (path.includes("/m2/") ? [404, { error: { message: "Requested entity was not found." } }] : [200, { id: path.split("/")[6] }]))
    : new Response("{}", { status: 404 })));
  await assert.rejects(google.organiseEmails(appKey("k"), ["m1", "m2", "m3"], { action: "bin" }), {
    message: "2 of 3 were done (their ids now: m1, m3); the rest weren't: That was not found in Google: it may have been deleted " +
      "or moved, or its id is wrong. Look it up again before trying again."
  });
});

// Q3: an Email or CalDAV/CardDAV account whose password the server now turns down is signed out, so Connect apps asks
// for its details again, as a refused renewal signs an OAuth account out.
test("a CalDAV server turning down an account's password has it asked for again in Connect apps, once", async (context) => {
  fakeApps(context, { "": [401, {}] });
  const marked = [];
  const access = {
    integrations: {
      reachableAccounts: async () => [{ id: "6", pluginId: "caldav", name: "", label: "pat at dav.example", status: "connected", userId: "7" }],
      connections: {
        accessToken: async () => ({ accessToken: "Basic old", fetch: (...args) => globalThis.fetch(...args), api: "https://dav.example/cal/pat/" }),
        credentialsRefused: async (...args) => marked.push(args)
      }
    },
    call: { context: { actor: { id: "7" } } }
  };
  const { connectedKey } = await import("../../packages/bots/src/server/connectedApps.js");
  const entry = await connectedKey(access, ["caldav"], "calendar");
  const answered = await entry.key.fetch("https://dav.example/cal/pat/", { method: "PROPFIND" });
  assert.equal(answered.status, 401, "the answer is the provider's to word");
  await entry.key.fetch("https://dav.example/cal/pat/", { method: "PROPFIND" });
  assert.deepEqual(marked, [["6", access.call, "Basic old"]], "signed out once, with the key that was turned down");
});

// Q4, and what it found: the calendar layer's sync calls name no time zone, and calendar_info took none without one.
test("an app's or the calendar layer's sync call needs no time zone, and one given reads a feed's floating times in it", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 5, 9) });
  fakeApps(context, { "/calendarList": [200, { items: [] }], "/calendars/primary/events?": [200, { items: [], nextSyncToken: "t1" }] });
  const connected = createAppConnected({
    integrations: {
      app: (id) => (id === "google-calendar" ? googleCalendarPlugin : null),
      appName: () => "Google Calendar",
      toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [], connected: ["google-calendar"] }),
      reachableAccounts: async () => [{ id: "1", pluginId: "google-calendar", name: "", label: "pat@example.com", status: "connected", userId: "7" }],
      connections: { accessToken: async () => accessOf("k") },
      connectors: { apps: () => [] }
    },
    profiles: { findById: async () => ({ email: "pat@example.com" }) },
    env: { APP_ENV: "test" },
    records: { work: null, bots: null, turns: null },
    apps: null,
    approvals: { decide: async () => "allow" }
  });
  const changes = await connected.run({ context: { actor: { id: "7" } } },
    { app: "google-calendar", action: "calendar_info.changes", input: { calendarId: "primary", syncToken: "", pageToken: "", pageSize: 50 } }, "button");
  assert.deepEqual([changes.expired, changes.syncToken], [false, "t1"]);

  const ics = await import("../../packages/bots/src/server/icsApps.js");
  const LINK = "https://club.example/fixtures.ics";
  const text = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:a", "DTSTART:20261210T090000", "DTEND:20261210T100000", "SUMMARY:Match", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const key = { token: "feed", api: LINK, fetch: async (url) => (String(url) === LINK ? new Response(text, { status: 200 }) : new Response("", { status: 404 })) };
  const read = await ics.calendarChanges(key, { calendarId: LINK, timeZone: "Australia/Perth" });
  assert.equal(read.events[0].start, "2026-12-10T01:00:00.000Z", "9am Perth time");
});

// The rest of the coordinator's list: GitHub's and Drive's own requests that get no answer say so in words.
test("a GitHub or Google Drive request that got no answer says so in words, never fetch's", async (context) => {
  fakeApps(context, { "": () => Promise.reject(timedOut()) });
  const github = await import("../../packages/bots/src/server/githubApps.js");
  await assert.rejects(github.readIssue(appKey("k"), "o/r", 7), { message: lateFor("GitHub") });
  await assert.rejects(google.downloadFile(appKey("k"), "d1"), { message: lateFor("Google") });
});

test("GitHub's own trouble is said in Mercbot's words", async (context) => {
  fakeApps(context, { "": [502, { message: "Server Error" }] });
  const github = await import("../../packages/bots/src/server/githubApps.js");
  await assert.rejects(github.readIssue(appKey("k"), "o/r", 7), { message: troubleFor("GitHub") });
});
