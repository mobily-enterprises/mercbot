import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { createCalendarSync } from "../../packages/apps/src/server/calendarSync.js";
import { layerRecords } from "../../packages/apps/src/server/layerAccess.js";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";

// A CalDAV calendar on the test database (D-246): each object of a page is its own series (caldavApps.js), so the layer
// reads the page's series' links together and cancels what's gone from them together (calendarSync.js closeSeries). A
// page of 50 objects costs the statements a page of 5 does, and a repeating series removed with 40 occurrences those of
// one with 3. A stand-in for the CalDAV server answers as caldavApps.js's calendarChanges does.

const SPAN = Object.freeze({ from: "2030-02-01T00:00:00.000Z", to: "2031-03-01T00:00:00.000Z" });
const NOW = () => new Date("2030-03-01T09:00:00Z");
/** One event as the CalDAV server's page names it: its series, and the span it was read for. */
const davEvent = (id, etag, series, start = "2030-03-04T15:00:00Z") => ({
  id, etag, series, span: SPAN, cancelled: false, title: `Event ${id}`, start, end: start.replace("T15", "T16"), location: "", description: ""
});
/** The layers' schedule, standing in: every lease free (the lease isn't what this counts). */
const SCHEDULE = Object.freeze({ note: async () => {}, forget: async () => {}, lease: async () => async () => {} });

test("a CalDAV page costs the same statements for 50 objects as for 5, and a series removed for 40 occurrences as for 3", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "calendar-series-counts" });
  const { knex } = home;
  const { registry, gate } = appsParts(home, { trustMs: Infinity });
  const ctx = { options: home.options, actor: { type: "system", id: null, name: "Calendars" }, via: { kind: "layer" } };
  await createTableCatalog({ registry, gate }).ensureTable(home.ctx({ type: "person", id: home.userId, name: "Pat" }), "calendar_events");
  const rec = layerRecords(gate, ctx, await registry.loadTables(home.options));
  const notices = { address: async () => "https://copy.test/api/hooks/layers/x", token: () => "sealed" };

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
    const layer = createCalendarSync({ rec, ask, notices, schedule: SCHEDULE, now: NOW });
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
