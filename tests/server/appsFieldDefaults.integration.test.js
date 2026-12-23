import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { appsHome, startAppsOnce } from "../support/appsHome.mjs";

// A field's default (D-334): a plain value of its type, or a formula reading only today(), now() and me, filled in by the
// data gate when a new record's write leaves the field out; a value given, even empty, is kept. Each test makes its own
// home on the file's started features.

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

// 12:00 UTC on 21 December, on a clock the test sets: already the 22nd in Kiribati (UTC+14).
const NOON = Date.parse("2026-12-21T12:00:00.000Z");

const person = (home) => ({ type: "person", id: home.userId, name: "Pat" });

/** A new home with one table, its fields as given. */
async function homeWith(context, fields) {
  const home = await appsHome(context, { shared, slug: "apps-defaults" });
  const table = await home.apps.registry.createTable(person(home), { key: "jobs", fields }, home.options);
  return { home, table, ctx: home.ctx(person(home)) };
}

/** A record's values (the gate's, by field id) of the fields named, by their names. */
const picked = (table, record, keys) => Object.fromEntries(keys.map((key) => [key, record[table.fields.find((field) => field.key === key).id]]));

test("a new record left without a field that has a default gets the default", async (context) => {
  const { home, table, ctx } = await homeWith(context, [
    { key: "title", type: "text" },
    { key: "status", type: "choice", choices: ["New", "Done"], default: "New" },
    { key: "hours", type: "number", default: 2 }
  ]);
  const made = await home.apps.gate.create(ctx, "jobs", { title: "Paint" });
  assert.deepEqual(picked(table, made, ["title", "status", "hours"]), { title: "Paint", status: "New", hours: 2 });
});

test("a new record given a field that has a default keeps what it was given, an empty value too", async (context) => {
  const { home, table, ctx } = await homeWith(context, [
    { key: "title", type: "text" },
    { key: "status", type: "choice", choices: ["New", "Done"], default: "New" },
    { key: "hours", type: "number", default: 2 }
  ]);
  const made = await home.apps.gate.create(ctx, "jobs", { title: "Paint", status: "Done", hours: "" });
  assert.deepEqual(picked(table, made, ["status", "hours"]), { status: "Done", hours: null });
});

test("a default of =today() is the day in the home's time zone", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: NOON });
  const { home, table, ctx } = await homeWith(context, [{ key: "title", type: "text" }, { key: "opened", type: "date", default: "=today()" }]);
  await home.apps.homeZone.chooseZone(person(home), "Pacific/Kiritimati", home.options);
  const made = await home.apps.gate.create(ctx, "jobs", { title: "Paint" });
  assert.equal(picked(table, made, ["opened"]).opened, "2026-12-22");
});

test("a default of =now() is the moment the record is made", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: NOON });
  const { home, table, ctx } = await homeWith(context, [{ key: "title", type: "text" }, { key: "opened_at", type: "datetime", default: "=now()" }]);
  const made = await home.apps.gate.create(ctx, "jobs", { title: "Paint" });
  assert.equal(picked(table, made, ["opened_at"]).opened_at, "2026-12-21T12:00:00.000Z");
});

test("a default of =me.id is the person adding the record", async (context) => {
  const { home, table, ctx } = await homeWith(context, [{ key: "title", type: "text" }, { key: "owner", type: "person", default: "=me.id" }]);
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" });
  const made = await home.apps.gate.create(ctx, "jobs", { title: "Paint" });
  assert.equal(picked(table, made, ["owner"]).owner, String(home.userId));
});

test("a required field with a default saves without being given", async (context) => {
  const { home, table, ctx } = await homeWith(context, [{ key: "title", type: "text" }, { key: "status", type: "text", required: true, default: "Open" }]);
  const made = await home.apps.gate.create(ctx, "jobs", { title: "Paint" });
  assert.equal(picked(table, made, ["status"]).status, "Open");
});

test("a default formula reading anything but today(), now() and me is refused, in plain words", async (context) => {
  const home = await appsHome(context, { shared, slug: "apps-defaults" });
  const error = await home.apps.registry.createTable(person(home), {
    key: "jobs", fields: [{ key: "title", type: "text" }, { key: "copy", type: "text", default: "=row.title" }]
  }, home.options).then(() => null, (caught) => caught);
  assert.deepEqual({ code: error?.code, message: error?.message }, {
    code: "apps_field_check_invalid",
    message: "A text field default: a default formula reads only today(), now() and me (Unknown variable: row)."
  });
});

test("a default that isn't a value of the field's type is refused, naming what it takes", async (context) => {
  const home = await appsHome(context, { shared, slug: "apps-defaults" });
  const error = await home.apps.registry.createTable(person(home), {
    key: "jobs", fields: [{ key: "status", type: "choice", choices: ["New", "Done"], default: "Later" }]
  }, home.options).then(() => null, (caught) => caught);
  assert.deepEqual({ code: error?.code, message: error?.message }, {
    code: "apps_field_check_invalid",
    message: "A choice field default: must be one of: New, Done."
  });
});

test("a default given to an existing field holds from the next new record, and null takes it away", async (context) => {
  const { home, table, ctx } = await homeWith(context, [{ key: "title", type: "text" }, { key: "status", type: "text" }]);
  const status = table.fields.find((field) => field.key === "status");
  const changed = await home.apps.registry.changeChecks(person(home), status.id, { default: "Open" }, home.options);
  assert.equal(changed.options.default, "Open");
  assert.equal((await home.apps.gate.create(ctx, "jobs", { title: "One" }))[status.id], "Open");
  await home.apps.registry.changeChecks(person(home), status.id, { default: null }, home.options);
  assert.equal((await home.apps.gate.create(ctx, "jobs", { title: "Two" }))[status.id], null);
});

test("a field from before defaults, with no default in its options, leaves a new record's value empty", async (context) => {
  const { home, table, ctx } = await homeWith(context, [{ key: "title", type: "text" }, { key: "status", type: "text" }]);
  // Its options as an earlier release stored them: nothing but its checks.
  assert.deepEqual(table.fields.find((field) => field.key === "status").options, {});
  const made = await home.apps.gate.create(ctx, "jobs", { title: "Paint" });
  assert.deepEqual(picked(table, made, ["title", "status"]), { title: "Paint", status: null });
});
