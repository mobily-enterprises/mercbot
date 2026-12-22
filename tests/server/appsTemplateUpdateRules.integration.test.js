import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { __testables, useTemplate } from "../../packages/apps/src/server/templates.js";
import { appsHome, holdRegistryClock, startAppsOnce } from "../support/appsHome.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asOwner, day, holdToday } from "../support/templateTests.mjs";

// A template's update (D-169's amendment of 2026-12-22, the owner): it brings an installed home's choice fields the
// template's moves, and each of its table rules (checks across fields, fields unique together, no overlap, a repeat) to
// the home's existing table only when the home's live records already keep it; a rule they don't keep is left out of
// that home and named in the update's answer, and the update goes on. A table it makes new gets every rule. Each test
// makes its own home on the file's started features.

const { TEMPLATES } = __testables;

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

const BOOKINGS = "bookings";
const PLAIN_FIELDS = [
  { key: "title", type: "text" },
  { key: "room", type: "text" },
  { key: "code", type: "text" },
  { key: "starts", type: "datetime" },
  { key: "ends", type: "datetime" },
  { key: "status", type: "choice", choices: ["Booked", "Done", "Cancelled"] },
  { key: "done_on", type: "date" }
];
const MOVES = { "": ["Booked"], Booked: ["Done", "Cancelled"], stamp: { Done: "done_on" } };
const ENDS_FIRST = { when: "=ends < starts", message: "A booking ends after it starts." };
/** The template's bookings table with its moves and every rule. */
const RULED = {
  key: BOOKINGS,
  fields: PLAIN_FIELDS.map((field) => (field.key === "status" ? { ...field, moves: MOVES } : field)),
  checks: [ENDS_FIRST],
  unique: [["room", "code"]],
  noOverlap: { start: "starts", end: "ends", within: "room" }
};
const SCREENS = {
  list: { content: [{ type: "records", kind: "list", from: BOOKINGS, name: "booking", title: "=row.title", moves: "status", empty: "Nothing booked." }] }
};
const PLAIN_SCREENS = { list: { content: [{ type: "records", kind: "list", from: BOOKINGS, name: "booking", title: "=row.title", empty: "Nothing booked." }] } };

/** The ready-made app over `tables`, taken in for the test (useTemplate) and taken out after it. */
function bookingsTemplate(context, tables, screens = SCREENS) {
  const template = {
    key: "ruled_bookings",
    name: "Ruled bookings",
    icon: "event",
    glyph: "event",
    color: "#386A20",
    audiences: ["business"],
    description: "Bookings, each in a room.",
    tables,
    definition: { home: "list", navigation: { items: [{ screen: "list", label: "Bookings", icon: "event" }] }, screens }
  };
  if (!TEMPLATES.some((entry) => entry.key === template.key)) context.after(() => TEMPLATES.splice(TEMPLATES.findIndex((entry) => entry.key === template.key), 1));
  useTemplate(template);
}

/**
 * A home whose app came from the template before it had moves or rules (bookings with plain fields), published, and the
 * bookings `rows` gives it, made at once; then the template as `tables` is, ready for the update.
 */
async function oldHome(context, slug, rows = [], tables = [RULED]) {
  holdToday(context);
  const home = await appsHome(context, { shared, slug });
  const ctx = await asOwner(home);
  bookingsTemplate(context, [{ key: BOOKINGS, fields: PLAIN_FIELDS }], PLAIN_SCREENS);
  const { app } = await home.apps.installTemplate(ctx, "ruled_bookings");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  for (let first = 0; first < rows.length; first += 100) await home.apps.gate.createMany(ctx, BOOKINGS, rows.slice(first, first + 100));
  bookingsTemplate(context, tables);
  const table = async () => (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === BOOKINGS);
  return { home, ctx, app, table, update: () => home.apps.updateFromTemplate(ctx, app.slug) };
}

/** `count` bookings of room A, one an hour from tomorrow, none overlapping, each its own code. */
const bookings = (count) => Array.from({ length: count }, (_, index) => ({
  title: `Booking ${index + 1}`,
  room: "A",
  code: `B${index + 1}`,
  starts: new Date(Date.parse(`${day(1)}T00:00:00.000Z`) + index * 3600000).toISOString(),
  ends: new Date(Date.parse(`${day(1)}T00:00:00.000Z`) + (index + 1) * 3600000 - 60000).toISOString(),
  status: "Booked"
}));

/** A table's rules by names, as the Builder reads them. */
const rulesOf = (table) => {
  const keyOf = (id) => table.fields.find((field) => field.id === id)?.key;
  const overlap = table.options?.noOverlap;
  return {
    checks: (table.options?.checks || []).map((check) => check.message),
    unique: (table.options?.unique || []).map((list) => list.map(keyOf)),
    noOverlap: overlap ? { start: keyOf(overlap.start), end: keyOf(overlap.end), within: keyOf(overlap.within) } : null
  };
};
const ALL_RULES = { checks: [ENDS_FIRST.message], unique: [["room", "code"]], noOverlap: { start: "starts", end: "ends", within: "room" } };

test("an update gives an old home's choice field the template's moves, and its Move to Done sets the choice and stamps the day", async (context) => {
  const { home, ctx, app, table, update } = await oldHome(context, "apps-rules-moves", bookings(1));
  await update();
  await home.apps.publishDraft(ctx, app.slug, { canManage: true });
  const bookingsTable = await table();
  const field = (key) => bookingsTable.fields.find((entry) => entry.key === key);
  assert.deepEqual(field("status").options.moves, { ...MOVES, stamp: { Done: field("done_on").id } });
  const [booking] = (await home.apps.gate.read(ctx, BOOKINGS)).records;
  // The list's ⋮ menu: Move to Done, then Move to Cancelled, after Move to Booked (where a record starts).
  await home.apps.runtime.action(ctx, { slug: app.slug, version: "live", screen: "list", path: "content/0/trailing/menu/1/do", row: booking.id });
  const moved = await home.apps.gate.get(ctx, BOOKINGS, booking.id);
  assert.deepEqual([moved[field("status").id], moved[field("done_on").id]], ["Done", day(0)]);
});

test("a home's choice field with moves of its own keeps them through an update", async (context) => {
  const { home, ctx, table, update } = await oldHome(context, "apps-rules-own-moves");
  const status = (await table()).fields.find((entry) => entry.key === "status");
  await home.apps.registry.changeChecks(ctx.actor, status.id, { moves: { Booked: ["Cancelled"] } }, home.options);
  await update();
  assert.deepEqual((await table()).fields.find((entry) => entry.key === "status").options.moves, { Booked: ["Cancelled"] });
});

test("an update adds a check, a unique together and a no-overlap that the home's records keep, and leaves none out", async (context) => {
  const { table, update } = await oldHome(context, "apps-rules-kept", bookings(3));
  assert.deepEqual((await update()).rulesLeftOut, []);
  assert.deepEqual(rulesOf(await table()), ALL_RULES);
});

test("an update leaves out a check two records break, names it, and adds the rules the records keep", async (context) => {
  const rows = bookings(3);
  for (const row of rows.slice(0, 2)) [row.starts, row.ends] = [row.ends, row.starts];
  const { table, update } = await oldHome(context, "apps-rules-check-left", rows);
  assert.deepEqual((await update()).rulesLeftOut, ['Bookings: the check "A booking ends after it starts." wasn\'t added, as 2 of its records already break it.']);
  assert.deepEqual(rulesOf(await table()), { ...ALL_RULES, checks: [] });
});

test("an update leaves out fields unique together that two records share, names them, and adds the others", async (context) => {
  const rows = bookings(3);
  rows[2].code = rows[0].code;
  const { table, update } = await oldHome(context, "apps-rules-unique-left", rows);
  assert.deepEqual((await update()).rulesLeftOut, ["Bookings: the rule that Room and Code are unique together wasn't added, as 2 of its records already share them."]);
  assert.deepEqual(rulesOf(await table()), { ...ALL_RULES, unique: [] });
});

test("an update leaves out a no-overlap two bookings of one room break, names it, and adds the others", async (context) => {
  const rows = bookings(3);
  rows[1].starts = new Date(Date.parse(rows[0].ends) - 600000).toISOString();
  const { table, update } = await oldHome(context, "apps-rules-overlap-left", rows);
  assert.deepEqual((await update()).rulesLeftOut, ["Bookings: the rule that its records don't overlap wasn't added, as 2 of its records already overlap."]);
  assert.deepEqual(rulesOf(await table()), { ...ALL_RULES, noOverlap: null });
});

test("bookings of different rooms at the same hour keep a no-overlap within the room", async (context) => {
  const rows = bookings(2);
  rows[1] = { ...rows[0], room: "B", code: "B2" };
  const { table, update } = await oldHome(context, "apps-rules-overlap-rooms", rows);
  assert.deepEqual((await update()).rulesLeftOut, []);
  assert.deepEqual(rulesOf(await table()).noOverlap, ALL_RULES.noOverlap);
});

test("an update gives an old home's table the template's repeat and its Previous field", async (context) => {
  const repeating = { ...RULED, checks: undefined, unique: undefined, noOverlap: undefined, repeat: { date: "done_on", every: 1, unit: "week", done: "status=Done" } };
  const { table, update } = await oldHome(context, "apps-rules-repeat", bookings(2), [repeating]);
  assert.deepEqual((await update()).rulesLeftOut, []);
  const after = await table();
  const field = (key) => after.fields.find((entry) => entry.key === key);
  assert.deepEqual(after.repeat, { date: field("done_on").id, every: 1, unit: "week", done: { field: field("status").id, value: "Done" } });
  assert.deepEqual([field("previous").type, field("previous").options.target], ["link", after.id]);
});

test("a table a template makes new gets its checks with its other rules, and refuses a record that breaks one", async (context) => {
  const home = await appsHome(context, { shared, slug: "apps-rules-new" });
  const ctx = await asOwner(home);
  bookingsTemplate(context, [RULED]);
  await home.apps.installTemplate(ctx, "ruled_bookings");
  const made = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === BOOKINGS);
  assert.deepEqual(rulesOf(made), ALL_RULES);
  const [row] = bookings(1);
  await assert.rejects(home.apps.gate.create(ctx, BOOKINGS, { ...row, ends: new Date(Date.parse(row.starts) - 60000).toISOString() }), {
    code: "apps_table_check_failed",
    message: ENDS_FIRST.message
  });
});

test("an older home's table stored without options takes the rules its records keep", async (context) => {
  const { home, table, update } = await oldHome(context, "apps-rules-null", bookings(2));
  const before = await table();
  assert.equal((await home.knex("app_tables").where({ id: before.id }).first("options")).options, null);
  assert.deepEqual((await update()).rulesLeftOut, []);
  assert.deepEqual(rulesOf(await table()), ALL_RULES);
});

test("checking the rules the records keep reads the records in the same statements for 3 bookings as for 300", async (context) => {
  holdRegistryClock(context);
  // The statements that read the home's records (AnyAPI's any_records), as the rules' checks do: those that grow with
  // them, if any would. The home's tables, read again whenever its cache goes, aren't the records'.
  const counted = async (slug, count) => {
    const made = await oldHome(context, slug, bookings(count));
    return { ...made, statements: await queriesDuring(made.home.knex, made.update, { matching: /"any_records"/u }) };
  };
  const few = await counted("apps-rules-few", 3);
  const many = await counted("apps-rules-many", 300);
  const statements = [few.statements, many.statements];
  assert.equal(statements[0], statements[1], `statements for 3 bookings and for 300: ${statements}`);
  assert.deepEqual(rulesOf(await many.table()), ALL_RULES);
});
