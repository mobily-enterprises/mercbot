import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { createCalendarSync } from "../../packages/apps/src/server/calendarSync.js";
import { layerRecords } from "../../packages/apps/src/server/layerAccess.js";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";

// The calendar layer's sync (D-246) on the test database, its records read and written through the real data gate, where
// calendarSync.test.js's in-memory home stands in for it: linking reads a calendar's events in, a sync changes only what
// changed and cancels what went, the whole read after the provider forgot its place cancels what it no longer has, past
// a read's first hundred rows, and a page costs the same statements at 5 events as at 50. On a CalDAV calendar each
// object of a page is its own series (caldavApps.js), so the layer reads the page's series' links together and cancels
// what's gone from them together (calendarSync.js closeSeries): a page of 50 objects costs the statements a page of 5
// does, and a repeating series removed with 50 occurrences those of one with 5. Stand-ins for Google and the CalDAV
// server answer as googleApps.js's and caldavApps.js's calendarChanges do.

const SPAN = Object.freeze({ from: "2030-02-01T00:00:00.000Z", to: "2031-03-01T00:00:00.000Z" });
const NOW = () => new Date("2030-03-01T09:00:00Z");
// The home's time zone, as homeZone.js answers it for a home that chose none: every calendar layer has its home's.
const ZONE = async () => "UTC";
/** One event as the CalDAV server's page names it: its series, and the span it was read for. */
const davEvent = (id, etag, series, start = "2030-03-04T15:00:00Z") => ({
  id, etag, series, span: SPAN, cancelled: false, title: `Event ${id}`, start, end: start.replace("T15", "T16"), location: "", description: ""
});
/** The layers' schedule, standing in: every lease free (the lease isn't what this counts). */
const SCHEDULE = Object.freeze({ note: async () => {}, forget: async () => {}, lease: async () => async () => {} });

/** A home of its own on the test database with the shared calendar tables, and the layer's records through its data gate. */
async function calendarHome(context, slug) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const { registry, gate } = appsParts(home, { context });
  const ctx = { options: home.options, actor: { type: "system", id: null, name: "Calendars" }, via: { kind: "layer" } };
  await createTableCatalog({ registry, gate }).ensureTable(home.ctx({ type: "person", id: home.userId, name: "Pat" }), "calendar_events");
  const rec = layerRecords(gate, ctx, await registry.loadTables(home.options));
  /** Every row of `table` the formula `where` finds, a page of a hundred at a time, as the layer reads them. */
  const every = async (table, where, params) => {
    const rows = [];
    for (let number = 1; ; number += 1) {
      const found = await rec("list", table, { where, params, page: number });
      rows.push(...found);
      if (found.length < 100) return rows;
    }
  };
  return { knex: home.knex, rec, every };
}

const notices = { address: async () => "https://copy.test/api/hooks/layers/x", token: () => "sealed" };
/** One event as Google's page names it, at a time in the days its whole read covers. */
const googleEvent = (id, etag, extra = {}) => ({
  id, etag, cancelled: false, title: `Event ${id}`, start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z", location: "", description: "", ...extra
});
/** Google answering the layer: notices refused (none), and each read the page `changes` answers for its input. */
const google = (changes) => async (_calendar, _action, input) => (input.action === "watch" ? { none: true } : changes(input));
const GOOGLE_CALENDAR = Object.freeze({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });

test("on the test database, linking a calendar reads its events in, and a sync changes only what changed and cancels what went", async (context) => {
  const { rec, every } = await calendarHome(context, "calendar-sync-gate");
  let page = { expired: false, events: [googleEvent("e1", "v1"), googleEvent("e2", "v1")], nextPageToken: "", syncToken: "s1" };
  const layer = createCalendarSync({ rec, ask: google(() => page), notices, schedule: SCHEDULE, now: NOW, zone: ZONE });
  const { calendar, read } = await layer.link(GOOGLE_CALENDAR);
  assert.deepEqual(read, { changed: 2, done: true, total: 2 });
  const kept = await rec("get", "calendars", calendar.id);
  assert.deepEqual([kept.provider, kept.external_id, kept.cursor, kept.events_in], ["Google", "fam@group", "s1", 2]);
  const events = async () => (await every("events", "=id in params.ids", {
    ids: (await every("calendar_events", "=calendar == params.calendar", { calendar: calendar.id })).map((link) => String(link.event))
  })).map((row) => [row.title, row.status]).sort();
  assert.deepEqual(await events(), [["Event e1", "Confirmed"], ["Event e2", "Confirmed"]]);

  page = { expired: false, events: [googleEvent("e1", "v1"), googleEvent("e2", "v2", { title: "Moved" }), googleEvent("e3", "", { cancelled: true })], nextPageToken: "", syncToken: "s2" };
  assert.deepEqual(await layer.sync(calendar.id), { changed: 1, done: true, total: 2 }, "e1 left alone; e2 changed; e3, never here, skipped and not counted");
  assert.deepEqual(await events(), [["Event e1", "Confirmed"], ["Moved", "Confirmed"]]);

  page = { expired: false, events: [googleEvent("e2", "", { cancelled: true })], nextPageToken: "", syncToken: "s3" };
  await layer.sync(calendar.id);
  assert.deepEqual(await events(), [["Event e1", "Confirmed"], ["Moved", "Cancelled"]]);
});

test("on the test database, the whole read after Google forgot its place cancels the one linked event of 150 it no longer has", async (context) => {
  const { rec, every } = await calendarHome(context, "calendar-whole-read");
  const events = (count) => Array.from({ length: count }, (_, index) => googleEvent(`e${index + 1}`, "v1"));
  let answer = { expired: false, events: events(150), nextPageToken: "", syncToken: "s1" };
  // Asked from its place (s1), Google has forgotten it (410): the layer reads the whole calendar again.
  const layer = createCalendarSync({ rec, ask: google((input) => (input.syncToken === "s1" ? { expired: true } : answer)), notices, schedule: SCHEDULE, now: NOW, zone: ZONE });
  const { calendar } = await layer.link(GOOGLE_CALENDAR);
  answer = { expired: false, events: events(149), nextPageToken: "", syncToken: "s2" };
  await layer.sync(calendar.id);
  const links = await every("calendar_events", "=calendar == params.calendar", { calendar: calendar.id });
  const unlinked = links.filter((link) => !link.external_id).map((link) => String(link.event));
  const ids = links.map((link) => String(link.event));
  const cancelled = [];
  // A formula's list holds at most a hundred ids: the events are read a hundred ids at a time.
  for (let at = 0; at < ids.length; at += 100) cancelled.push(...await every("events", "=id in params.ids && status == params.gone", { ids: ids.slice(at, at + 100), gone: "Cancelled" }));
  assert.deepEqual([links.length, cancelled.map((row) => row.title), cancelled.map((row) => String(row.id))], [150, ["Event e150"], unlinked], "the 150th, past a read's first hundred, cancelled and no longer linked");
  assert.equal((await rec("get", "calendars", calendar.id)).cursor, "s2");
});

test("on the test database, a Google page costs the same statements for 50 events as for 5, made or changed", async (context) => {
  const { knex, rec } = await calendarHome(context, "calendar-page-counts");
  /** The statements linking a calendar (`name`) of `size` events costs, and a sync changing every one of them. */
  const statementsFor = async (size, name) => {
    let version = "v1";
    const page = () => ({ expired: false, events: Array.from({ length: size }, (_, index) => googleEvent(`e${index}`, version)), nextPageToken: "", syncToken: "s1" });
    const layer = createCalendarSync({ rec, ask: google(page), notices, schedule: SCHEDULE, now: NOW, zone: ZONE });
    let calendar = null;
    const linked = await queriesDuring(knex, async () => {
      ({ calendar } = await layer.link({ ...GOOGLE_CALENDAR, externalId: `${name}@group`, name }));
    });
    version = "v2";
    let read = null;
    const changed = await queriesDuring(knex, async () => {
      read = await layer.sync(calendar.id);
    });
    assert.deepEqual(read, { changed: size, done: true, total: size });
    return { linked, changed };
  };
  // The home's first calendar is linked first, uncounted: it finds no calendar there before it.
  await statementsFor(5, "First");
  const few = await statementsFor(5, "Few");
  const many = await statementsFor(50, "Many");
  context.diagnostic(`statements: 5 events ${JSON.stringify(few)}, 50 events ${JSON.stringify(many)}`);
  assert.deepEqual(many, few, `5 events: ${JSON.stringify(few)}; 50: ${JSON.stringify(many)}`);
});

test("a CalDAV page costs the same statements for 50 objects as for 5, and a series removed for 50 occurrences as for 5", async (context) => {
  const { knex, rec } = await calendarHome(context, "calendar-series-counts");

  /** The statements a sync of `size` objects changed costs, and one of a series of `size` occurrences removed. */
  const statementsFor = async (size) => {
    const base = `https://dav.example/cal-${size}/`;
    const weekly = `${base}weekly.ics`;
    const objects = (etag) => Array.from({ length: size }, (_, index) => davEvent(`${base}${index}.ics`, etag, `${base}${index}.ics`));
    const occurrences = Array.from({ length: size }, (_, index) => {
      const start = new Date(Date.parse("2030-03-04T15:00:00Z") + index * 7 * 86400000).toISOString().replace(".000Z", "Z");
      return davEvent(`${weekly}#${start}`, "w1", weekly, start);
    });
    let page = [...objects("o1"), ...occurrences];
    const ask = async (_calendar, _action, input) => (input.action === "watch" ? { none: true } : { expired: false, events: page, nextPageToken: "", syncToken: "t" });
    const layer = createCalendarSync({ rec, ask, notices, schedule: SCHEDULE, now: NOW, zone: ZONE });
    const { calendar, read } = await layer.link({ provider: "CalDAV", account: "pat at dav.example", externalId: base, name: `Family ${size}` });
    assert.equal(read.done, true);
    page = objects("o2");
    const changed = await queriesDuring(knex, () => layer.sync(calendar.id));
    page = [{ id: weekly, cancelled: true, series: weekly, etag: "", span: SPAN }];
    const removed = await queriesDuring(knex, () => layer.sync(calendar.id));
    // What it left: every object's event, at its new version, and none of the series' occurrences.
    const links = [];
    for (let number = 1; ; number += 1) {
      const found = await rec("list", "calendar_events", { where: "=calendar == params.calendar", params: { calendar: calendar.id }, page: number });
      links.push(...found);
      if (found.length < 100) break;
    }
    const linked = links.filter((link) => link.external_id);
    assert.deepEqual(
      [linked.length, new Set(linked.map((link) => link.version)).size, links.length - linked.length],
      [size, 1, size],
      "each object linked at its new version; each occurrence unlinked"
    );
    const cancelled = await rec("list", "events", { where: "=id in params.ids && status == params.gone", params: { ids: links.filter((link) => !link.external_id).map((link) => String(link.event)), gone: "Cancelled" } });
    assert.equal(cancelled.length, size, "each occurrence of the series removed is cancelled");
    return { changed, removed };
  };

  const few = await statementsFor(5);
  const many = await statementsFor(50);
  context.diagnostic(`statements: 5 objects ${JSON.stringify(few)}, 50 objects ${JSON.stringify(many)}`);
  assert.deepEqual(many, few, `5 objects: ${JSON.stringify(few)}; 50: ${JSON.stringify(many)}`);
});
