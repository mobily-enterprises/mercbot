import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appsHome, holdRegistryClock, startAppsOnce } from "../support/appsHome.mjs";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { addMember } from "../support/homeMembers.mjs";
import { newPeople } from "../support/homes.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { fieldByNames } from "../../packages/apps/src/shared/calculated.js";

// A date-and-time field's reminder (D-334): its `remind` option names who ("members", or a person field of the record)
// and how long before ("15m", "1h", "1d"). The data gate keeps one row a record in app_reminders, in the write's own
// transaction: made when the field is set, moved when it changes, gone when the record is put away. The apps' background
// loop sends each due one once, as a notice from the home's main bot (the bots' part is a stand-in here, which keeps what
// it was asked to send), and marks it sent; its statements don't grow with the reminders already sent. Each test makes
// its own home on the file's started features.

const notices = [];
// Who the stand-in says is in the home now: its first person, unless a test says more.
const everyone = { members: [] };
// The sends the stand-in was asked for, and the refusal it answers the next one with, when a test sets one.
const asked = { sends: 0, refusal: null };
const connected = Object.freeze({
  ...NO_CONNECTED_APPS,
  members: async () => everyone.members,
  notifyMembers: async (_call, notice) => {
    asked.sends += 1;
    const refusal = asked.refusal;
    asked.refusal = null;
    if (refusal) throw refusal;
    notices.push(notice);
    return notice.userIds.length;
  }
});

let shared;
before(async () => {
  shared = await startAppsOnce({ extras: { inputs: { "mercbot.app-connected": connected } } });
});
after(() => shared.stop());

const person = (home) => ({ type: "person", id: home.userId, name: "Pat" });
const MINUTE = 60_000;
/** A moment `minutes` from now, on the minute, as the gate stores a date and time. */
const fromNow = (minutes) => new Date(Math.floor((Date.now() + minutes * MINUTE) / MINUTE) * MINUTE).toISOString();
const earlier = (iso, minutes) => new Date(Date.parse(iso) - minutes * MINUTE).toISOString();

const appointments = (remind) => ({
  key: "appointments",
  label: "Appointments",
  fields: [
    { key: "title", type: "text" },
    { key: "host", type: "person" },
    { key: "starts", type: "datetime", ...(remind === undefined ? {} : { remind }) }
  ]
});

/** A new home whose first person is its owner, with one table, its fields by key, and its reminder rows as stored. */
async function homeWith(context, table) {
  const home = await appsHome(context, { shared, slug: "apps-remind" });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" });
  everyone.members = [home.userId];
  notices.length = 0;
  Object.assign(asked, { sends: 0, refusal: null });
  const made = await home.apps.registry.createTable(person(home), table, home.options);
  const field = (key) => made.fields.find((entry) => entry.key === key);
  const rows = async () => (await home.knex("app_reminders").where({ workspace_id: home.workspaceId }).orderBy("id"))
    .map((row) => ({ recordId: row.record_id, fieldId: row.field_id, dueAt: row.due_at.toISOString(), sent: row.sent_at !== null }));
  return { home, table: made, field, rows, ctx: home.ctx(person(home)) };
}

test("a date and time with a reminder makes one reminder row, due the lead before it", async (context) => {
  const { home, field, rows, ctx } = await homeWith(context, appointments({ who: "host", before: "1h" }));
  const starts = fromNow(180);
  const made = await home.apps.gate.create(ctx, "appointments", { title: "Dentist", host: home.userId, starts });
  assert.deepEqual(await rows(), [{ recordId: made.id, fieldId: field("starts").id, dueAt: earlier(starts, 60), sent: false }]);
});

test("changing the time moves its reminder", async (context) => {
  const { home, field, rows, ctx } = await homeWith(context, appointments({ who: "host", before: "15m" }));
  const made = await home.apps.gate.create(ctx, "appointments", { title: "Dentist", host: home.userId, starts: fromNow(180) });
  const moved = fromNow(600);
  await home.apps.gate.update(ctx, "appointments", made.id, { starts: moved });
  assert.deepEqual(await rows(), [{ recordId: made.id, fieldId: field("starts").id, dueAt: earlier(moved, 15), sent: false }]);
});

test("clearing the time takes its reminder away", async (context) => {
  const { home, rows, ctx } = await homeWith(context, appointments({ who: "host", before: "1h" }));
  const made = await home.apps.gate.create(ctx, "appointments", { title: "Dentist", host: home.userId, starts: fromNow(180) });
  await home.apps.gate.update(ctx, "appointments", made.id, { starts: null });
  assert.deepEqual(await rows(), []);
});

test("putting the record away clears its reminder", async (context) => {
  const { home, rows, ctx } = await homeWith(context, appointments({ who: "host", before: "1h" }));
  const made = await home.apps.gate.create(ctx, "appointments", { title: "Dentist", host: home.userId, starts: fromNow(180) });
  await home.apps.gate.markObsolete(ctx, "appointments", made.id);
  assert.deepEqual(await rows(), []);
});

test("a due reminder is sent once, to the record's person, and marked sent", async (context) => {
  const { home, field, rows, ctx } = await homeWith(context, appointments({ who: "host", before: "1h" }));
  const starts = fromNow(30);
  const made = await home.apps.gate.create(ctx, "appointments", { title: "Dentist", host: home.userId, starts });
  await home.apps.reminders.runDue();
  await home.apps.reminders.runDue();
  const time = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(starts));
  assert.deepEqual(notices, [{ userIds: [home.userId], text: `From Appointments: Dentist, Starts ${time}` }]);
  assert.deepEqual(await rows(), [{ recordId: made.id, fieldId: field("starts").id, dueAt: earlier(starts, 60), sent: true }]);
});

test("a reminder whose send fails is said in the log and never tried again", async (context) => {
  const { home, field, rows, ctx } = await homeWith(context, appointments({ who: "host", before: "1h" }));
  const warn = context.mock.method(console, "warn", () => {});
  const starts = fromNow(30);
  const made = await home.apps.gate.create(ctx, "appointments", { title: "Dentist", host: home.userId, starts });
  asked.refusal = new Error("The bots' part is down");
  await home.apps.reminders.runDue();
  await home.apps.reminders.runDue();
  assert.equal(asked.sends, 1);
  assert.deepEqual(notices, []);
  assert.deepEqual(warn.mock.calls.map((call) => [call.arguments[0], call.arguments[1].message]), [
    ["A date field's reminder couldn't be sent; it isn't tried again.", "The bots' part is down"]
  ]);
  assert.deepEqual(await rows(), [{ recordId: made.id, fieldId: field("starts").id, dueAt: earlier(starts, 60), sent: true }]);
});

// Past reminders are kept a week after their moment, sent or not, then deleted a batch of 1,000 at a time.
test("pruning deletes every reminder more than a week past its moment, in batches, and keeps the rest", async (context) => {
  const { home, table, field } = await homeWith(context, appointments({ who: "host", before: "1h" }));
  const now = Date.now();
  context.mock.method(Date, "now", () => now);
  const WEEK = 7 * 24 * 60 * MINUTE;
  const row = (recordId, at, sent) => ({
    workspace_id: home.workspaceId, table_id: table.id, record_id: recordId, field_id: field("starts").id,
    at: new Date(at).toISOString(), due_at: new Date(at - 60 * MINUTE).toISOString(), sent_at: sent ? new Date(at - 60 * MINUTE).toISOString() : null
  });
  await home.knex("app_reminders").insert([
    ...Array.from({ length: 1001 }, (_, index) => row(`old-${index}`, now - WEEK - MINUTE, index % 2 === 0)),
    row("kept", now - WEEK + MINUTE, true),
    row("coming", now + 60 * MINUTE, false)
  ]);
  await home.apps.reminders.prune();
  const left = await home.knex("app_reminders").where({ workspace_id: home.workspaceId }).orderBy("record_id").pluck("record_id");
  assert.deepEqual(left, ["coming", "kept"]);
});

test("a reminder to a person field holding several people reminds each of them", async (context) => {
  const table = { key: "meetings", label: "Meetings", fields: [{ key: "title", type: "text" }, { key: "hosts", type: "person", multiple: true }, { key: "starts", type: "datetime", remind: { who: "hosts", before: "1h" } }] };
  const cleanup = cleanupStack(context);
  const { home, ctx } = await homeWith(cleanup, table);
  const kim = await addMember(home, cleanup, "Kim");
  everyone.members = [home.userId, kim];
  const starts = fromNow(30);
  await home.apps.gate.create(ctx, "meetings", { title: "Planning", hosts: [home.userId, kim], starts });
  await home.apps.reminders.runDue();
  const time = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(starts));
  assert.deepEqual(notices, [{ userIds: [home.userId, kim], text: `From Meetings: Planning, Starts ${time}` }]);
});

test("a reminder for the members reaches everyone in the home, with the field's own words", async (context) => {
  const { home, ctx } = await homeWith(context, appointments({ who: "members", before: "1d", text: "The plumber comes" }));
  everyone.members = [home.userId, "8"];
  const starts = fromNow(60);
  await home.apps.gate.create(ctx, "appointments", { title: "Boiler", starts });
  await home.apps.reminders.runDue();
  const time = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(starts));
  assert.deepEqual(notices, [{ userIds: [home.userId, "8"], text: `From Appointments: The plumber comes (Boiler, Starts ${time})` }]);
});

test("a reminder not yet due isn't sent", async (context) => {
  const { home, ctx } = await homeWith(context, appointments({ who: "host", before: "1h" }));
  await home.apps.gate.create(ctx, "appointments", { title: "Dentist", host: home.userId, starts: fromNow(180) });
  await home.apps.reminders.runDue();
  assert.deepEqual(notices, []);
});

test("a date and time field stored without a reminder makes no reminder row", async (context) => {
  const { home, field, rows, ctx } = await homeWith(context, appointments());
  assert.deepEqual(field("starts").options, {}, "the field's options as an earlier release stored them: none");
  await home.apps.gate.create(ctx, "appointments", { title: "Dentist", host: home.userId, starts: fromNow(30) });
  assert.deepEqual(await rows(), []);
});

test("a reminder is refused on a field that isn't a date and time, and for someone the table has no person field for", async (context) => {
  const home = await appsHome(context, { shared, slug: "apps-remind" });
  const remindOn = (fields) => home.apps.registry.createTable(person(home), { key: "visits", fields }, home.options);
  await assert.rejects(remindOn([{ key: "on", type: "date", remind: { who: "members", before: "1d" } }]), {
    code: "apps_field_check_invalid",
    message: "A date field can't have a reminder: only a date and time field does."
  });
  await assert.rejects(remindOn([{ key: "starts", type: "datetime", remind: { who: "guest", before: "1h" } }]), {
    code: "apps_field_remind_invalid",
    message: "starts's reminder goes to \"members\" or a person field of the table, and there's no person field \"guest\"."
  });
  await assert.rejects(remindOn([{ key: "starts", type: "datetime", remind: { who: "members", before: "soon" } }]), {
    code: "apps_field_check_invalid",
    message: "A datetime field reminds a number of minutes, hours or days before (\"15m\", \"1h\", \"1d\"), at most 30 days."
  });
});

test("a reminder added to a field's checks keeps its person field by id, and reads back by its key", async (context) => {
  const { home, field } = await homeWith(context, appointments());
  const changed = await home.apps.registry.changeChecks(person(home), field("starts").id, { remind: { who: "host", before: "1d" } }, home.options);
  assert.deepEqual(changed.options, { remind: { who: field("host").id, before: "1d" } });
  const table = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === "appointments");
  assert.deepEqual(fieldByNames(table, table.fields.find((entry) => entry.key === "starts")).options, { remind: { who: "host", before: "1d" } });
});

test("many records made at once get their reminders in the same statements for 3 as for 100", async (context) => {
  holdRegistryClock(context);
  const { home, rows, ctx } = await homeWith(context, appointments({ who: "host", before: "1h" }));
  const many = (count) => Array.from({ length: count }, (_, index) => ({ title: `Visit ${index + 1}`, host: home.userId, starts: fromNow(180 + index) }));
  // The home's record store is built by the first write: not counted below.
  await home.apps.gate.create(ctx, "appointments", { title: "First", host: home.userId, starts: fromNow(180) });
  const statements = [
    await queriesDuring(home.knex, () => home.apps.gate.createMany(ctx, "appointments", many(3))),
    await queriesDuring(home.knex, () => home.apps.gate.createMany(ctx, "appointments", many(100)))
  ];
  assert.equal(statements[0], statements[1], `statements for 3 appointments and for 100: ${statements}`);
  assert.equal((await rows()).length, 104);
});

test("sending a due reminder takes the same statements after a few reminders sent as after hundreds", async (context) => {
  holdRegistryClock(context);
  const { home, table, field, ctx } = await homeWith(context, appointments({ who: "host", before: "1h" }));
  const history = (count) => home.knex("app_reminders").insert(Array.from({ length: count }, (_, index) => ({
    workspace_id: home.workspaceId, table_id: table.id, record_id: `old-${count}-${index}`, field_id: field("starts").id,
    at: earlier(fromNow(0), 60 * 24), due_at: earlier(fromNow(0), 60 * 25), sent_at: earlier(fromNow(0), 60 * 25)
  })));
  // The first send reads the home's tables and time zone, kept for the next: not counted below.
  await home.apps.gate.create(ctx, "appointments", { title: "First", host: home.userId, starts: fromNow(30) });
  await home.apps.reminders.runDue();
  const sendOne = async () => {
    await home.apps.gate.create(ctx, "appointments", { title: "Next", host: home.userId, starts: fromNow(30) });
    return queriesDuring(home.knex, () => home.apps.reminders.runDue());
  };
  await history(3);
  const few = await sendOne();
  await history(300);
  const hundreds = await sendOne();
  assert.equal(few, hundreds, `statements after a few sent and after hundreds: ${few}, ${hundreds}`);
  assert.equal(notices.length, 3);
});

// A reminder says its record's title and moment, so it reaches only those who may read the record (D-138, D-145).
test("a reminder on a private table reaches only the people who may read it", async (context) => {
  const cleanup = cleanupStack(context);
  const { home, ctx } = await homeWith(cleanup, { ...appointments({ who: "members", before: "1h" }), key: "reviews", label: "Reviews" });
  const kim = await addMember(home, cleanup, "Kim");
  everyone.members = [home.userId, kim];
  await home.apps.registry.chooseAccess(person(home), "reviews", { read: "managers", change: "managers" }, home.options);
  const starts = fromNow(30);
  await home.apps.gate.create(ctx, "reviews", { title: "Kim's salary review", starts });
  await home.apps.reminders.runDue();
  const time = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(starts));
  assert.deepEqual(notices, [{ userIds: [home.userId], text: `From Reviews: Kim's salary review, Starts ${time}` }]);
});

// Who of the home may read a private table's record is read once a reminder, whatever the home's size.
test("a reminder for the members of a private table takes the same statements with 2 members as with 30", async (context) => {
  holdRegistryClock(context);
  const cleanup = cleanupStack(context);
  const { home, ctx } = await homeWith(cleanup, { ...appointments({ who: "members", before: "1h" }), key: "reviews", label: "Reviews" });
  await home.apps.registry.chooseAccess(person(home), "reviews", { read: "managers", change: "managers" }, home.options);
  const people = await newPeople({ knex: home.knex, cleanup }, Array.from({ length: 29 }, (_, index) => `Member ${index + 1}`));
  await home.knex("workspace_memberships").insert(people.map((id) => ({ workspace_id: home.workspaceId, user_id: id, role_sid: "member", status: "active" })));
  // The first send reads the home's tables and time zone, kept for the next: not counted below.
  await home.apps.gate.create(ctx, "reviews", { title: "First", starts: fromNow(30) });
  await home.apps.reminders.runDue();
  const sendOne = async () => {
    await home.apps.gate.create(ctx, "reviews", { title: "Next", starts: fromNow(30) });
    return queriesDuring(home.knex, () => home.apps.reminders.runDue());
  };
  everyone.members = [home.userId, people[0]];
  const two = await sendOne();
  everyone.members = [home.userId, ...people];
  const thirty = await sendOne();
  assert.equal(two, thirty, `statements with 2 members and with 30: ${two}, ${thirty}`);
  assert.deepEqual(notices.map((notice) => notice.userIds), [[home.userId], [home.userId], [home.userId]], "only the owner may read it");
});

test("a reminder on a personal table reaches only the record's own person", async (context) => {
  const cleanup = cleanupStack(context);
  const { home, ctx } = await homeWith(cleanup, { ...appointments({ who: "host", before: "1h" }), key: "visits", label: "Visits", personal: true });
  const kim = await addMember(home, cleanup, "Kim");
  everyone.members = [home.userId, kim];
  const starts = fromNow(30);
  await home.apps.gate.create(ctx, "visits", { title: "Clinic", host: kim, starts });
  await home.apps.reminders.runDue();
  assert.equal(asked.sends, 0);
  assert.deepEqual(notices, []);
});
