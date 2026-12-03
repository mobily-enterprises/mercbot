import assert from "node:assert/strict";
import test from "node:test";
import { createCalendarSync, placed } from "../../packages/apps/src/server/calendarSync.js";

// The calendar layer's sync (D-246) on an in-memory home (the shared calendars, calendar_events and events tables, read
// and written as a script's records are) and a stand-in provider answering calendar_info as Google and Outlook do.

/** A home's records: get, list (by the few filters the layer asks), create and update, and every call counted. */
function home() {
  const tables = { calendars: new Map(), calendar_events: new Map(), events: new Map() };
  let next = 1;
  const calls = [];
  const rec = async (operation, table, ...args) => {
    calls.push([operation, table]);
    const rows = tables[table];
    if (operation === "get") return rows.get(String(args[0])) ? { ...rows.get(String(args[0])) } : null;
    if (operation === "create") {
      const row = { id: String(next++), ...args[0] };
      rows.set(row.id, row);
      return { ...row };
    }
    if (operation === "update") {
      const row = rows.get(String(args[0]));
      Object.assign(row, args[1]);
      return { ...row };
    }
    const { params, limit } = args[0];
    const found = [...rows.values()].filter((row) => Object.entries(params).every(([name, value]) => {
      const field = { calendar: "calendar", ids: "external_id", id: table === "calendars" ? "external_id" : "event", provider: "provider", account: "account" }[name];
      return Array.isArray(value) ? value.includes(row[field]) : String(row[field]) === String(value);
    }));
    return found.slice(0, limit).map((row) => ({ ...row }));
  };
  return { tables, rec, calls };
}

/** A provider answering each calendar_info action from `answers` (a function per action), every request kept. */
function provider(answers) {
  const asked = [];
  const ask = async (calendar, action, input) => {
    asked.push({ provider: calendar.provider, account: calendar.account, via: action, ...input });
    const answer = answers[input.action || action];
    return typeof answer === "function" ? answer(input) : answer;
  };
  return { asked, ask };
}

const notices = { address: async (name) => `https://copy.test/api/hooks/${name}`, token: (channelId) => `sealed:${channelId}` };
const NOW = () => new Date("2030-03-01T09:00:00Z");
const event = (id, etag, extra = {}) => ({ id, etag, cancelled: false, title: `Event ${id}`, start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z", location: "", description: "", ...extra });

test("an all-day event sits on its day at midday UTC, its last day the one before the provider's end", () => {
  assert.deepEqual(placed({ start: "2030-03-01", end: "2030-03-03" }), { starts: "2030-03-01T12:00:00.000Z", ends: "2030-03-02T12:00:00.000Z", allDay: true, day: "2030-03-01" });
  assert.deepEqual(placed({ start: "2030-03-04T15:00:00Z", end: "" }), { starts: "2030-03-04T15:00:00.000Z", ends: null, allDay: false, day: null });
});

test("linking a calendar makes it here, asks for its notices with a sealed token, and reads its events in", async () => {
  const { tables, rec } = home();
  const { asked, ask } = provider({
    watch: { channelId: "sub-9", resourceId: "/me/calendars/c1/events", ends: "2030-03-04T00:00:00.000Z" },
    changes: { expired: false, events: [event("e1", "v1"), event("e2", "v1", { start: "2030-03-05", end: "2030-03-06" })], nextPageToken: "", syncToken: "s1" }
  });
  const layer = createCalendarSync({ rec, ask, notices, now: NOW });
  const { calendar, read } = await layer.link({ provider: "Outlook", account: "pat@work.example", externalId: "c1", name: "Work", colour: "#e74856", linkedBy: "7" });
  assert.deepEqual(read, { changed: 2, done: true, total: 2 });
  const kept = tables.calendars.get(calendar.id);
  assert.deepEqual([kept.provider, kept.cursor, kept.channel_id, kept.channel_resource, kept.events_in, kept.colour, kept.linked_by], ["Outlook", "s1", "sub-9", "/me/calendars/c1/events", 2, "#e74856", "7"]);
  const watch = asked.find((entry) => entry.via === "calendar_info" && entry.channelId);
  assert.deepEqual([watch.address, watch.channelToken], ["https://copy.test/api/hooks/Outlook", `sealed:${watch.channelId}`]);
  assert.deepEqual([...tables.events.values()].map((row) => [row.title, row.starts, row.status]), [
    ["Event e1", "2030-03-04T15:00:00.000Z", "Confirmed"],
    ["Event e2", "2030-03-05T12:00:00.000Z", "Confirmed"]
  ]);
  assert.deepEqual([...tables.calendar_events.values()].map((row) => [row.external_id, row.version, row.all_day, row.day]), [["e1", "v1", false, null], ["e2", "v1", true, "2030-03-05"]]);

  // Linking the same calendar again takes up its calendar here, never a second one.
  await layer.link({ provider: "Outlook", account: "pat@work.example", externalId: "c1", name: "Work" });
  assert.equal(tables.calendars.size, 1);
  assert.ok(asked.some((entry) => entry.via === "calendar_info" && entry.channelId === "sub-9" && !entry.address), "its old channel was stopped first");
});

test("a sync changes only what changed, cancels what went, and reads everything again when the provider forgot its place", async () => {
  const { tables, rec } = home();
  let answer = { expired: false, events: [event("e1", "v1"), event("e2", "v1")], nextPageToken: "", syncToken: "s1" };
  const { asked, ask } = provider({ watch: { channelId: "ch" }, changes: (input) => (input.syncToken === "gone" ? { expired: true } : answer) });
  const layer = createCalendarSync({ rec, ask, notices, now: NOW });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const before = [...tables.events.values()].map((row) => ({ ...row }));

  answer = { expired: false, events: [event("e1", "v1"), event("e2", "v2", { title: "Moved" }), event("e3", "", { cancelled: true })], nextPageToken: "", syncToken: "s2" };
  assert.deepEqual(await layer.sync(calendar.id), { changed: 2, done: true, total: 4 }, "e1 left alone; e2 changed; e3, never here, counted and skipped");
  assert.deepEqual(tables.events.get(before[0].id), before[0], "an event at the version kept is left alone");
  assert.equal(tables.events.get(before[1].id).title, "Moved");

  answer = { expired: false, events: [event("e2", "", { cancelled: true })], nextPageToken: "", syncToken: "s3" };
  await layer.sync(calendar.id);
  assert.equal(tables.events.get(before[1].id).status, "Cancelled");

  tables.calendars.get(calendar.id).cursor = "gone";
  answer = { expired: false, events: [], nextPageToken: "", syncToken: "fresh" };
  await layer.sync(calendar.id);
  assert.equal(tables.calendars.get(calendar.id).cursor, "fresh");
  assert.deepEqual(asked.filter((entry) => entry.via === "calendar_info" && entry.syncToken !== undefined).slice(-2).map((entry) => entry.syncToken), ["gone", ""], "asked again from the start");
});

test("a sync keeps its page when it runs out of pages, and the next one carries on there", async () => {
  const { tables, rec } = home();
  const { ask } = provider({
    watch: { channelId: "ch" },
    changes: (input) => (input.pageToken === "p2"
      ? { expired: false, events: [event("e2", "v1")], nextPageToken: "", syncToken: "s1" }
      : { expired: false, events: [event("e1", "v1")], nextPageToken: "p2", syncToken: "" })
  });
  const layer = createCalendarSync({ rec, ask, notices, now: NOW });
  // A calendar already linked, read for the first time a page at a time.
  const calendar = await rec("create", "calendars", { name: "Family", provider: "Google", account: "pat@example.com", external_id: "fam@group", cursor: "", page_cursor: "", events_in: 0 });
  assert.deepEqual(await layer.sync(calendar.id, { pages: 1 }), { changed: 1, done: false, total: 1 });
  assert.equal(tables.calendars.get(calendar.id).page_cursor, "p2");
  assert.deepEqual(await layer.sync(calendar.id, { pages: 1 }), { changed: 1, done: true, total: 2 });
  assert.deepEqual([tables.calendars.get(calendar.id).page_cursor, tables.calendars.get(calendar.id).cursor], ["", "s1"]);
});

test("a provider's refusal is the calendar's problem, in words, and its notices' refusal is its live problem", async () => {
  const { tables, rec } = home();
  const { ask } = provider({ watch: { error: "Subscription validation failed." }, changes: { error: "The account was signed out." } });
  const layer = createCalendarSync({ rec, ask, notices, now: NOW });
  const { calendar, read } = await layer.link({ provider: "Outlook", account: "pat@work.example", externalId: "c1", name: "Work" });
  assert.equal(read.problem, "Syncing with Outlook failed: The account was signed out. It's tried again every 15 minutes.");
  assert.equal(tables.calendars.get(calendar.id).live_problem, "Outlook won't send changes, so they come in every 15 minutes, and it's asked again within the hour: Subscription validation failed.");
});

test("a linked event changes in its provider first, and here only once it took the change", async () => {
  const { tables, rec } = home();
  let reply = { status: "done", result: { etag: "v2" } };
  const { asked, ask } = provider({
    watch: { channelId: "ch" },
    changes: { expired: false, events: [event("e1", "v1"), event("e2", "v1", { start: "2030-03-05", end: "2030-03-06" })], nextPageToken: "", syncToken: "s1" },
    change_calendar_event: () => reply,
    delete_calendar_event: () => reply
  });
  const layer = createCalendarSync({ rec, ask, notices, now: NOW });
  await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const [timed, allDay] = [...tables.events.keys()];

  reply = { status: "waiting_for_approval" };
  assert.deepEqual(await layer.changeEvent(timed, { title: "Dentist" }), { notify: "Google Calendar is waiting for your yes, so nothing has changed here yet: it shows here once it has it." });
  assert.equal(tables.events.get(timed).title, "Event e1");
  reply = { error: "Rate limit" };
  assert.deepEqual(await layer.changeEvent(timed, { title: "Dentist" }), { notify: "Google Calendar didn't take the change, so nothing changed: Rate limit." });
  reply = { status: "done", result: { etag: "v2" } };
  assert.deepEqual(await layer.changeEvent(timed, { title: "Dentist", starts: "2030-03-04T17:00:00.000Z", ends: "2030-03-04T18:00:00.000Z" }), { notify: "Changed here and in Google Calendar.", changed: true });
  assert.equal(tables.events.get(timed).title, "Dentist");
  const sent = asked.findLast((entry) => entry.via === "change_calendar_event");
  assert.deepEqual([sent.eventId, sent.calendarId, sent.start, sent.end], ["e1", "fam@group", "2030-03-04T17:00:00Z", "2030-03-04T18:00:00Z"]);
  assert.equal([...tables.calendar_events.values()].find((row) => row.external_id === "e1").version, "v2", "so the change coming back changes nothing");
  assert.deepEqual(await layer.changeEvent(allDay, { starts: "2030-03-07T12:00:00.000Z", ends: "2030-03-07T12:00:00.000Z" }), { notify: "This all-day event's days change in Google Calendar; here you can change its title and notes." });

  assert.deepEqual(await layer.removeEvent(timed), { notify: "Removed.", removed: true });
  assert.equal(tables.events.get(timed).status, "Cancelled");
  assert.equal(asked.findLast((entry) => entry.via === "delete_calendar_event").eventId, "e1");
});

test("an event of an unlinked calendar, or of none, changes here alone; unlinking stops the notices and keeps the events", async () => {
  const { tables, rec } = home();
  const { asked, ask } = provider({ watch: { channelId: "ch-1", resourceId: "res-1" }, changes: { expired: false, events: [event("e1", "v1")], nextPageToken: "", syncToken: "s1" } });
  const layer = createCalendarSync({ rec, ask, notices, now: NOW });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const [id] = tables.events.keys();
  assert.equal(await layer.unlink(calendar.id), true);
  assert.deepEqual(asked.at(-1), { provider: "Google", account: "pat@example.com", via: "calendar_info", action: "stop", channelId: "ch-1", resourceId: "res-1" });
  assert.equal(tables.calendars.get(calendar.id).provider, "This app");
  assert.deepEqual(await layer.sync(calendar.id), { changed: 0, done: true, total: 0, unlinked: true });
  const count = asked.length;
  assert.deepEqual(await layer.changeEvent(id, { title: "Ours now" }), { notify: "Changed.", changed: true });
  assert.equal(asked.length, count, "nothing asked of Google");
  assert.equal(tables.events.size, 1);
});
