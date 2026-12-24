import assert from "node:assert/strict";
import test from "node:test";
import { createCalendarSync, linkingOf, placed } from "../../packages/apps/src/server/calendarSync.js";
import { layerAsk } from "../../packages/apps/src/server/layerAccess.js";
import { GateError } from "../../packages/apps/src/server/validate.js";
import { createAppConnected } from "../../packages/bots/src/server/appConnected.js";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";
import caldav from "../../plugins/caldav/plugin.json" with { type: "json" };
import googleCalendar from "../../plugins/google-calendar/plugin.json" with { type: "json" };
import icsFeed from "../../plugins/ics-feed/plugin.json" with { type: "json" };
import outlook from "../../plugins/outlook/plugin.json" with { type: "json" };

/**
 * The layers' schedule (layerSchedule.js, D-254), standing in, one for each home: each calendar or book it is told of,
 * kept; each sync's lease on its link given (`held` ids are another sync's), and each lease let go of, kept.
 */
function standInSchedule() {
  const schedule = Object.freeze({
    noted: [],
    forgotten: [],
    held: new Set(),
    released: [],
    note: async (record) => { schedule.noted.push(String(record.id)); },
    forget: async (id) => { schedule.forgotten.push(String(id)); },
    lease: async (id) => (schedule.held.has(String(id)) ? null : async () => { schedule.released.push(String(id)); })
  });
  return schedule;
}

// The calendar layer's sync (D-246) on an in-memory home (the shared calendars, calendar_events and events tables, read
// and written as a script's records are) and a stand-in provider answering calendar_info as Google and Outlook do.

/** A home's records: get, list (by the few filters the layer asks), create and update, and every call counted; and its schedule. */
function home() {
  const tables = { calendars: new Map(), calendar_events: new Map(), events: new Map() };
  let next = 1;
  const calls = [];
  const rec = async (operation, table, ...args) => {
    calls.push([operation, table]);
    // At most a hundred records a many-record call, as the data gate takes them (manyRecords.js MANY_MAX).
    if (operation.endsWith("Many") && args[0].length > 100) throw new Error("At most 100 records at a time.");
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
    if (operation === "createMany") {
      return args[0].map((values) => {
        const row = { id: String(next++), ...values };
        rows.set(row.id, row);
        return { ...row };
      });
    }
    if (operation === "updateMany") return args[0].map(({ id, values }) => ({ ...Object.assign(rows.get(String(id)), values) }));
    // The where formulas the layer asks: "field == params.x", "field != params.x", "field in params.x",
    // "field >= params.x" (moments as ISO texts, an empty one matching none) and "field.startsWith(params.x)", joined
    // by &&, || and parentheses, as the formula language reads them.
    // At most a hundred rows a read, a page at a time, as a script's records.list and the layer's reads answer.
    const { where, params, limit, sort, page = 1 } = args[0];
    const size = Math.min(limit || 100, 100);
    const condition = where.slice(1)
      .replace(/(\w+)\.startsWith\(params\.(\w+)\)/gu, "String(row.$1 ?? '').startsWith(params.$2)")
      .replace(/(\w+) in params\.(\w+)/gu, "params.$2.includes(row.$1)")
      .replace(/(\w+) (>=|<=) params\.(\w+)/gu, "(row.$1 ? String(row.$1) $2 String(params.$3) : false)")
      .replace(/(\w+) == params\.(\w+)/gu, "String(row.$1) === String(params.$2)")
      .replace(/(\w+) != params\.(\w+)/gu, "String(row.$1 ?? '') !== String(params.$2)");
    const matches = new Function("row", "params", `return ${condition};`);
    const found = [...rows.values()].filter((row) => matches(row, params));
    // Empty ones last, as PostgreSQL orders a column's nulls going up.
    if (sort) found.sort((x, y) => Number(!x[sort]) - Number(!y[sort]) || String(x[sort] ?? "").localeCompare(String(y[sort] ?? "")));
    return found.slice((page - 1) * size, page * size).map((row) => ({ ...row }));
  };
  return { tables, rec, calls, schedule: standInSchedule() };
}

/**
 * A provider answering each calendar_info action (`calendar_info.changes` and the rest, as the connected apps take them)
 * from `answers` (a function per action), every request kept with its tool (`via`) and action.
 */
function provider(answers) {
  const asked = [];
  const ask = async (calendar, actionId, input) => {
    const [via, action] = actionId.split(".");
    asked.push({ provider: calendar.provider, account: calendar.account, via, ...(action ? { action } : {}), ...input });
    const answer = answers[action || via];
    return typeof answer === "function" ? answer(input) : answer;
  };
  return { asked, ask };
}

const notices = { address: async (provider) => `https://copy.test/api/hooks/${provider}`, token: (channelId) => `sealed:${channelId}` };
const NOW = () => new Date("2030-03-01T09:00:00Z");
// The home's time zone, as homeZone.js answers it for a home that chose none: every calendar layer has its home's.
const ZONE = async () => "UTC";
const event = (id, etag, extra = {}) => ({ id, etag, cancelled: false, title: `Event ${id}`, start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z", location: "", description: "", ...extra });

test("an all-day event sits on its day at midday UTC, its last day the one before the provider's end", () => {
  assert.deepEqual(placed({ start: "2030-03-01", end: "2030-03-03" }), { starts: "2030-03-01T12:00:00.000Z", ends: "2030-03-02T12:00:00.000Z", allDay: true, day: "2030-03-01" });
  assert.deepEqual(placed({ start: "2030-03-04T15:00:00Z", end: "" }), { starts: "2030-03-04T15:00:00.000Z", ends: null, allDay: false, day: null });
});

test("linking a calendar makes it here, asks for its notices with a sealed token, and reads its events in", async () => {
  const { tables, rec, schedule } = home();
  const { asked, ask } = provider({
    watch: { channelId: "sub-9", resourceId: "/me/calendars/c1/events", ends: "2030-03-04T00:00:00.000Z" },
    changes: { expired: false, events: [event("e1", "v1"), event("e2", "v1", { start: "2030-03-05", end: "2030-03-06" })], nextPageToken: "", syncToken: "s1" }
  });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const { calendar, read } = await layer.link({ provider: "Outlook", account: "pat@work.example", externalId: "c1", name: "Work", colour: "#e74856", linkedBy: "7" });
  assert.deepEqual(read, { changed: 2, done: true, total: 2 });
  const kept = tables.calendars.get(calendar.id);
  assert.deepEqual([kept.provider, kept.cursor, kept.channel_id, kept.channel_resource, kept.events_in, kept.colour, kept.linked_by], ["Outlook", "s1", "sub-9", "/me/calendars/c1/events", 2, "#e74856", "7"]);
  const watch = asked.find((entry) => entry.via === "calendar_info" && entry.channelId);
  assert.deepEqual([watch.address, watch.channelToken], ["https://copy.test/api/hooks/Outlook", `sealed:${calendar.id}`]);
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
  const { tables, rec, schedule } = home();
  let answer = { expired: false, events: [event("e1", "v1"), event("e2", "v1")], nextPageToken: "", syncToken: "s1" };
  const { asked, ask } = provider({ watch: { channelId: "ch" }, changes: (input) => (input.syncToken === "gone" ? { expired: true } : answer) });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const before = [...tables.events.values()].map((row) => ({ ...row }));

  answer = { expired: false, events: [event("e1", "v1"), event("e2", "v2", { title: "Moved" }), event("e3", "", { cancelled: true })], nextPageToken: "", syncToken: "s2" };
  assert.deepEqual(await layer.sync(calendar.id), { changed: 1, done: true, total: 2 }, "e1 left alone; e2 changed; e3, never here, skipped and not counted; the calendar still holds two");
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
  const { tables, rec, schedule } = home();
  const { ask } = provider({
    watch: { channelId: "ch" },
    changes: (input) => (input.pageToken === "p2"
      ? { expired: false, events: [event("e2", "v1")], nextPageToken: "", syncToken: "s1" }
      : { expired: false, events: [event("e1", "v1")], nextPageToken: "p2", syncToken: "" })
  });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  // A calendar already linked, read for the first time a page at a time.
  const calendar = await rec("create", "calendars", { name: "Family", provider: "Google", account: "pat@example.com", external_id: "fam@group", cursor: "", page_cursor: "", events_in: 0 });
  assert.deepEqual(await layer.sync(calendar.id, { pages: 1 }), { changed: 1, done: false, total: 1 });
  assert.equal(tables.calendars.get(calendar.id).page_cursor, "p2");
  assert.deepEqual(await layer.sync(calendar.id, { pages: 1 }), { changed: 1, done: true, total: 2 });
  assert.deepEqual([tables.calendars.get(calendar.id).page_cursor, tables.calendars.get(calendar.id).cursor], ["", "s1"]);
});

test("a provider's refusal is the calendar's problem, in words, and its notices' refusal is its live problem", async () => {
  const { tables, rec, schedule } = home();
  const { ask } = provider({ watch: { error: "Subscription validation failed." }, changes: { error: "The account was signed out." } });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const { calendar, read } = await layer.link({ provider: "Outlook", account: "pat@work.example", externalId: "c1", name: "Work" });
  assert.equal(read.problem, "Syncing with Outlook failed: The account was signed out. It's tried again every 15 minutes.");
  assert.equal(tables.calendars.get(calendar.id).live_problem, "Outlook won't send changes, so they come in every 15 minutes, and it's asked again within the hour: Subscription validation failed.");
});

test("a linked event changes in its provider first, and here only once it took the change", async () => {
  const { tables, rec, schedule } = home();
  let reply = { status: "done", result: { etag: "v2" } };
  const { asked, ask } = provider({
    watch: { channelId: "ch" },
    changes: { expired: false, events: [event("e1", "v1"), event("e2", "v1", { start: "2030-03-05", end: "2030-03-06" })], nextPageToken: "", syncToken: "s1" },
    change_calendar_event: () => reply,
    delete_calendar_event: () => reply
  });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const [timed, allDay] = [...tables.events.keys()];

  reply = { status: "waiting_for_approval" };
  assert.deepEqual(await layer.changeEvent(timed, { title: "Dentist" }), { notify: "Google Calendar is waiting for your yes, so nothing has changed here yet: it shows here once it has it.", waiting: true });
  assert.equal(tables.events.get(timed).title, "Event e1");
  reply = { error: "Rate limit" };
  assert.deepEqual(await layer.changeEvent(timed, { title: "Dentist" }), { notify: "Google Calendar didn't take the change, so nothing changed: Rate limit.", waiting: false });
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

test("a change the provider took but the home refused keeps the link's version, so the next sync brings the provider's change in", async () => {
  const { tables, rec, schedule } = home();
  let page = { expired: false, events: [event("e1", "v1")], nextPageToken: "", syncToken: "s1" };
  const { ask } = provider({ watch: { channelId: "ch" }, changes: () => page, change_calendar_event: { status: "done", result: { etag: "v2" } } });
  // An app's rule on events refuses the title, after the provider took it.
  const refusing = async (operation, table, ...args) => {
    const saving = operation === "update" ? [args[1]] : operation === "updateMany" ? args[0].map((change) => change.values) : [];
    if (table === "events" && saving.some((values) => values.title === "Refused here")) throw new Error("A rule refused this save.");
    return rec(operation, table, ...args);
  };
  const layer = createCalendarSync({ schedule, rec: refusing, ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const [id] = tables.events.keys();
  await assert.rejects(layer.changeEvent(id, { title: "Refused here" }), { message: "A rule refused this save." });
  assert.equal([...tables.calendar_events.values()][0].version, "v1", "the version the event here still has");
  page = { expired: false, events: [event("e1", "v2", { title: "Taken there" })], nextPageToken: "", syncToken: "s2" };
  await layer.sync(calendar.id);
  assert.equal(tables.events.get(id).title, "Taken there", "the provider's change comes in, never left out by a version it didn't bring");
});

test("an event of an unlinked calendar, or of none, changes here alone; unlinking stops the notices and keeps the events", async () => {
  const { tables, rec, schedule } = home();
  const { asked, ask } = provider({ watch: { channelId: "ch-1", resourceId: "res-1" }, changes: { expired: false, events: [event("e1", "v1")], nextPageToken: "", syncToken: "s1" } });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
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

test("a calendar unlinked and linked again is taken up again: its events' links count once more, never a second copy of each", async () => {
  const { tables, rec, schedule } = home();
  const { ask } = provider({ watch: { channelId: "ch" }, changes: { expired: false, events: [event("e1", "v1"), event("e2", "v1")], nextPageToken: "", syncToken: "s1" } });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const chosen = { provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" };
  const { calendar } = await layer.link(chosen);
  await layer.unlink(calendar.id);
  const again = await layer.link(chosen);
  assert.deepEqual([again.calendar.id, again.calendar.provider], [calendar.id, "Google"]);
  assert.deepEqual(again.read, { changed: 2, done: true, total: 2 }, "each read again as it is there, so one changed here meanwhile is Google's again");
  assert.deepEqual([tables.calendars.size, tables.events.size, tables.calendar_events.size], [1, 2, 2]);
});

// D-15: two syncs of one calendar (the schedule's turn, a part's Sync, an app's button, a bot's link) never read it at
// once: each holds its link's lease, and one finding it held reads nothing, so no event is made twice.
test("a sync of a calendar another sync holds reads nothing and changes nothing, and a sync lets go of its lease", async () => {
  const { tables, rec, schedule } = home();
  const { asked, ask } = provider({ watch: { channelId: "ch" }, changes: { expired: false, events: [event("e1", "v1")], nextPageToken: "", syncToken: "s1" } });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  assert.ok(schedule.released.includes(calendar.id), "the link's own read let go of its lease");
  const reads = asked.filter((entry) => entry.action === "changes").length;
  const before = JSON.stringify([...tables.calendars.values()]);
  schedule.held.add(calendar.id);
  try {
    assert.deepEqual(await layer.sync(calendar.id), { changed: 0, done: false, total: 1, busy: true });
  } finally {
    schedule.held.delete(calendar.id);
  }
  assert.equal(asked.filter((entry) => entry.action === "changes").length, reads, "nothing asked of Google");
  assert.equal(JSON.stringify([...tables.calendars.values()]), before, "nothing written");
});

// Google and Outlook forget a calendar's place now and then (410): the calendar is read whole again, and an event
// deleted there meanwhile, never told as a change, is cancelled here once the whole read ends, within the days the
// provider's whole read covers (Google's from 30 days back; Outlook's 30 back to 2 years ahead), so an older one stays.
test("after the provider forgot its place, the whole read again cancels the linked events it no longer has", async () => {
  const { tables, rec, schedule } = home();
  let answer = { expired: false, events: [event("a", "1"), event("b", "1"), event("old", "1", { start: "2030-01-01T15:00:00Z", end: "2030-01-01T16:00:00Z" })], nextPageToken: "", syncToken: "s1" };
  const changes = (input) => (input.syncToken === "s1" ? { expired: true } : answer);
  const layer = createCalendarSync({ schedule, rec, ask: provider({ watch: { channelId: "ch" }, changes }).ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  answer = { expired: false, events: [event("a", "1")], nextPageToken: "p2", syncToken: "" };
  await layer.sync(calendar.id, { pages: 1 });
  answer = { expired: false, events: [], nextPageToken: "", syncToken: "s2" };
  await layer.sync(calendar.id, { pages: 1 });
  const byTitle = Object.fromEntries([...tables.events.values()].map((row) => [row.title, row.status]));
  assert.deepEqual(byTitle, { "Event a": "Confirmed", "Event b": "Cancelled", "Event old": "Confirmed" });
  const links = Object.fromEntries([...tables.calendar_events.values()].map((link) => [tables.events.get(String(link.event)).title, link.external_id]));
  assert.deepEqual(links, { "Event a": "a", "Event b": "", "Event old": "old" }, "the cancelled one no longer linked");
});

// Google's whole read covers 30 days back (googleApps.js): an older linked event is never read again by it, so it can't
// tell whether that event is gone, and the whole read leaves it as it is, never marked and written over, every expiry.
test("a whole read marks and closes only the linked events within the days it covers, leaving older ones untouched", async () => {
  const { tables, rec, calls, schedule } = home();
  const older = (id) => event(id, "1", { start: "2029-06-01T15:00:00Z", end: "2029-06-01T16:00:00Z" });
  let answer = { expired: false, events: [event("a", "1"), event("b", "1"), older("old1"), older("old2")], nextPageToken: "", syncToken: "s1" };
  const changes = (input) => (input.syncToken === "s1" ? { expired: true } : answer);
  const layer = createCalendarSync({ schedule, rec, ask: provider({ watch: { channelId: "ch" }, changes }).ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  answer = { expired: false, events: [event("a", "1")], nextPageToken: "", syncToken: "s2" };
  const before = calls.length;
  await layer.sync(calendar.id);
  const linkWrites = calls.slice(before).filter(([operation, table]) => operation === "updateMany" && table === "calendar_events").length;
  const links = Object.fromEntries([...tables.calendar_events.values()].map((link) => [tables.events.get(String(link.event)).title, [link.external_id, link.version]]));
  assert.deepEqual(links, { "Event a": ["a", "1"], "Event b": ["", "(not read again yet)"], "Event old1": ["old1", "1"], "Event old2": ["old2", "1"] });
  assert.equal(linkWrites, 3, "marked (a and b), a read again, b closed: three writes of links, none of the older ones");
});

test("a whole read marks a calendar's links reading as much when the home's other events are 5 as 500", async () => {
  const { tables, rec, calls, schedule } = home();
  const answer = { expired: false, events: [event("a", "1"), event("b", "1")], nextPageToken: "", syncToken: "s1" };
  const layer = createCalendarSync({ schedule, rec, ask: provider({ watch: { channelId: "ch" }, changes: () => answer }).ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  // Another calendar's events, within the days a whole read covers.
  const othersUpTo = (count) => {
    for (let index = 0; index < count; index += 1) tables.events.set(`other-${index}`, { id: `other-${index}`, title: "Theirs", starts: "2030-03-04T15:00:00.000Z" });
  };
  const wholeRead = async () => {
    Object.assign(tables.calendars.get(calendar.id), { cursor: "", page_cursor: "" });
    const before = calls.length;
    await layer.sync(calendar.id);
    return calls.slice(before).filter(([operation]) => operation === "list").length;
  };
  othersUpTo(5);
  const few = await wholeRead();
  othersUpTo(500);
  assert.equal(await wholeRead(), few);
  const links = [...tables.calendar_events.values()].map((link) => [link.external_id, link.version]);
  assert.deepEqual(links, [["a", "1"], ["b", "1"]], "its links read again, none left marked");
});

test("a cancelled event nothing here links to changes nothing and leaves the calendar's count as it was", async () => {
  const { tables, rec, schedule } = home();
  let answer = { expired: false, events: [event("e1", "v1")], nextPageToken: "", syncToken: "s1" };
  const layer = createCalendarSync({ schedule, rec, ask: provider({ watch: { channelId: "ch" }, changes: () => answer }).ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  answer = { expired: false, events: [event("e9", "", { cancelled: true })], nextPageToken: "", syncToken: "s2" };
  assert.deepEqual(await layer.sync(calendar.id), { changed: 0, done: true, total: 1 });
  assert.equal(tables.calendars.get(calendar.id).events_in, 1);
});

test("a linked event cancelled there is cancelled here once: brought again, it changes nothing and counts once", async () => {
  const { tables, rec, calls, schedule } = home();
  let answer = { expired: false, events: [event("e1", "v1"), event("e2", "v1")], nextPageToken: "", syncToken: "s1" };
  const layer = createCalendarSync({ schedule, rec, ask: provider({ watch: { channelId: "ch" }, changes: () => answer }).ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  answer = { expired: false, events: [event("e2", "", { cancelled: true })], nextPageToken: "", syncToken: "s2" };
  const before = calls.length;
  const first = await layer.sync(calendar.id);
  const second = await layer.sync(calendar.id);
  const eventWrites = calls.slice(before).filter(([operation, table]) => operation === "updateMany" && table === "events").length;
  assert.deepEqual([first, second, eventWrites, tables.calendars.get(calendar.id).events_in], [
    { changed: 1, done: true, total: 1 }, { changed: 0, done: true, total: 1 }, 1, 1
  ]);
});

test("the catch-up takes a calendar whose syncs never finish in its turn, by when its last sync started", async () => {
  const { rec, schedule } = home();
  const { ask } = provider({ watch: { channelId: "ch" }, changes: { expired: false, events: [], nextPageToken: "", syncToken: "s1" } });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const make = (externalId, synced, started) => rec("create", "calendars", {
    name: "C", provider: "Google", account: "pat@example.com", external_id: externalId, cursor: "s0", channel_id: "ok",
    channel_ends: "2030-03-06T00:00:00.000Z", synced, sync_started: started
  });
  const stuck = await make("stuck", "", "2030-02-01T00:00:00.000Z");
  const one = await make("one", "2030-02-02T00:00:00.000Z", "2030-02-02T00:00:00.000Z");
  const two = await make("two", "2030-02-03T00:00:00.000Z", "2030-02-03T00:00:00.000Z");
  await make("three", "2030-02-04T00:00:00.000Z", "2030-02-04T00:00:00.000Z");
  assert.deepEqual(await layer.catchUp({ most: 3 }), { synced: [stuck.id, one.id, two.id] });
});

test("a notice syncs the calendar it names once, only with that calendar's own sealed token", async () => {
  const { tables, rec, schedule } = home();
  let changes = { expired: false, events: [], nextPageToken: "", syncToken: "s1" };
  const { asked, ask } = provider({ watch: (input) => ({ channelId: input.channelId.startsWith("cal-1") ? "goog-ch" : "sub-9" }), changes: () => changes });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const google = (await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" })).calendar;
  const outlook = (await layer.link({ provider: "Outlook", account: "pat@work.example", externalId: "c1", name: "Work" })).calendar;
  changes = { expired: false, events: [event("e9", "v1")], nextPageToken: "", syncToken: "s2" };
  const reads = () => asked.filter((entry) => entry.action === "changes").length;
  const before = reads();
  const googleNotice = (token, state = "exists") => ({ headers: JSON.stringify({ "x-goog-channel-id": "goog-ch", "x-goog-channel-token": token, "x-goog-resource-state": state }), body: "" });
  const graphNotice = (state) => ({ headers: "{}", body: JSON.stringify({ value: [{ subscriptionId: "sub-9", clientState: state, changeType: "updated" }] }) });
  const taken = await layer.takeNotices([
    googleNotice(`sealed:${google.id}`), googleNotice(`sealed:${google.id}`), googleNotice("guessed"), googleNotice(`sealed:${google.id}`, "sync"),
    graphNotice(`sealed:${outlook.id}`), graphNotice(`sealed:${google.id}`)
  ]);
  assert.deepEqual(taken, { synced: [google.id, outlook.id], refused: 2 }, "each calendar once; a guessed token and another calendar's token prove nothing");
  assert.equal(reads() - before, 2);
  assert.equal(tables.events.size, 2, "the new event, read once into each calendar");
});

test("the catch-up asks again for notices that end within a day or were refused, then syncs the calendars synced longest ago", async () => {
  const { tables, rec, schedule } = home();
  const { asked, ask } = provider({ watch: { channelId: "renewed", ends: "2030-03-08T00:00:00.000Z" }, changes: { expired: false, events: [], nextPageToken: "", syncToken: "s1" } });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const make = (values) => rec("create", "calendars", {
    name: "C", provider: "Google", account: "pat@example.com", external_id: values.external_id, cursor: "s0", sync_started: values.synced, ...values
  });
  const ending = await make({ external_id: "a", channel_id: "old", channel_ends: "2030-03-01T20:00:00.000Z", synced: "2030-02-01T00:00:00.000Z" });
  const fine = await make({ external_id: "b", channel_id: "ok", channel_ends: "2030-03-06T00:00:00.000Z", synced: "2030-02-02T00:00:00.000Z" });
  const refused = await make({ external_id: "c", channel_id: "", synced: "2030-02-03T00:00:00.000Z" });
  await make({ external_id: "d", channel_id: "ok", channel_ends: "2030-03-06T00:00:00.000Z", synced: "2030-02-28T00:00:00.000Z" });
  await rec("create", "calendars", { name: "Ours", provider: "This app" });
  assert.deepEqual(await layer.catchUp({ most: 3 }), { synced: [ending.id, fine.id, refused.id] });
  assert.deepEqual(asked.filter((entry) => entry.action === "watch").map((entry) => entry.calendarId), ["a", "c"]);
  assert.equal(tables.calendars.get(ending.id).channel_id, "renewed");
});

test("the calendars a home's accounts have come with their colour, whether each is linked here, and a provider it can't reach named", async () => {
  const { rec, schedule } = home();
  const ask = async (calendar) => (calendar.provider === "Google"
    ? { accounts: [{ account: "pat@example.com", calendars: [{ id: "pat@example.com", name: "Pat", primary: true, access: "owner", colour: "#9fe1e7" }, { id: "hol@group", name: "Holidays", access: "reader" }] }] }
    : { error: "This app may not use Outlook: the home's owners allow it in the app's Logic tab.", code: "apps_connected_not_allowed" });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const mine = await rec("create", "calendars", {
    name: "Pat", provider: "Google", account: "pat@example.com", external_id: "pat@example.com", channel_id: "ch-1", synced: "2030-03-01T08:58:00.000Z", events_in: 12, live_problem: "Google won't send changes."
  });
  const status = { synced: "2030-03-01T08:58:00.000Z", live: true, problem: "", liveProblem: "Google won't send changes.", eventsIn: 12, newEvents: false };
  assert.deepEqual(await layer.available(), {
    calendars: [
      { provider: "Google", account: "pat@example.com", id: "pat@example.com", name: "Pat", colour: "#9fe1e7", primary: true, writable: true, linked: mine.id, status },
      { provider: "Google", account: "pat@example.com", id: "hol@group", name: "Holidays", colour: "", primary: false, writable: false, linked: null, status: null }
    ],
    // Every kind of calendar is offered, so each one the app may not use yet is named.
    problems: ["Outlook", "CalDAV", "Calendar feed"].map((provider) => ({ provider, problem: "This app may not use Outlook: the home's owners allow it in the app's Logic tab", notAllowed: true }))
  });
});

// The quality pass (2026-12-06): a fresh Calendar app said only Google and Outlook weren't allowed yet, while its Month
// and the help say CalDAV calendars and feeds link too.
test("a picker the app may use no calendar from names every kind of calendar as not allowed yet: Google, Outlook, CalDAV and calendar feeds", async () => {
  const { rec, schedule } = home();
  const ask = async (calendar) => ({ error: `this app may not use ${calendar.provider}.`, code: "apps_connected_not_allowed" });
  assert.deepEqual(await createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE }).available(), {
    calendars: [],
    problems: ["Google", "Outlook", "CalDAV", "Calendar feed"].map((provider) => ({ provider, problem: `this app may not use ${provider}`, notAllowed: true }))
  });
});

// Bug 71: a connected Google account's card said Mercbot's own fault (an action the layer asked for that its app doesn't
// offer) beside Connect, which can't help. A refusal on Mercbot's side is marked so, and the part offers no Connect.
test("a picker names a refusal on Mercbot's side as such, apart from a missing account", async () => {
  const { rec, schedule } = home();
  const refusals = {
    Google: { error: "Google Calendar has no action \"calendar_info\" that apps can use.", code: "apps_connected_no_action" },
    Outlook: { error: "Outlook couldn't be used just now: something went wrong on Mercbot's side, and it's in the server's log. Try again later.", code: "apps_connected_failed" },
    CalDAV: { error: "No CalDAV calendar account is connected yet: one is added in Connect accounts.", code: "apps_connected_not_connected" },
    "Calendar feed": { error: "this app may not use Calendar feed.", code: "apps_connected_not_allowed" }
  };
  const ask = async (calendar) => refusals[calendar.provider];
  assert.deepEqual((await createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE }).available()).problems, [
    { provider: "Google", problem: "Google Calendar has no action \"calendar_info\" that apps can use", notAllowed: false, mercbotSide: true },
    { provider: "Outlook", problem: "Outlook couldn't be used just now: something went wrong on Mercbot's side, and it's in the server's log. Try again later", notAllowed: false, mercbotSide: true },
    { provider: "CalDAV", problem: "No CalDAV calendar account is connected yet: one is added in Connect accounts", notAllowed: false },
    { provider: "Calendar feed", problem: "this app may not use Calendar feed", notAllowed: true }
  ]);
});

// D-217, amended, carried over from the Calendar app's own scripts: a sync's problem and the notices' problem are each
// the calendar's own field, so a sync that goes through never clears why changes don't come live, nor notices opened why
// a calendar doesn't sync.
test("a sync and the notices each keep and clear only their own problem", async () => {
  const { tables, rec, schedule } = home();
  let changes = { expired: false, events: [], nextPageToken: "", syncToken: "s1" };
  let watch = { channelId: "ch-1" };
  const layer = createCalendarSync({ schedule, rec, ask: provider({ changes: () => changes, watch: () => watch, stop: {} }).ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const state = () => [tables.calendars.get(calendar.id).problem, tables.calendars.get(calendar.id).live_problem];
  const LIVE = "Google won't send changes, so they come in every 15 minutes, and it's asked again within the hour: Not Found.";
  const SYNC = "Syncing with Google failed: Not Found. It's tried again every 15 minutes.";
  watch = { error: "Not Found." };
  await layer.listen(tables.calendars.get(calendar.id));
  assert.deepEqual(state(), ["", LIVE], "refused notices: the live problem alone");
  changes = { error: "Not Found." };
  await layer.sync(calendar.id);
  assert.deepEqual(state(), [SYNC, LIVE], "a refused sync: the sync's problem, the live one as it was");
  changes = { expired: false, events: [], nextPageToken: "", syncToken: "s2" };
  await layer.sync(calendar.id);
  assert.deepEqual(state(), ["", LIVE], "a sync that goes through clears only its own");
  changes = { error: "Not Found." };
  await layer.sync(calendar.id);
  watch = { channelId: "ch-2" };
  await layer.listen(tables.calendars.get(calendar.id));
  assert.deepEqual(state(), [SYNC, ""], "notices opened clear only theirs");
});

// D-213, carried over from the Calendar app's own notices script: a batch's calendars are read together, so notices from
// stale channels (a calendar unlinked, a channel replaced) cost nothing more.
test("notices from 2 channels as from 60 find their calendars in one read", async () => {
  const readsFor = async (stale) => {
    const { rec, calls, schedule } = home();
    const layer = createCalendarSync({ schedule, rec, ask: provider({ watch: { channelId: "ch-1" }, changes: { expired: false, events: [], nextPageToken: "", syncToken: "s" } }).ask, notices, now: NOW, zone: ZONE });
    const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
    const notice = (channel, token) => ({ body: "", headers: JSON.stringify({ "x-goog-channel-id": channel, "x-goog-channel-token": token, "x-goog-resource-state": "exists" }) });
    const before = calls.length;
    const taken = await layer.takeNotices([...Array.from({ length: stale }, (_, index) => notice(`ch-old-${index}`, "old")), notice("ch-1", `sealed:${calendar.id}`)]);
    assert.deepEqual(taken, { synced: [calendar.id], refused: stale });
    return calls.slice(before).filter(([operation, table]) => operation === "list" && table === "calendars").length;
  };
  assert.deepEqual([await readsFor(1), await readsFor(59)], [1, 1]);
});

// D-253: a new event goes to the one calendar chosen for new events, there first.
test("a new event is made in the calendar chosen for new events, there first; with none chosen it stays here", async () => {
  const { tables, rec, schedule } = home();
  const { ask, asked } = provider({ watch: { channelId: "ch-1" }, changes: { expired: false, events: [], nextPageToken: "", syncToken: "s" } });
  let answer = { status: "done", result: { id: "g-new", etag: "e1" } };
  const layer = createCalendarSync({ schedule, rec, ask: (calendar, action, input) => (action === "add_calendar_event" ? (asked.push({ via: action, ...input }), answer) : ask(calendar, action, input)), notices, now: NOW, zone: ZONE });
  const family = (await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" })).calendar;
  const work = (await layer.link({ provider: "Outlook", account: "pat@work.example", externalId: "c1", name: "Work" })).calendar;
  const swim = { title: "Swim", starts: "2030-03-04T15:00:00.000Z", notes: "Pool 2" };
  assert.equal(await layer.makeThere(swim), null, "none chosen: the home's own");
  await layer.chooseNewEvents(work.id);
  await layer.chooseNewEvents(family.id);
  assert.deepEqual([...tables.calendars.values()].map((calendar) => [calendar.name, Boolean(calendar.new_events)]), [["Family", true], ["Work", false]], "one at a time");
  const made = await layer.makeThere(swim);
  assert.deepEqual([made.calendar.id, made.externalId, made.version], [family.id, "g-new", "e1"]);
  assert.deepEqual(asked.filter((entry) => entry.via === "add_calendar_event").map(({ calendarId, start, end, description }) => [calendarId, start, end, description]), [
    ["fam@group", "2030-03-04T15:00:00Z", "2030-03-04T16:00:00Z", "Pool 2"]
  ], "an hour when it has no end");
  answer = { error: "Calendar is read-only." };
  assert.deepEqual(await layer.makeThere(swim), { notify: "Google Calendar didn't take the new event, so nothing was added: Calendar is read-only.", waiting: false });
  await layer.chooseNewEvents("");
  assert.equal(await layer.makeThere(swim), null, "no longer chosen");
});

// D-254: the platform's schedule is told of each calendar linked, kept current (so one linked before joins it) or
// unlinked; keeping one current renews its notices when they end within a day, then syncs it.
test("the schedule hears of a calendar linked, kept current and unlinked; keeping it current renews its notices", async () => {
  const { tables, rec, schedule } = home();
  const { asked, ask } = provider({ watch: { channelId: "ch-1", ends: "2030-03-01T20:00:00.000Z" }, stop: {}, changes: { expired: false, events: [], nextPageToken: "", syncToken: "s" } });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const watches = () => asked.filter((entry) => entry.action === "watch").length;
  assert.equal(watches(), 1);
  assert.equal((await layer.keepCurrent(calendar.id)).done, true);
  assert.equal(watches(), 2, "notices ending within a day are asked for again");
  assert.deepEqual(asked.filter((entry) => entry.action === "watch").map((entry) => entry.address), ["https://copy.test/api/hooks/Google", "https://copy.test/api/hooks/Google"]);
  await layer.unlink(calendar.id);
  assert.deepEqual(await layer.keepCurrent(calendar.id), { unlinked: true });
  // The link's claim (by provider, account and id) let go of and taken off the schedule once it had made the calendar.
  const claim = linkingOf("Google", "pat@example.com", "fam@group");
  assert.deepEqual([schedule.noted, schedule.forgotten], [[calendar.id, calendar.id], [claim, calendar.id]]);
  assert.equal(tables.calendars.size, 1);
});

test("a repeating event kept as one object: an occurrence gone within the span read is cancelled, one outside it kept, all with the series", async () => {
  const { tables, rec, schedule } = home();
  const series = "https://dav.example/cal/weekly.ics";
  const span = { from: "2030-02-01T00:00:00.000Z", to: "2031-03-01T00:00:00.000Z" };
  const occurrence = (start) => event(`${series}#${start}`, "o1", { start, end: start.replace("T15", "T16"), series, span });
  let pages = [[occurrence("2030-03-04T15:00:00Z"), occurrence("2030-03-11T15:00:00Z"), event("https://dav.example/cal/one.ics", "s1", { series: "https://dav.example/cal/one.ics", span })]];
  const { ask } = provider({ watch: { none: true }, changes: () => ({ expired: false, events: pages.shift() || [], nextPageToken: "", syncToken: "t" }) });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "CalDAV", account: "pat at dav.example", externalId: "https://dav.example/cal/", name: "Family" });
  const live = () => [...tables.events.values()].filter((row) => row.status !== "Cancelled").map((row) => row.starts).sort();
  assert.deepEqual(live(), ["2030-03-04T15:00:00.000Z", "2030-03-04T15:00:00.000Z", "2030-03-11T15:00:00.000Z"]);
  assert.deepEqual([tables.calendars.get(String(calendar.id)).channel_id, tables.calendars.get(String(calendar.id)).live_problem], ["", ""], "no notices, and no problem said");

  // An occurrence kept from before the span (read later, its span moved on) stays; the one no longer there goes.
  const old = await rec("create", "events", { title: "Earlier", starts: "2030-01-07T15:00:00.000Z", status: "Confirmed" });
  await rec("create", "calendar_events", { event: old.id, calendar: calendar.id, external_id: `${series}#2030-01-07T15:00:00Z`, version: "o0" });
  pages = [[{ ...occurrence("2030-03-04T15:00:00Z"), etag: "o2" }]];
  await layer.sync(calendar.id);
  assert.deepEqual(live(), ["2030-01-07T15:00:00.000Z", "2030-03-04T15:00:00.000Z", "2030-03-04T15:00:00.000Z"]);

  // The series removed there: every occurrence kept for it cancelled, the other object's event untouched.
  pages = [[{ id: series, cancelled: true, series, etag: "", span }]];
  await layer.sync(calendar.id);
  assert.deepEqual(live(), ["2030-03-04T15:00:00.000Z"]);
});

test("a calendar feed's events are only read here: a change, a removal or new events there are refused in words", async () => {
  const { tables, rec, schedule } = home();
  const feedEvent = event("https://club.example/f.ics#final", "f1", { series: "https://club.example/f.ics", span: { from: "2030-01-01T00:00:00.000Z", to: "2031-01-01T00:00:00.000Z" } });
  const { asked, ask } = provider({ watch: { none: true }, changes: { expired: false, events: [feedEvent], nextPageToken: "", syncToken: "h1" } });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Calendar feed", account: "Club fixtures", externalId: "https://club.example/f.ics", name: "Club fixtures" });
  const [kept] = [...tables.events.values()];
  const before = asked.length;
  const words = "This event comes from a calendar feed, which is read-only here: it changes where the feed is published.";
  assert.deepEqual(await layer.changeEvent(kept.id, { title: "Final (moved)" }), { notify: words });
  assert.deepEqual(await layer.removeEvent(kept.id), { notify: words });
  await assert.rejects(layer.chooseNewEvents(calendar.id), { message: "A calendar feed is read-only here, so new events can't go to it." });
  assert.deepEqual([asked.length, tables.events.get(kept.id).title], [before, "Event https://club.example/f.ics#final"], "nothing asked of the feed, nothing changed here");
});

// A read answers at most a hundred rows: what the layer takes as whole (a series' links, the home's linked calendars) is
// read a page at a time, so nothing past the first hundred is lost.
test("a series of more than a hundred events: one gone from it is cancelled, however many it holds", async () => {
  const { tables, rec, schedule } = home();
  const span = { from: "2030-02-01T00:00:00.000Z", to: "2031-03-01T00:00:00.000Z" };
  const occurrences = (count) => Array.from({ length: count }, (_, index) => ({ ...event(`feed#${index}`, "v1"), series: "feed", span }));
  let shown = occurrences(150);
  const { ask } = provider({ watch: { none: true }, changes: (input) => ({ expired: false, events: input.syncToken ? shown : occurrences(150), nextPageToken: "", syncToken: "s1" }) });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Calendar feed", account: "Holidays", externalId: "https://feeds.example/h.ics", name: "Holidays" });
  shown = occurrences(149).map((entry) => ({ ...entry, etag: "v2" }));
  await layer.sync(calendar.id);
  const cancelled = [...tables.calendar_events.values()].filter((link) => !link.external_id).map((link) => tables.events.get(String(link.event)).title);
  assert.deepEqual(cancelled, ["Event feed#149"], "the 150th, past the first hundred links, is found gone");
});

test("the picker shows every linked calendar as linked, past the first hundred", async () => {
  const { rec, schedule } = home();
  const ids = Array.from({ length: 120 }, (_, index) => `cal-${index}`);
  for (const id of ids) await rec("create", "calendars", { name: id, provider: "Google", account: "pat@example.com", external_id: id });
  const ask = async (calendar) => (calendar.provider === "Google"
    ? { accounts: [{ account: "pat@example.com", calendars: ids.map((id) => ({ id, name: id, access: "owner" })) }] }
    : { error: "no account", code: "apps_connected_not_allowed" });
  const { calendars } = await createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE }).available();
  assert.deepEqual(calendars.filter((entry) => !entry.linked).map((entry) => entry.id), []);
});

test("a feed linked by its link before shows linked in the picker, which lists it by the id made from its link", async () => {
  const { rec, schedule } = home();
  const link = "https://club.example/fixtures.ics";
  const before = await rec("create", "calendars", { name: "Club", provider: "Calendar feed", account: "Club fixtures", external_id: link });
  const { createHash } = await import("node:crypto");
  const id = `feed:${createHash("sha256").update(link).digest("base64url").slice(0, 22)}`;
  const ask = async (calendar) => (calendar.provider === "Calendar feed"
    ? { accounts: [{ account: "Club fixtures", calendars: [{ id, name: "Club", access: "reader" }] }] }
    : { error: "no account", code: "apps_connected_not_allowed" });
  const { calendars } = await createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE }).available();
  assert.deepEqual(calendars.map((entry) => [entry.id, entry.linked]), [[id, before.id]]);
});

// What a page of events costs at 5 and at 50 (a Google page, and a CalDAV page with a series removed) is counted on the
// test database, in statements, by calendarSeriesCounts.integration.test.js.

test("a calendar's count is its events: a change, or the whole calendar read again after its place expired, never adds them twice", async () => {
  const { rec, tables, schedule } = home();
  let answer = { expired: false, events: [event("a", "1"), event("b", "1"), event("c", "1")], nextPageToken: "", syncToken: "s1" };
  const changes = (input) => (input.syncToken === "gone" ? { expired: true } : answer);
  const layer = createCalendarSync({ schedule, rec, ask: provider({ watch: { none: true }, changes }).ask, notices, now: NOW, zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const count = () => tables.calendars.get(String(calendar.id)).events_in;
  assert.equal(count(), 3);
  answer = { expired: false, events: [event("a", "2"), event("d", "1")], nextPageToken: "", syncToken: "s2" };
  await layer.sync(calendar.id);
  assert.equal(count(), 4, "one changed, one new");
  answer = { expired: false, events: [{ ...event("b", "2"), cancelled: true }], nextPageToken: "", syncToken: "s3" };
  await layer.sync(calendar.id);
  assert.equal(count(), 3, "one cancelled");
  tables.calendars.get(String(calendar.id)).cursor = "gone";
  answer = { expired: false, events: [event("a", "2"), event("c", "1"), event("d", "1")], nextPageToken: "", syncToken: "s4" };
  await layer.sync(calendar.id);
  assert.equal(count(), 3, "read whole again, each counted once");
});

test("a calendar linked before its account was renamed still shows linked in the picker: matched by the account's address", async () => {
  const { rec, schedule } = home();
  const before = await rec("create", "calendars", { name: "Family", provider: "Google", account: "Work · pat@example.com", external_id: "fam@group" });
  const ask = async (calendar) => (calendar.provider === "Google"
    ? { accounts: [{ account: "Personal · pat@example.com", calendars: [{ id: "fam@group", name: "Family", access: "owner" }] }] }
    : { error: "no account", code: "apps_connected_not_allowed" });
  const { calendars } = await createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE }).available();
  assert.deepEqual(calendars.map((entry) => entry.linked), [before.id]);
});

// The quality pass (2026-12-06): what a person meets when the home won't take what a calendar sends, and when a calendar
// chosen for new events was unlinked meanwhile (another tab, another member).
test("a page of events the home won't take (an app's rule) is the calendar's problem in words, kept on its row, never a failed sync", async () => {
  const { tables, rec, schedule } = home();
  const refusing = async (operation, table, ...args) => {
    if (operation === "createMany" && table === "events") throw new GateError(400, "Title: the Diary app takes no events on Sundays.", { code: "apps_rule_refused" });
    return rec(operation, table, ...args);
  };
  const { ask } = provider({ watch: { channelId: "ch" }, changes: { expired: false, events: [event("e1", "v1")], nextPageToken: "", syncToken: "s1" } });
  const layer = createCalendarSync({ schedule, rec: refusing, ask, notices, now: NOW, zone: ZONE });
  const { calendar, read } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const words = "Syncing with Google stopped: the home didn't take one of its events (Title: the Diary app takes no events on Sundays). It's tried again every 15 minutes.";
  assert.deepEqual(read, { changed: 0, done: false, total: 0, problem: words });
  const kept = tables.calendars.get(calendar.id);
  assert.deepEqual([kept.problem, kept.cursor, kept.synced ?? null], [words, "", null], "its place is kept, so the next turn tries the page again");
});

test("an event's title and notes longer than the home's fields hold come in cut to what they hold", async () => {
  const { tables, rec, schedule } = home();
  const long = event("e1", "v1", { title: "T".repeat(10050), description: "N".repeat(25000) });
  const { ask } = provider({ watch: { none: true }, changes: { expired: false, events: [long], nextPageToken: "", syncToken: "s1" } });
  await createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE }).link({ provider: "CalDAV", account: "pat at dav.example", externalId: "https://dav.example/cal/", name: "Home" });
  const [kept] = [...tables.events.values()];
  assert.deepEqual([kept.title.length, kept.notes.length], [10000, 20000]);
});

test("new events go only to a calendar still linked: one unlinked meanwhile is refused in words, and nothing changes", async () => {
  const { tables, rec, schedule } = home();
  const { ask } = provider({ watch: { channelId: "ch" }, changes: { expired: false, events: [], nextPageToken: "", syncToken: "s1" } });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const { calendar: family } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const { calendar: work } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "work@group", name: "Work" });
  await layer.chooseNewEvents(family.id);
  await layer.unlink(work.id);
  await assert.rejects(layer.chooseNewEvents(work.id), { message: "That calendar isn't linked any more, so new events can't go to it." });
  assert.deepEqual([tables.calendars.get(family.id).new_events, tables.calendars.get(work.id).new_events ?? false], [true, false]);
});

// Tutorial bug 62: Link calendars said "Connect" for a home whose Google Calendar was connected, because the layer asked
// the connected apps for an action none of them offers. Here through the real runner (appConnected.js), as homeLayers.js
// wires it, with Google's API standing in and only Google Calendar connected.
test("the picker lists a connected Google Calendar's calendars through the connected accounts, and names the others not connected", async (context) => {
  const catalogue = [googleCalendar, outlook, caldav, icsFeed];
  const connected = createAppConnected({
    integrations: {
      app: (id) => catalogue.find((entry) => entry.id === id) || null,
      appName: (id) => catalogue.find((entry) => entry.id === id)?.name || id,
      toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [], connected: ["google-calendar"] }),
      reachableAccounts: async () => [{ id: "4", pluginId: "google-calendar", name: "", label: "pat@example.com", status: "connected", userId: "7" }],
      connections: { accessToken: async () => accessOf("k") },
      connectors: { apps: () => [] }
    },
    profiles: { findById: async () => ({ email: "pat@example.com" }) },
    env: { APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test/" },
    records: { work: null, bots: null, turns: null },
    apps: null,
    approvals: { decide: async () => "allow" }
  });
  routeFetch(context, {
    "/users/me/calendarList": [200, { items: [{ id: "pat@example.com", summary: "Pat", primary: true, accessRole: "owner", backgroundColor: "#9fe1e7" }] }]
  });
  const systemContext = () => ({ forWorkspace: (workspaceId, { actorId }) => ({ workspaceId, actor: { id: actorId } }) });
  const ask = layerAsk({ connected: () => connected, systemContext }, {
    workspaceId: "1",
    actorOf: () => "7",
    providers: { Google: "google-calendar", Outlook: "outlook", CalDAV: "caldav", "Calendar feed": "ics-feed" },
    personAsked: true,
    missing: "no one is named to link it as"
  });
  const { rec, schedule } = home();
  const notConnected = (provider, name) => ({ provider, problem: `No ${name} account is connected yet: one is added in Connect accounts`, notAllowed: false });
  assert.deepEqual(await createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE }).available(), {
    // The account as the calendar tools name it among every kind of calendar, which a sync later names again.
    calendars: [{ provider: "Google", account: "Google Calendar: pat@example.com", id: "pat@example.com", name: "Pat", colour: "#9fe1e7", primary: true, writable: true, linked: null, status: null }],
    problems: [notConnected("Outlook", "Outlook"), notConnected("CalDAV", "CalDAV calendar"), notConnected("Calendar feed", "Calendar feed")]
  });
});

// A calendar's colour is drawn as a style on every member's picker, so a link keeps only a colour's own #-code: anything
// else sent with it (an address the browser would fetch) is kept as no colour.
test("a calendar linked with a colour that isn't a #-code keeps no colour, and one that is keeps it", async () => {
  const { tables, rec, schedule } = home();
  const { ask } = provider({ watch: { channelId: "sub-1", resourceId: "r", ends: "2030-03-04T00:00:00.000Z" }, changes: { expired: false, events: [], nextPageToken: "", syncToken: "s1" } });
  const layer = createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE });
  const tracked = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "c1", name: "Work", colour: "url(https://tracker.example/p.png)" });
  const kept = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "c2", name: "Home", colour: "#1A73e8" });
  assert.deepEqual([tables.calendars.get(tracked.calendar.id).colour, tables.calendars.get(kept.calendar.id).colour], ["", "#1A73e8"]);
});

// A feed linked by its link before keeps the link as its id, and the link is the feed's secret: a picker with no name
// for it names it by the id made from the link, never by the link.
test("a feed linked by its link before, with no name, is named in the picker by the id made from its link", async () => {
  const { rec, schedule } = home();
  const link = "https://club.example/secret-fixtures.ics";
  await rec("create", "calendars", { name: "", provider: "Calendar feed", account: "Club fixtures", external_id: link });
  const ask = async () => ({ accounts: [] });
  const { calendars } = await createCalendarSync({ schedule, rec, ask, notices, now: NOW, zone: ZONE }).available();
  assert.deepEqual(calendars.map((entry) => JSON.stringify(entry).includes(link)), [false]);
});
