import assert from "node:assert/strict";
import test from "node:test";
import { createCalendarSync } from "../../packages/apps/src/server/calendarSync.js";
import { GateError } from "../../packages/apps/src/server/validate.js";

// The quality pass (6 Dec, the person's standing rule): an event says it's all day (`all_day`, the field the Calendar app
// adds to the home's shared events), written by the calendar layer as it reads it in or changes, so Month, Week, Today
// and Agenda show it on its own day in every time zone. A home whose events have no such field (a calendar linked from a
// chat, no Calendar app) syncs as before: the layer finds that out once and writes without it.

/** A home's records as the layer reads and writes them; with `allDayField: false` its events refuse all_day, as the gate does. */
function home({ allDayField = true } = {}) {
  const tables = { calendars: new Map(), calendar_events: new Map(), events: new Map() };
  let next = 1;
  const refused = [];
  const check = (table, values) => {
    if (table === "events" && !allDayField && Object.hasOwn(values, "all_day")) {
      refused.push(table);
      throw new GateError(400, 'Events has no field "all_day".', { code: "apps_record_field_unknown", params: { table: "Events", field: "all_day" } });
    }
  };
  const rec = async (operation, table, ...args) => {
    const rows = tables[table];
    if (operation === "get") return rows.get(String(args[0])) ? { ...rows.get(String(args[0])) } : null;
    if (operation === "create") {
      check(table, args[0]);
      const row = { id: String(next++), ...args[0] };
      rows.set(row.id, row);
      return { ...row };
    }
    if (operation === "update") {
      check(table, args[1]);
      return { ...Object.assign(rows.get(String(args[0])), args[1]) };
    }
    if (operation === "createMany") {
      for (const values of args[0]) check(table, values);
      return args[0].map((values) => {
        const row = { id: String(next++), ...values };
        rows.set(row.id, row);
        return { ...row };
      });
    }
    if (operation === "updateMany") {
      for (const { values } of args[0]) check(table, values);
      return args[0].map(({ id, values }) => ({ ...Object.assign(rows.get(String(id)), values) }));
    }
    // The where formulas the layer asks, read as calendarSync.test.js's stand-in reads them, a page of a hundred at a time.
    const { where, params, limit, page = 1 } = args[0];
    const size = Math.min(limit || 100, 100);
    const condition = where.slice(1)
      .replace(/(\w+)\.startsWith\(params\.(\w+)\)/gu, "String(row.$1 ?? '').startsWith(params.$2)")
      .replace(/(\w+) in params\.(\w+)/gu, "params.$2.includes(row.$1)")
      .replace(/(\w+) (>=|<=) params\.(\w+)/gu, "(row.$1 ? String(row.$1) $2 String(params.$3) : false)")
      .replace(/(\w+) == params\.(\w+)/gu, "String(row.$1) === String(params.$2)")
      .replace(/(\w+) != params\.(\w+)/gu, "String(row.$1 ?? '') !== String(params.$2)");
    const matches = new Function("row", "params", `return ${condition};`);
    const found = [...rows.values()].filter((row) => matches(row, params));
    return found.slice((page - 1) * size, page * size).map((row) => ({ ...row }));
  };
  return { tables, rec, refused };
}

const SCHEDULE = Object.freeze({ note: async () => {}, forget: async () => {}, lease: async () => async () => {} });
// The home's time zone, as homeZone.js answers it for a home that chose none: every calendar layer has its home's.
const ZONE = async () => "UTC";
const notices = { address: async () => "https://copy.test/api/hooks/x", token: (id) => `sealed:${id}` };
const event = (id, etag, extra = {}) => ({ id, etag, cancelled: false, title: `Event ${id}`, start: "2030-01-15T09:00:00Z", end: "2030-01-15T10:00:00Z", description: "", ...extra });

function provider(events) {
  const state = { events };
  const ask = async (_calendar, _action, input) => {
    if (input.channelId !== undefined) return { channelId: "ch" };
    return { expired: false, events: state.events, nextPageToken: "", syncToken: "s1" };
  };
  return { ask, state };
}

test("the layer writes whether each event is all day as it reads it in, and again when the calendar changes it", async () => {
  const { tables, rec } = home();
  const { ask, state } = provider([event("e1", "v1"), event("e2", "v1", { start: "2030-01-15", end: "2030-01-16" })]);
  const layer = createCalendarSync({ schedule: SCHEDULE, rec, ask, notices, now: () => new Date("2030-01-14T00:00:00Z"), zone: ZONE });
  const { calendar } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  const events = () => [...tables.events.values()].map((row) => [row.title, row.starts, row.all_day]);
  assert.deepEqual(events(), [["Event e1", "2030-01-15T09:00:00.000Z", false], ["Event e2", "2030-01-15T12:00:00.000Z", true]]);
  // e1 becomes all day there, e2 an event at a time.
  state.events = [event("e1", "v2", { start: "2030-01-16", end: "2030-01-17" }), event("e2", "v2", { start: "2030-01-15T14:00:00Z", end: "2030-01-15T15:00:00Z" })];
  await layer.sync(calendar.id);
  assert.deepEqual(events(), [["Event e1", "2030-01-16T12:00:00.000Z", true], ["Event e2", "2030-01-15T14:00:00.000Z", false]]);
});

test("a home whose events can't say all day syncs as before: asked once, then written without it", async () => {
  const { tables, rec, refused } = home({ allDayField: false });
  const { ask, state } = provider([event("e1", "v1"), event("e2", "v1", { start: "2030-01-15", end: "2030-01-16" })]);
  const layer = createCalendarSync({ schedule: SCHEDULE, rec, ask, notices, now: () => new Date("2030-01-14T00:00:00Z"), zone: ZONE });
  const { calendar, read } = await layer.link({ provider: "Google", account: "pat@example.com", externalId: "fam@group", name: "Family" });
  assert.deepEqual(read, { changed: 2, done: true, total: 2 });
  state.events = [event("e1", "v2", { title: "Moved" })];
  await layer.sync(calendar.id);
  assert.deepEqual([...tables.events.values()].map((row) => [row.title, Object.hasOwn(row, "all_day")]), [["Moved", false], ["Event e2", false]]);
  assert.deepEqual([...tables.calendar_events.values()].map((row) => row.all_day), [false, true], "the links still say which is all day");
  assert.equal(refused.length, 1, "the layer asked once, then wrote without it");
});
