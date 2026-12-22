import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appsHome, appsParts, holdRegistryClock, startAppsOnce } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A table that refuses overlapping time ranges within a group (D-334): `noOverlap` names its start and end fields and,
// optionally, the field whose value is the group (one room, one booking at a time). The data gate takes a lock on the
// table and the group in the write's own transaction, then looks for a live record whose range overlaps in the query, so
// two saves at once, on two servers, never both get in. Ranges that only touch (one ends at 11:00, the next starts then)
// don't overlap. A table stored before the option, with no options at all, takes any records. Each test makes its own
// home on the file's started features.

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

const person = (home) => ({ type: "person", id: home.userId, name: "Pat" });
const at = (time, day = "2027-03-01") => `${day}T${time}:00.000Z`;

/** A new home with rooms (Room 1, Room 2) and a bookings table made with `bookings`' settings. */
async function homeWith(context, bookings = {}) {
  const home = await appsHome(context, { shared, slug: "apps-overlap" });
  await home.apps.registry.createTable(person(home), { key: "rooms", fields: [{ key: "name", type: "text" }] }, home.options);
  const table = await home.apps.registry.createTable(person(home), {
    key: "bookings",
    fields: [
      { key: "room", type: "link", target: "rooms" },
      { key: "starts", type: "datetime" },
      { key: "ends", type: "datetime" },
      { key: "day", type: "date" },
      { key: "leaves", type: "date" }
    ],
    noOverlap: { start: "starts", end: "ends", within: "room" },
    ...bookings
  }, home.options);
  const ctx = home.ctx(person(home));
  const [one, two] = [await home.apps.gate.create(ctx, "rooms", { name: "Room 1" }), await home.apps.gate.create(ctx, "rooms", { name: "Room 2" })];
  const book = (room, starts, ends, gate = home.apps.gate) => gate.create(ctx, "bookings", { room: room.id, starts, ends });
  return { home, table, ctx, rooms: { one, two }, book };
}

const booked = (message) => ({ code: "apps_overlap_taken", message });

test("a booking that overlaps another of its room is refused, naming the room and the time it's booked", async (context) => {
  const { book, rooms } = await homeWith(context);
  await book(rooms.two, at("10:00"), at("11:00"));
  await assert.rejects(book(rooms.two, at("10:30"), at("11:30")), booked("Room 2 is already booked 10:00–11:00."));
});

test("a booking that starts as another of its room ends is allowed", async (context) => {
  const { book, rooms, home, ctx } = await homeWith(context);
  await book(rooms.two, at("10:00"), at("11:00"));
  await book(rooms.two, at("11:00"), at("12:00"));
  await book(rooms.two, at("09:00"), at("10:00"));
  assert.equal((await home.apps.gate.read(ctx, "bookings")).records.length, 3);
});

test("a booking of another room at the same time is allowed", async (context) => {
  const { book, rooms, home, ctx } = await homeWith(context);
  await book(rooms.one, at("10:00"), at("11:00"));
  await book(rooms.two, at("10:00"), at("11:00"));
  assert.equal((await home.apps.gate.read(ctx, "bookings")).records.length, 2);
});

test("a booking it overlaps on another day is named with its days", async (context) => {
  const { book, rooms } = await homeWith(context);
  await book(rooms.two, at("22:00"), at("02:00", "2027-03-02"));
  await assert.rejects(book(rooms.two, at("01:00", "2027-03-02"), at("03:00", "2027-03-02")), booked("Room 2 is already booked 1 Mar 22:00 – 2 Mar 02:00."));
});

test("a booking moved onto another of its room is refused, and one moved within its own time is allowed", async (context) => {
  const { book, rooms, home, ctx } = await homeWith(context);
  await book(rooms.two, at("10:00"), at("11:00"));
  const later = await book(rooms.two, at("12:00"), at("13:00"));
  await home.apps.gate.update(ctx, "bookings", later.id, { starts: at("12:30") });
  await assert.rejects(home.apps.gate.update(ctx, "bookings", later.id, { starts: at("10:30") }), booked("Room 2 is already booked 10:00–11:00."));
});

test("a booking put away no longer holds its time", async (context) => {
  const { book, rooms, home, ctx } = await homeWith(context);
  const first = await book(rooms.two, at("10:00"), at("11:00"));
  await home.apps.gate.markObsolete(ctx, "bookings", first.id);
  await book(rooms.two, at("10:00"), at("11:00"));
  await assert.rejects(home.apps.gate.restore(ctx, "bookings", first.id), booked("Room 2 is already booked 10:00–11:00."));
});

test("two bookings of one room at once, on two servers, get in one at a time: exactly one is made", async (context) => {
  const { book, rooms, home, ctx } = await homeWith(context);
  const other = appsParts(home, { context });
  // Each create opens its own transaction, on a connection of its own: both look for an overlap at once.
  const results = await Promise.allSettled([book(rooms.two, at("10:00"), at("11:00")), book(rooms.two, at("10:30"), at("11:30"), other.gate)]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(results.find((result) => result.status === "rejected").reason.code, "apps_overlap_taken");
  assert.equal((await home.apps.gate.read(ctx, "bookings")).records.length, 1);
});

test("two overlapping bookings made in one call are refused, and nothing is made", async (context) => {
  const { rooms, home, ctx } = await homeWith(context);
  const both = [{ room: rooms.two.id, starts: at("10:00"), ends: at("11:00") }, { room: rooms.two.id, starts: at("10:30"), ends: at("11:30") }];
  await assert.rejects(home.apps.gate.createMany(ctx, "bookings", both), booked("Room 2 is already booked 10:00–11:00."));
  assert.equal((await home.apps.gate.read(ctx, "bookings")).records.length, 0);
});

test("an import with a booking that overlaps one already made is refused whole", async (context) => {
  const { book, rooms, home, ctx, table } = await homeWith(context);
  await book(rooms.two, at("10:00"), at("11:00"));
  const field = (key) => table.fields.find((entry) => entry.key === key).id;
  const row = (starts, ends) => ({ [field("room")]: "Room 2", [field("starts")]: starts, [field("ends")]: ends });
  await assert.rejects(home.apps.gate.importRecords(ctx, "bookings", [row(at("12:00"), at("13:00")), row(at("10:30"), at("11:30"))]),
    booked("Room 2 is already booked 10:00–11:00."));
  assert.equal((await home.apps.gate.read(ctx, "bookings")).records.length, 1);
});

test("a table with no group refuses any two overlapping records", async (context) => {
  const { home, ctx } = await homeWith(context, { noOverlap: { start: "day", end: "leaves" } });
  await home.apps.gate.create(ctx, "bookings", { day: "2027-03-01", leaves: "2027-03-04" });
  await home.apps.gate.create(ctx, "bookings", { day: "2027-03-04", leaves: "2027-03-05" });
  await assert.rejects(home.apps.gate.create(ctx, "bookings", { day: "2027-03-03", leaves: "2027-03-04" }), booked("That's already booked 1 Mar–4 Mar."));
});

test("a table stored without options takes overlapping records", async (context) => {
  const { home, table, ctx, rooms } = await homeWith(context, { noOverlap: undefined });
  assert.deepEqual(table.options, {}, "the table's options as an earlier release stored them: none");
  const values = { room: rooms.two.id, starts: at("10:00"), ends: at("11:00") };
  await home.apps.gate.create(ctx, "bookings", values);
  await home.apps.gate.create(ctx, "bookings", values);
  assert.equal((await home.apps.gate.read(ctx, "bookings")).records.length, 2);
});

test("a table's no-overlap set later keeps to its fields, by names, and keeps its other options", async (context) => {
  const { home, table } = await homeWith(context, { noOverlap: undefined });
  await home.knex("app_tables").where({ id: table.id }).update({ options: JSON.stringify({ other: true }) });
  const changed = await home.apps.registry.changeNoOverlap(person(home), "bookings", { start: "starts", end: "ends", within: "room" }, home.options);
  assert.deepEqual(changed.noOverlap, { start: "starts", end: "ends", within: "room" });
  const stored = (await home.knex("app_tables").where({ id: table.id }).first("options")).options;
  const field = (key) => table.fields.find((entry) => entry.key === key).id;
  assert.deepEqual(stored, { other: true, noOverlap: { start: field("starts"), end: field("ends"), within: field("room") } });
});

test("a no-overlap whose start and end aren't both dates or both dates and times is refused", async (context) => {
  const { home } = await homeWith(context, { noOverlap: undefined });
  await assert.rejects(home.apps.registry.changeNoOverlap(person(home), "bookings", { start: "starts", end: "leaves" }, home.options), {
    code: "apps_table_no_overlap_invalid",
    message: "bookings: no overlap's start and end are both dates or both dates and times, and leaves is a date."
  });
});

test("many bookings made at once are checked in the same statements for 3 as for 100", async (context) => {
  holdRegistryClock(context);
  const { rooms, home, ctx, book } = await homeWith(context);
  // The home's record store is built by the first booking: it isn't counted below.
  await book(rooms.one, at("00:00", "2027-01-01"), at("00:30", "2027-01-01"));
  const hours = (count, day) => Array.from({ length: count }, (_, index) => ({
    room: rooms.two.id,
    starts: new Date(Date.parse(`${day}T00:00:00Z`) + index * 600000).toISOString(),
    ends: new Date(Date.parse(`${day}T00:00:00Z`) + (index + 1) * 600000).toISOString()
  }));
  const statements = [
    await queriesDuring(home.knex, () => home.apps.gate.createMany(ctx, "bookings", hours(3, "2027-02-01"))),
    await queriesDuring(home.knex, () => home.apps.gate.createMany(ctx, "bookings", hours(100, "2027-02-02")))
  ];
  assert.equal(statements[0], statements[1], `statements for 3 bookings and for 100: ${statements}`);
  assert.equal((await home.apps.gate.read(ctx, "bookings")).total, 104);
});
